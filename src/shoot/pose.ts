// Finds the person in a shot on the phone (MediaPipe Pose Landmarker), so framing and focus can be checked
// in code instead of by the coach: where the joints are tells whether a frame edge cuts through one, and
// where the head is tells which part of the photo has to be sharp. The photo never leaves the phone for
// this; the model and its runtime are downloaded once, then cached by the browser.
import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import type { Rect } from './sharpness';

export const MEDIAPIPE_VERSION = '1.2.3'; // keep in step with package.json
export const WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';

/** BlazePose's 33 landmarks, as fractions of the photo's width and height; may lie outside 0–1 when off-frame. */
export interface Point { x: number; y: number; visibility: number }
export type Body = Point[];

let landmarker: Promise<PoseLandmarker> | null = null;

function load(): Promise<PoseLandmarker> {
  landmarker ??= import('@mediapipe/tasks-vision').then(async ({ FilesetResolver, PoseLandmarker }) =>
    PoseLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(WASM), {
      baseOptions: { modelAssetPath: MODEL },
      runningMode: 'IMAGE',
      numPoses: 1,
    }),
  ).catch((err: unknown) => {
    landmarker = null; // try again with the next shot
    throw err;
  });
  return landmarker;
}

/** Starts the download early (on the Shoot screen), so the first shot doesn't wait for it. */
export function preloadPose(): void {
  if (typeof createImageBitmap === 'function') void load().catch(() => {});
}

/** The main person in a (small) copy of the shot, or null when there is none or the model can't load. */
export async function detectBody(image: HTMLCanvasElement): Promise<Body | null> {
  const result = (await load()).detect(image);
  const body = result.landmarks[0];
  return body && body.length >= 33 ? body.map((p) => ({ x: p.x, y: p.y, visibility: p.visibility ?? 0 })) : null;
}

// ---- Eyes, for the distance check ------------------------------------------------------------------

export const EYE_VISIBLE = 0.5;

/**
 * The centers of the two eyes in photo pixels (BlazePose 2 and 5), when both are in the frame and the model
 * sees them: a person facing away has no eyes to measure between.
 */
export function eyePoints(body: Body, width: number, height: number): [{ x: number; y: number }, { x: number; y: number }] | null {
  const eyes = [body[2]!, body[5]!];
  if (eyes.some((p) => p.visibility < EYE_VISIBLE || p.x <= 0 || p.x >= 1 || p.y <= 0 || p.y >= 1)) return null;
  return [{ x: eyes[0]!.x * width, y: eyes[0]!.y * height }, { x: eyes[1]!.x * width, y: eyes[1]!.y * height }];
}

// ---- Head, for the focus check ---------------------------------------------------------------------

const FACE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/**
 * A square of 1:1 pixels around the eyes, where focus should land on a person. Null when the head isn't in
 * the frame. Works for a person facing away too: the back of the head still has to be sharp.
 */
export function headPatch(body: Body, width: number, height: number): Rect | null {
  const pts = FACE.map((i) => body[i]).filter((p) => p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1);
  if (pts.length < 4) return null;
  const xs = pts.map((p) => p.x * width), ys = pts.map((p) => p.y * height);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const eyes = [body[2], body[5]];
  const cx = ((eyes[0].x + eyes[1].x) / 2) * width;
  const cy = ((eyes[0].y + eyes[1].y) / 2) * height;
  const size = Math.round(Math.min(384, Math.max(96, span * 1.2)));
  const s = Math.min(size, width, height);
  return { x: Math.round(Math.min(width - s, Math.max(0, cx - s / 2))), y: Math.round(Math.min(height - s, Math.max(0, cy - s / 2))), w: s, h: s };
}

// ---- Outline, for the level check -------------------------------------------------------------------

/**
 * Roughly where the person is, in 0–1 of the photo: the box around the joints the model saw, widened for
 * clothes and hair. Their edges (legs, a jacket) are long and straight but not upright, so the level
 * check leaves this box out.
 */
export function bodyBox(body: Body): Rect | null {
  const seen = body.filter((p) => p.visibility >= 0.3);
  if (seen.length < 4) return null;
  const xs = seen.map((p) => p.x), ys = seen.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const padX = (x1 - x0) * 0.12 + 0.01, padY = (y1 - y0) * 0.05 + 0.01;
  return { x: x0 - padX, y: y0 - 3 * padY, w: x1 - x0 + 2 * padX, h: y1 - y0 + 4 * padY };
}

// ---- Framing: don't crop at a joint -----------------------------------------------------------------

export type Joint = 'half' | 'neck' | 'waist' | 'knees' | 'feet' | 'elbow' | 'hand';
export type Edge = 'top' | 'bottom' | 'left' | 'right';
export interface CropIssue {
  joint: Joint;
  edge: Edge;
  /** Where the edge cuts the joint, as a point on that edge (0–1 of the photo's width and height). */
  at: { x: number; y: number };
  /** The stretch of that edge that crosses the person, from–to in 0–1 along it (across for top and bottom). */
  span: [number, number];
}

