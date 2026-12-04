// Everything measured on the phone before coaching, from one decode of the full-size photo: brightness,
// the person (pose), full-resolution sharpness, whether the camera was level, whether a frame edge
// cuts the person at a joint, and how far the camera was from their face.
// These are facts, not opinions, so the app decides them in code; the coach gets them as evidence.
import { canZoomOut, distanceFix, faceDistance, focal35, formatMeters, SCREEN, TOO_CLOSE, type FaceDistance } from './distance';
import type { CameraSettings } from './exif';
import { findPupils } from './face';
import { exposureSettings, exposureStats } from './exposure';
import { formatAngle, type Guidance } from './guidance';
import { bodyBox, cropIssues, detectBody, eyePoints, headPatch, type CropIssue, type Joint } from './pose';
import { measureSharpness, toGray, type Rect, type Sharpness } from './sharpness';
import { findSegments, measureTilt, type Tilt } from './tilt';

export interface Measured {
  width: number;
  height: number;
  personFound: boolean;
  /** The 1:1 patch around the eyes that was measured for focus, in photo pixels. */
  head: Rect | null;
  sharpness: Sharpness;
  /** The camera's roll, from the straight upright edges in the shot; null when there weren't enough. */
  tilt: Tilt | null;
  crop: CropIssue[];
  /** Camera to face, from the eye spacing and the focal length; null without a face or a 35 mm focal length. */
  distance: FaceDistance | null;
}

const SMALL_MAX = 1024; // pose, brightness and straight edges work on a small copy
const EDGE_MIN = 0.06; // shortest straight edge looked for, as a share of the small copy's long side

function smallCopy(bitmap: ImageBitmap): HTMLCanvasElement {
  const scale = Math.min(1, SMALL_MAX / Math.max(bitmap.width, bitmap.height));
  const canvas = Object.assign(document.createElement('canvas'), {
    width: Math.max(1, Math.round(bitmap.width * scale)),
    height: Math.max(1, Math.round(bitmap.height * scale)),
  });
  canvas.getContext('2d', { willReadFrequently: true })?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Never throws: anything that can't be measured is simply left out. `camera` is the shot's EXIF settings. */
export async function measureShot(file: Blob, camera: CameraSettings = {}): Promise<{ measured: Measured | null; settings: CameraSettings }> {
  if (typeof createImageBitmap !== 'function') return { measured: null, settings: {} };
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    const small = smallCopy(bitmap);
    const pixels = small.getContext('2d', { willReadFrequently: true })?.getImageData(0, 0, small.width, small.height).data;
    const exposure = pixels ? exposureSettings(exposureStats(pixels)) : {};
    const body = await detectBody(small).catch(() => null);
    const head = body ? headPatch(body, width, height) : null;
    // Camera to face: roughly from the pose model's eyes, then from the pupils when it may be close.
    const focal = focal35(camera);
    let distance = faceDistance(body ? eyePoints(body, width, height) : null, width, height, focal);
    if (distance && distance.meters < SCREEN) {
      const pupils = await findPupils(bitmap, distance.eyes).catch(() => null);
      distance = (pupils && faceDistance(pupils.eyes, width, height, focal, { from: 'pupils', yaw: pupils.yaw })) || distance;
    }
    const segments = pixels ? findSegments(toGray(pixels), small.width, small.height, EDGE_MIN * Math.max(small.width, small.height)) : [];
    const measured: Measured = {
      width,
      height,
      personFound: !!body,
      head,
      sharpness: measureSharpness(bitmap, width, height, head),
      tilt: measureTilt(segments, small.width, small.height, body ? bodyBox(body) : null),
      crop: body ? cropIssues(body, width / height) : [],
      distance,
    };
    return { measured, settings: { ...exposure, ...measuredSettings(measured) } };
  } catch {
    return { measured: null, settings: {} };
  } finally {
    bitmap?.close();
  }
}

// ---- Focus ------------------------------------------------------------------------------------------

// Calibrated on the user's own photos (see DECISIONS.md): re-blur scores of sharp 1:1 patches, soft ones,
// and faces that missed focus.
// Sharp scenes scored 0.16–0.43 at their sharpest; a walking shot blurred all over scored 0.63. Faces
// that missed focus scored 0.64–0.66 against 0.25–0.54 for faces that were sharp or only a touch soft.
export const ALL_SOFT = 0.55; // even the sharpest patch is this blurred: nothing in the shot is sharp
export const FACE_GAP = 0.15; // the face is this much blurrier than the sharpest patch: focus landed elsewhere
export const FACE_SOFT = 0.55; // and blurred enough in itself to see at full size

export type Focus = 'face_soft' | 'all_soft' | 'ok';

