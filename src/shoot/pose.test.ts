import { describe, expect, it } from 'vitest';
import pkg from '../../package.json';
import { cropIssues, eyePoints, headPatch, MEDIAPIPE_VERSION, type Body, type Point } from './pose';

// Where each of BlazePose's landmarks sits on a person standing upright and facing the camera, in torsos
// (shoulder joints to hip joints) from the middle of their shoulders.
const STANDING: [number, number][] = [
  [0, -0.55], [-0.06, -0.62], [-0.09, -0.62], [-0.12, -0.62], [0.06, -0.62], [0.09, -0.62], [0.12, -0.62], // nose, eyes
  [-0.18, -0.58], [0.18, -0.58], [-0.05, -0.45], [0.05, -0.45], // ears, mouth
  [-0.2, 0], [0.2, 0], [-0.25, 0.55], [0.25, 0.55], [-0.27, 1.05], [0.27, 1.05], // shoulders, elbows, wrists
  [-0.29, 1.28], [0.29, 1.28], [-0.28, 1.3], [0.28, 1.3], [-0.25, 1.25], [0.25, 1.25], // pinkies, index fingers, thumbs
  [-0.12, 1], [0.12, 1], [-0.12, 1.7], [0.12, 1.7], [-0.12, 2.4], [0.12, 2.4], // hips, knees, ankles
  [-0.12, 2.45], [0.12, 2.45], [-0.15, 2.55], [0.15, 2.55], // heels, toes
];

/**
 * A standing person as the model reports them. `shoulders` is where the middle of their shoulders is in
 * the frame (0–1, may lie outside), `torso` their size as a share of the frame's height.
 */
function standing({ x = 0.5, shoulders = 0.3, torso = 0.25, aspect = 1, seen = (_i: number) => 0.99 }: {
  x?: number; shoulders?: number; torso?: number; aspect?: number; seen?: (i: number) => number;
} = {}): Body {
  return STANDING.map(([dx, dy], i): Point => ({ x: x + (dx * torso) / aspect, y: shoulders + dy * torso, visibility: seen(i) }));
}

// Puts landmark `joint` exactly `offset` torsos past the bottom edge (negative: inside the frame).
const shouldersFor = (joint: number, offset = 0, torso = 0.25) => 1 + offset * torso - STANDING[joint][1] * torso;
const joints = (body: Body, aspect = 1) => cropIssues(body, aspect).map((c) => `${c.joint}@${c.edge}`);


// The pose model's real output for a tight headshot (only the face and shoulders in the frame; 600×800,
// picsum.photos id 1027). Everything below the shoulders is a guess it can't see: hips two frames below the
// photo, feet four frames down and off to the right.
const HEADSHOT_ASPECT = 0.75;
const HEADSHOT: Body = [
  [0.523, 0.507, 1], [0.595, 0.409, 1], [0.649, 0.402, 1], [0.699, 0.395, 1], [0.468, 0.425, 1], [0.436, 0.429, 1],
  [0.401, 0.434, 1], [0.79, 0.421, 1], [0.422, 0.471, 1], [0.643, 0.607, 1], [0.494, 0.615, 1], [0.969, 0.801, 0.96],
  [0.395, 0.853, 0.96], [1.423, 1.238, 0.43], [0.313, 1.29, 0.04], [0.967, 0.985, 0.39], [0.373, 1.13, 0.12], [0.884, 0.919, 0.43],
  [0.342, 1.099, 0.19], [0.868, 0.879, 0.5], [0.365, 1.075, 0.24], [0.877, 0.92, 0.46], [0.41, 1.095, 0.24], [1.317, 2.01, 0],
  [0.673, 2.034, 0], [1.387, 2.954, 0.01], [0.761, 2.975, 0], [1.486, 3.804, 0], [0.911, 3.814, 0], [1.555, 3.939, 0],
  [0.95, 3.935, 0], [1.362, 4.016, 0], [0.878, 4.067, 0],
].map(([x, y, visibility]) => ({ x, y, visibility }));