// Each joint along a limb: [the point before it, the joint, the points after it], for both sides of the
// body. Most important first. How close to a joint an edge has to pass is measured against the person, not
// the frame: a fraction of their torso, so the rule works the same for a small figure in a landscape and
// for a close portrait.
// `before`: the edge may run this far up the limb from the joint (the joint just outside the frame).
// `after`: or this far down the limb (the joint just inside). The waist reaches further up than the hip
// joint the model marks.
// Hands and feet (`end`) are cut off by an edge anywhere from a little above the wrist or ankle to the
// fingers, heel, or toes, so their `after` has no limit; and when the wrist or ankle itself is out, so is
// the rest.
const LIMBS: { joint: Joint; sides: number[][]; before: number; after: number; end?: true }[] = [
  { joint: 'knees', sides: [[23, 25, 27], [24, 26, 28]], before: 0.15, after: 0.15 },
  { joint: 'feet', sides: [[25, 27, 29, 31], [26, 28, 30, 32]], before: 0.25, after: Infinity, end: true },
  { joint: 'waist', sides: [[11, 23, 25, 27], [12, 24, 26, 28]], before: 0.15, after: 0.3 },
  { joint: 'elbow', sides: [[11, 13, 15, 19], [12, 14, 16, 20]], before: 0.15, after: 0.15 },
  { joint: 'hand', sides: [[13, 15, 19], [14, 16, 20]], before: 0.12, after: Infinity, end: true },
];
const OUT = 0.03; // the rest of the limb reaches at least this far out: it really leaves the frame there
// A joint the model sees at least this well is where it says. One it can't see, it guesses, and when the
// frame cuts the legs it squeezes the knees and ankles in toward the edge, or folds them up beside the
// hips: a cut mid-thigh then looks like one at the knees, and one at the knees like one mid-thigh. So the
// app places unseen leg joints itself: from the last joint it can see, along the body (shoulders to hips,
// as for someone standing), at a usual length for that part. Not the toes: the model can't see them on
// someone walking away either, hidden behind the heel, and they point every which way.
const SEEN = 0.5;
// Thigh and shin against the torso, from the model's own landmarks on people standing in the user's photos.
const LEG: Record<number, [from: number, length: number]> = { 25: [23, 0.7], 26: [24, 0.7], 27: [25, 0.7], 28: [26, 0.7] };
// A seen thigh, shin, or arm shorter than this, against the torso, is folded toward the camera (someone
// sitting): its joints can't tell where an edge cuts.
const LIMB_MIN = 0.35;
const EDGES: Edge[] = ['bottom', 'top', 'right', 'left'];
// Where the edge crosses the person: the joints of their body, arms, and legs that lie near it (this far
// inside, or not too far past it), across the edge, widened for the body around the joints.
const BODY = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];
const NEAR = 0.35, FAR = 1, WIDEN = 0.15; // in torsos
// A point is at an edge only when it lies beside it, within this much of its ends: a foot the model guesses
// three frames below a headshot is past the right edge's line, but not at the right edge.
const BESIDE = 0.25; // in torsos

interface XY { x: number; y: number }
const mid = (a: XY, b: XY): XY => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Every place a frame edge cuts the person at a joint, most important first. `aspect` is the photo's width
 * over its height, so distances across and down the photo can be compared.
 */