export function focusVerdict(s: Sharpness): Focus | null {
  if (!s.sharpest) return null;
  if (s.sharpest.score >= ALL_SOFT) return 'all_soft';
  if (s.subject !== null && s.subject - s.sharpest.score >= FACE_GAP && s.subject >= FACE_SOFT) return 'face_soft';
  return 'ok';
}

// "the lower right", "the top", "the center" (as seen in the photo).
export function placeName({ x, y }: { x: number; y: number }): string {
  const v = y < 0.33 ? 'top' : y > 0.67 ? 'bottom' : '';
  const h = x < 0.33 ? 'left' : x > 0.67 ? 'right' : '';
  return `the ${v && h ? `${v === 'bottom' ? 'lower' : 'upper'} ${h}` : v || h || 'center'}`;
}

// ---- Level ------------------------------------------------------------------------------------------

// Calibrated on the user's own photos (see DECISIONS.md). Level shots measured within about 1°; the
// tilted garden gate measured 1.5–3.3°. Photographers start to see a lean at about 1.5°, which is also
// where the coach is told to call a frame tilted.
export const TILTED = 1.5; // degrees
export const LEVEL_SD = 0.6; // degrees: a measurement less sure than this isn't used

export type Level = 'tilted' | 'ok';

export function levelVerdict(t: Tilt | null): Level | null {
  if (!t || t.sd > LEVEL_SD) return null;
  return Math.abs(t.degrees) >= TILTED ? 'tilted' : 'ok';
}

// A scene turned clockwise in the photo sits low on the right; turning the camera clockwise levels it.
const lowSide = (t: Tilt) => (t.degrees > 0 ? 'right' : 'left');

/**
 * The coach's level check, replaced by the measurement when there is one: straight edges measured at
 * full precision beat a guess from a small copy, in both directions.
 */
export function withMeasuredLevel(g: Guidance, m: Measured | null): Guidance {
  const level = levelVerdict(m?.tilt ?? null);
  if (!level || !g.checks || !m?.tilt) return g;
  const horizon = level === 'tilted' ? { lowSide: lowSide(m.tilt), angle: Math.abs(m.tilt.degrees) } as const : null;
  return { ...g, checks: { ...g.checks, level, horizon } };
}

// ---- Framing ----------------------------------------------------------------------------------------

const JOINT_WORDS: Record<Exclude<Joint, 'half'>, string> = { neck: 'the neck', waist: 'the waist', knees: 'the knees', feet: 'their feet', elbow: 'an elbow', hand: 'a hand' };

// "cuts them at the knees", "cuts off their feet", "cuts through their body"
function cuts(issue: CropIssue): string {
  if (issue.joint === 'half') return 'cuts through their body';
  return `${issue.joint === 'feet' || issue.joint === 'hand' ? 'cuts off' : 'cuts them at'} ${JOINT_WORDS[issue.joint]}`;
}

export const cropSentence = (issue: CropIssue) => `The ${issue.edge} edge ${cuts(issue)}.`;

// The label on the photo, above the cut: "Cuts at the knees", "Cuts off their feet".
export const cropLabel = (issue: CropIssue) => cuts(issue).replace('cuts them at', 'cuts at').replace(/^c/, 'C');

// An edge looks natural between joints and awkward on one. Each cut gets one move that takes the edge to
// the next good line past the joint, always showing more of the person (docs/design/canvas, R-Crop boards):
// mid-chest, mid-thigh, a little floor under the feet, a little space beyond an arm, or all of them in.
export type GoodLine = 'chest' | 'thigh' | 'floor' | 'beyond' | 'all';

export function goodLine(issue: CropIssue): GoodLine {
  switch (issue.joint) {
    case 'neck': return 'chest';
    case 'waist': return 'thigh';
    case 'knees': case 'feet': return 'floor';
    case 'half': return 'all';
    // An arm cut by the bottom edge hangs down past the waist, so the next good line is mid-thigh.
    default: return issue.edge === 'bottom' ? 'thigh' : 'beyond';
  }
}

// Where to stop, as seen in the viewfinder: no distance needed.
function stopWhen(issue: CropIssue): string {
  switch (goodLine(issue)) {
    case 'chest': return 'Stop when it reaches mid-chest.';
    case 'thigh': return 'Stop when it reaches mid-thigh.';
    case 'floor': return issue.joint === 'knees' ? 'Stop when their feet are in, with a little floor under them.' : 'Stop when there’s a little floor under them.';
    case 'beyond': return 'Stop when there’s a little space beyond it.';
    case 'all': return 'Stop when they’re all in.';
  }
}

// One move. Half a person is brought in by turning toward the cut side; anything else by showing more:
// zooming out when the lens can, else stepping back. Never closer: you can crop in afterwards but not out,
// and closer brings the face toward the distance that distorts it (distance.ts).
function cropMove(issue: CropIssue, settings: CameraSettings): string {
  if (issue.joint === 'half') return `Turn the camera a little ${issue.edge}.`;
  const little = issue.joint === 'feet' || goodLine(issue) === 'beyond';
  return `${canZoomOut(settings) ? 'Zoom out' : 'Step back'}${little ? ' a little' : ''}.`;
}