describe('cropIssues', () => {
  it('finds nothing when the whole person is in the frame', () => {
    expect(joints(standing())).toEqual([]);
  });

  it('flags a bottom edge on the knees, the hips, or just above the ankles', () => {
    expect(joints(standing({ shoulders: shouldersFor(25) }))).toEqual(['knees@bottom']);
    // At the hips, the hands hanging by them are cut off too; the waist comes first.
    expect(joints(standing({ shoulders: shouldersFor(23) }))).toEqual(['waist@bottom', 'hand@bottom']);
    // The ankles just out of the frame: their feet are cut off.
    expect(joints(standing({ shoulders: shouldersFor(27, 0.1) }))).toEqual(['feet@bottom']);
    // The ankles in, the toes out.
    expect(joints(standing({ shoulders: shouldersFor(27, -0.04) }))).toEqual(['feet@bottom']);
  });

  it('leaves the classic crop lines alone: mid-thigh and mid-shin', () => {
    expect(joints(standing({ shoulders: shouldersFor(25, -0.35) }))).toEqual([]);
    expect(joints(standing({ shoulders: shouldersFor(27, -0.35) }))).toEqual([]);
  });

  it('measures against the person, so a small figure and a close one are judged the same', () => {
    for (const torso of [0.1, 0.4]) {
      expect(joints(standing({ torso, shoulders: shouldersFor(25, -0.08, torso), aspect: 1.5 }), 1.5)).toEqual(['knees@bottom']);
      expect(joints(standing({ torso, shoulders: shouldersFor(25, -0.35, torso), aspect: 1.5 }), 1.5)).toEqual([]);
    }
  });

  it('places unseen knees itself instead of trusting the model’s guess squeezed in at the edge', () => {
    // Cut mid-thigh. The model can't see the knees and guesses them just inside the frame.
    const body = standing({ shoulders: shouldersFor(25, -0.35), seen: (i) => (i >= 25 ? 0.1 : 0.99) });
    for (const i of [25, 26]) body[i] = { ...body[i], y: 0.99 };
    expect(joints(body)).toEqual([]);
    // Cut at the knees. The model guesses them well above the edge; placed from the hips, they're on it.
    const atKnees = standing({ shoulders: shouldersFor(25), seen: (i) => (i >= 25 ? 0.1 : 0.99) });
    for (const i of [25, 26]) atKnees[i] = { ...atKnees[i], y: 0.93 };
    expect(joints(atKnees)).toEqual(['knees@bottom']);
  });

  it('ignores an unseen knee the model folds up beside the hip', () => {
    // The bottom edge is on the hips. The model can't see the knees and guesses one sideways, at hip height.
    const body = standing({ shoulders: shouldersFor(23, -0.05), seen: (i) => (i >= 25 ? 0.05 : 0.99) });
    body[25] = { ...body[23], x: body[23].x - 0.03, visibility: 0.02 };
    expect(joints(body)[0]).toBe('waist@bottom');
  });

  it('keeps feet that are in the frame, even with the toes hidden behind the heels', () => {
    // Walking away: the heels are just inside the bottom edge, the toes out of sight in front of them.
    const body = standing({ shoulders: shouldersFor(29, -0.02), seen: (i) => (i === 31 || i === 32 ? 0.3 : 0.99) });
    for (const i of [31, 32]) body[i] = { ...body[i], y: body[i - 2].y - 0.005 };
    expect(joints(body)).toEqual([]);
  });

  it('flags the neck when the mouth is in and the shoulders are out', () => {
    expect(joints(standing({ shoulders: 1.02 }))).toEqual(['neck@bottom']);
  });

  it('flags a side edge that cuts the person in half, but not one shoulder out of a portrait', () => {
    expect(joints(standing({ x: 1.01 }))[0]).toBe('half@right');
    expect(joints(standing({ x: -0.01 }))[0]).toBe('half@left');
    expect(joints(standing({ x: 0.97, torso: 0.4 }))).not.toContain('half@right');
  });

  it('leaves a headshot alone: no joint guessed far outside the frame counts as cut', () => {
    expect(joints(HEADSHOT, HEADSHOT_ASPECT)).toEqual([]);
  });

  it('does not call hands cut off in a shoulders-up shot, where the arms are out of the frame', () => {
    // Bottom edge just below the shoulders. The model can't see the arms; it guesses the elbows below the frame and
    // the hands folded up just past the bottom edge.
    const torso = 0.6;
    const body = standing({ torso, shoulders: 1 - 0.25 * torso, seen: (i) => (i >= 13 ? 0.05 : 0.99) });
    for (const i of [13, 14]) body[i] = { ...body[i], y: 1.3 };
    for (const i of [15, 16, 17, 18, 19, 20, 21, 22]) body[i] = { ...body[i], y: 1.04 };
    expect(joints(body)).toEqual([]);
  });

  it('still calls a hand cut off when the forearm leading to it is in the photo', () => {
    // Waist-up, arms hanging: the elbows are in and seen, the wrists just past the bottom edge.
    expect(joints(standing({ shoulders: shouldersFor(15, 0.04) }))).toContain('hand@bottom');
  });

  it('does not call a shoulders-up shot cut in half because of hips guessed below the frame', () => {
    // Off-center to the right, shoulders in. The unseen hips are guessed below the photo, past the right edge.
    const torso = 0.6;
    const body = standing({ x: 0.7, torso, shoulders: 1 - 0.25 * torso, seen: (i) => (i >= 13 ? 0.05 : 0.99) });
    for (const i of [23, 24]) body[i] = { ...body[i], x: 1.08 };
    expect(joints(body)).toEqual([]);
  });

  it('says where the edge cuts, as a point on that edge', () => {
    const [issue] = cropIssues(standing({ shoulders: shouldersFor(25) }));
    expect(issue.at.y).toBe(1);
    expect(issue.at.x).toBeCloseTo(0.47, 2);
  });

  it('says which stretch of the edge crosses the person, for the bracket drawn on it', () => {
    // At the knees: the legs down to the toes (0.15 torsos either side of the middle), widened 0.15 torsos.
    const [knees] = cropIssues(standing({ shoulders: shouldersFor(25) }));
    expect(knees.span[0]).toBeCloseTo(0.5 - 0.3 * 0.25, 3);
    expect(knees.span[1]).toBeCloseTo(0.5 + 0.3 * 0.25, 3);
    // At the waist: the arms hang beside the hips, so the stretch reaches the elbows and wrists.
    const [waist] = cropIssues(standing({ shoulders: shouldersFor(23) }));
    expect(waist.joint).toBe('waist');
    expect(waist.span[1] - waist.span[0]).toBeCloseTo(2 * (0.29 + 0.15) * 0.25, 2);
    // At the neck: as wide as the head.
    const [neck] = cropIssues(standing({ shoulders: 1.02 }));
    expect(neck.span[1] - neck.span[0]).toBeCloseTo(2 * (0.18 + 0.1) * 0.25, 3);
    // Through the body: down a side edge from the nose to the ankles, widened 0.1 torsos.
    const [half] = cropIssues(standing({ x: 1.01 }));
    expect(half.span[0]).toBeCloseTo(0.3 - (0.55 + 0.1) * 0.25, 3);
    expect(half.span[1]).toBeCloseTo(0.3 + (2.4 + 0.1) * 0.25, 3);
    // Kept inside the frame.
    expect(cropIssues(standing({ x: 1.01, shoulders: 0.1 }))[0].span[0]).toBe(0);
  });
});