export function cropIssues(body: Body, aspect = 1): CropIssue[] {
  // Work in units of the photo's height: x runs 0–aspect, y runs 0–1.
  const at = (i: number): XY => ({ x: body[i].x * aspect, y: body[i].y });
  // How far a point lies past an edge: negative inside the frame, positive outside it.
  const past = (p: XY, edge: Edge) => (edge === 'bottom' ? p.y - 1 : edge === 'top' ? -p.y : edge === 'right' ? p.x - aspect : -p.x);
  const onEdge = (p: XY, edge: Edge) => ({
    x: edge === 'left' ? 0 : edge === 'right' ? 1 : Math.min(1, Math.max(0, p.x / aspect)),
    y: edge === 'top' ? 0 : edge === 'bottom' ? 1 : Math.min(1, Math.max(0, p.y)),
  });
  const shoulders = mid(at(11), at(12));
  const hips = mid(at(23), at(24));
  // The person's size: shoulders to hips, or for someone bent over, a little more than shoulder width.
  const torso = Math.max(dist(shoulders, hips), 1.2 * dist(at(11), at(12)));
  if (!(torso > 0)) return [];
  const span = dist(shoulders, hips);
  const along = span > 0 ? { x: (hips.x - shoulders.x) / span, y: (hips.y - shoulders.y) / span } : { x: 0, y: 1 };
  // Where each joint is, and whether to trust it: seen, or placed by the app from a joint that is.
  const placed = new Map<number, { p: XY; trusted: boolean }>();
  const where = (i: number): { p: XY; trusted: boolean } => {
    const known = placed.get(i);
    if (known) return known;
    let out = { p: at(i), trusted: body[i].visibility >= SEEN };
    if (!out.trusted && LEG[i]) {
      const [from, length] = LEG[i];
      const base = where(from);
      out = { p: { x: base.p.x + along.x * length * torso, y: base.p.y + along.y * length * torso }, trusted: base.trusted };
    }
    placed.set(i, out);
    return out;
  };

  const beside = (p: XY, edge: Edge) => {
    const margin = BESIDE * torso;
    return edge === 'top' || edge === 'bottom' ? p.x >= -margin && p.x <= aspect + margin : p.y >= -margin && p.y <= 1 + margin;
  };
  const inFrame = (p: XY) => EDGES.every((e) => past(p, e) < 0);
  const across = (edge: Edge, p: XY) => (edge === 'top' || edge === 'bottom' ? p.x / aspect : p.y);
  const stretch = (edge: Edge, points: XY[], widen = WIDEN): [number, number] => {
    const along = points.map((p) => across(edge, p));
    const pad = (widen * torso) / (edge === 'top' || edge === 'bottom' ? aspect : 1);
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return [clamp(Math.min(...along) - pad), clamp(Math.max(...along) + pad)];
  };
  const spanAt = (edge: Edge, joint: XY): [number, number] => {
    const near = BODY.map((i) => where(i).p).filter((p) => past(p, edge) >= -NEAR * torso && past(p, edge) <= FAR * torso);
    return stretch(edge, [joint, ...near]);
  };

  const issues: CropIssue[] = [];
  // Half the person: a side edge runs down through their body, with the middle of their shoulders or hips
  // out of the frame and the rest of them in. (One shoulder out, as in a tight portrait, isn't half.) Only a
  // middle that lies beside that edge counts: in a shoulders-up shot the hips are guesses below the photo.
  const torsoPoints = [11, 12, 23, 24].map(at);
  const split = (['left', 'right'] as Edge[]).find(
    (e) => torsoPoints.some((p) => past(p, e) < 0) && Math.max(-Infinity, ...[shoulders, hips].filter((p) => beside(p, e)).map((p) => past(p, e))) > 0,
  );
  // The edge runs down their whole body, from the head to the lowest joint.
  if (split) issues.push({ joint: 'half', edge: split, at: onEdge(shoulders, split), span: stretch(split, [0, 11, 12, 23, 24, 25, 26, 27, 28].map((i) => where(i).p), 0.1) });

  // The neck: the mouth is in the frame and the shoulders are past the edge the body runs toward.
  const mouth = mid(at(9), at(10));
  const down = { x: shoulders.x - mouth.x, y: shoulders.y - mouth.y };
  const toward: Edge = Math.abs(down.y) >= Math.abs(down.x) ? (down.y > 0 ? 'bottom' : 'top') : down.x > 0 ? 'right' : 'left';
  // The edge crosses the neck: as wide as the head, between the ears.
  if (!split && past(shoulders, toward) > 0 && EDGES.every((e) => past(mouth, e) < 0)) {
    issues.push({ joint: 'neck', edge: toward, at: onEdge(mid(mouth, shoulders), toward), span: stretch(toward, [at(7), at(8)], 0.1) });
  }

  for (const { joint, sides, before, after, end } of LIMBS) {
    const hit = sides
      .filter(([p, j]) => dist(where(p).p, where(j).p) >= LIMB_MIN * torso)
      .flatMap(([p, j, ...rest]) =>
        EDGES.map((edge) => ({ edge, from: where(p), joint: where(j), jp: past(where(j).p, edge), np: Math.max(...rest.map((n) => past(where(n).p, edge))) })),
      )
      // The rest of the limb leaves the frame (for a hand or foot, so does all of it once the wrist or ankle
      // is out), and the joint is on the edge: beside it, just outside it or just inside and trusted to be
      // there. A hand or foot is only cut off when the forearm or shin leading to it is in the photo and
      // seen: in a shoulders-up shot the arms are out of the frame, so there is no hand to cut.
      .find(({ edge, from, jp, np, joint: { p: jointAt, trusted } }) =>
        beside(jointAt, edge) &&
        (!end || (from.trusted && inFrame(from.p))) &&
        ((np > OUT * torso && np > jp) || (end && jp > 0)) && jp <= before * torso && jp >= -after * torso && (jp > 0 || trusted));
    if (hit) issues.push({ joint, edge: hit.edge, at: onEdge(hit.joint.p, hit.edge), span: spanAt(hit.edge, hit.joint.p) });
  }
  return issues;
}