// ---- What the coach is told, and what the app says ----------------------------------------------------

export const FOCUS_KEY = 'Measured focus (full size)';
export const LEVEL_KEY = 'Measured level';
export const FRAMING_KEY = 'Measured framing';
export const DISTANCE_KEY = 'Measured face distance';

export function measuredSettings(m: Measured): CameraSettings {
  const out: CameraSettings = {};
  const focus = focusVerdict(m.sharpness);
  if (focus === 'all_soft') out[FOCUS_KEY] = 'nothing in the frame is fully sharp (missed focus or camera shake)';
  else if (focus === 'face_soft') out[FOCUS_KEY] = `the face is clearly softer than ${placeName(m.sharpness.sharpest!)}, so focus missed the person`;
  else if (focus === 'ok') out[FOCUS_KEY] = m.sharpness.subject !== null ? 'the face is sharp' : 'sharp';
  const level = levelVerdict(m.tilt);
  if (level === 'tilted') out[LEVEL_KEY] = `tilted: upright edges lean ${formatAngle(Math.abs(m.tilt!.degrees))}, the horizon sits low on the ${lowSide(m.tilt!)}`;
  else if (level === 'ok') out[LEVEL_KEY] = 'level: upright edges are straight';
  if (m.crop[0]) out[FRAMING_KEY] = cropSentence(m.crop[0]).replace(/\.$/, '');
  else if (m.personFound) out[FRAMING_KEY] = 'no frame edge cuts the person at a joint';
  // A rough estimate is told only when it is far enough not to matter if it is off.
  if (m.distance && (m.distance.from === 'pupils' || m.distance.meters >= SCREEN)) {
    const close = m.distance.meters < TOO_CLOSE ? ': close enough to make the nose look bigger' : '';
    out[DISTANCE_KEY] = `the face was ≈ ${formatMeters(m.distance.meters)} from the camera (from the eye spacing and the focal length)${close}`;
  }
  return out;
}

/**
 * What the phone measured as fine, to show on a good shot: the face sharp at full size (or the shot sharp,
 * without a face), the frame level, no joint cut. Only what was actually measured: a shot with no upright
 * edges isn't called level, a shot with no person isn't called well framed.
 */
export interface Passed { face: boolean; sharp: boolean; level: boolean; framing: boolean }

export function passedChecks(m: Measured | null): Passed {
  if (!m) return { face: false, sharp: false, level: false, framing: false };
  const focusOk = focusVerdict(m.sharpness) === 'ok';
  const face = focusOk && !!m.head && m.sharpness.subject !== null;
  return { face, sharp: focusOk && !face, level: levelVerdict(m.tilt) === 'ok', framing: m.personFound && m.crop.length === 0 };
}

export interface MeasuredFix {
  kind: 'focus' | 'sharper' | 'level' | 'distance' | 'crop';
  title: string;
  text: string;
  /** For a tilted frame: which way and how far to turn the camera, e.g. "clockwise ≈ 2°". */
  turn?: string;
}

/**
 * A problem the phone measured, which comes before anything the coach suggests: focus, level, distance,
 * framing. Distance before framing: stepping back changes where the edges fall anyway.
 */
export function measuredFix(m: Measured | null, settings: CameraSettings): MeasuredFix | null {
  if (!m) return null;
  const focus = focusVerdict(m.sharpness);
  if (focus === 'face_soft') {
    return { kind: 'focus', title: 'Refocus on the face.', text: `Focus landed on ${placeName(m.sharpness.sharpest!)}, not the face. Put the focus point on their eyes.` };
  }
  if (focus === 'all_soft') {
    const shake = settings['Handheld shake risk'];
    return {
      kind: 'sharper',
      title: 'Make the next one sharper.',
      text: shake ? `Nothing is fully sharp, and ${settings['Shutter speed']} is slow for this lens. Use a faster shutter or brace the camera.` : 'Nothing is fully sharp. Hold still and let the camera confirm focus before you shoot.',
    };
  }
  if (levelVerdict(m.tilt) === 'tilted') {
    const amount = formatAngle(Math.abs(m.tilt!.degrees));
    const way = m.tilt!.degrees > 0 ? 'clockwise' : 'counterclockwise';
    return { kind: 'level', title: 'Level the camera.', text: `Upright edges in your shot lean ${amount}. Turn the camera ${way} ${amount}.`, turn: `${way} ${amount}` };
  }
  const close = distanceFix(m.distance, settings);
  if (close) return { kind: 'distance', ...close };
  const crop = m.crop[0];
  if (crop) return { kind: 'crop', title: cropMove(crop, settings), text: `${cropSentence(crop)} ${stopWhen(crop)}` };
  return null;
}