describe('headPatch', () => {
  it('is a square of full-size pixels centered between the eyes', () => {
    const rect = headPatch(standing(), 6000, 4000)!;
    expect(rect.w).toBe(rect.h);
    expect(rect.w).toBeLessThanOrEqual(384);
    expect(rect.x + rect.w / 2).toBeCloseTo(3000, -1);
    expect(rect.y + rect.h / 2).toBeCloseTo((0.3 - 0.62 * 0.25) * 4000, -1);
  });

  it('is at least big enough to judge, even for a small face', () => {
    expect(headPatch(standing({ torso: 0.02 }), 6000, 4000)!.w).toBe(96);
  });

  it('is null when the head is out of the frame', () => {
    expect(headPatch(standing({ shoulders: -0.1 }), 6000, 4000)).toBeNull();
  });
});

it('loads the MediaPipe runtime of the same version as the installed package', () => {
  expect(pkg.dependencies['@mediapipe/tasks-vision']).toBe(MEDIAPIPE_VERSION);
});

describe('eyePoints', () => {
  it('gives both eye centers in photo pixels', () => {
    const [a, b] = eyePoints(standing({ shoulders: 0.5, torso: 0.4 }), 6000, 4000)!;
    expect(a.x).toBeCloseTo(6000 * (0.5 - 0.09 * 0.4));
    expect(b.x).toBeCloseTo(6000 * (0.5 + 0.09 * 0.4));
    expect(a.y).toBeCloseTo(4000 * (0.5 - 0.62 * 0.4));
  });

  it('has none for a person facing away or with an eye out of the frame', () => {
    expect(eyePoints(standing({ seen: (i) => (i === 2 || i === 5 ? 0.2 : 0.99) }), 6000, 4000)).toBeNull();
    expect(eyePoints(standing({ x: 0.01, torso: 0.4 }), 6000, 4000)).toBeNull();
  });
});
