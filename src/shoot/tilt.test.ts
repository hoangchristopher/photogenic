import { describe, expect, it } from 'vitest';
import { findSegments, measureTilt, type Segment } from './tilt';

const W = 680, H = 1020; // a portrait small copy
const rad = (deg: number) => (deg * Math.PI) / 180;

/**
 * An upright edge of `length` (share of H) centered at (x, y) (shares of W and H), as it shows in a photo
 * turned `roll` degrees clockwise about its center.
 */
function upright(x: number, y: number, length: number, roll = 0): Segment {
  const px = x * W, py = y * H, half = (length * H) / 2;
  const s = Math.sin(rad(roll)), c = Math.cos(rad(roll));
  const turn = (ax: number, ay: number) => {
    const dx = ax - W / 2, dy = ay - H / 2;
    return [W / 2 + dx * c - dy * s, H / 2 + dx * s + dy * c];
  };
  const [x1, y1] = turn(px, py - half);
  const [x2, y2] = turn(px, py + half);
  return { x1, y1, x2, y2, length: length * H };
}

// Upright edges seen from a camera looking up: they lean in toward a point high above the frame.
function lookingUp(x: number, y: number, length: number, roll = 0): Segment {
  const vanish = { x: W / 2, y: -3 * H };
  const top = y - length / 2, bottom = y + length / 2;
  const along = (py: number) => vanish.x + ((x * W - vanish.x) * (py * H - vanish.y)) / (y * H - vanish.y);
  const seg = { x1: along(top), y1: top * H, x2: along(bottom), y2: bottom * H };
  const s = Math.sin(rad(roll)), c = Math.cos(rad(roll));
  const turn = (ax: number, ay: number) => [W / 2 + (ax - W / 2) * c - (ay - H / 2) * s, H / 2 + (ax - W / 2) * s + (ay - H / 2) * c];
  const [x1, y1] = turn(seg.x1, seg.y1);
  const [x2, y2] = turn(seg.x2, seg.y2);
  return { x1, y1, x2, y2, length: Math.hypot(x2 - x1, y2 - y1) };
}

// Two posts of a gate, both sides of each.
const gate = (edge: (x: number, y: number, len: number, roll?: number) => Segment, roll = 0) =>
  [0.25, 0.28, 0.78, 0.81].map((x) => edge(x, 0.55, 0.3, roll));

describe('measureTilt', () => {
  it('measures a frame turned clockwise as positive: the horizon sits low on the right', () => {
    const t = measureTilt(gate(upright, 2), W, H)!;
    expect(t.degrees).toBeCloseTo(2, 1);
    expect(t.sd).toBeLessThan(0.6);
    expect(t.lines).toHaveLength(4);
    expect(measureTilt(gate(upright, -2.5), W, H)!.degrees).toBeCloseTo(-2.5, 1);
  });

  it('calls edges that lean in because the camera looks up level', () => {
    const edges = gate(lookingUp);
    // The posts lean toward each other by several degrees...
    const lean = (s: Segment) => Math.atan((s.x2 - s.x1) / (s.y2 - s.y1)) * (180 / Math.PI);
    expect(Math.abs(lean(edges[0]) - lean(edges[3]))).toBeGreaterThan(3);
    // ...but the camera wasn't turned.
    expect(measureTilt(edges, W, H)!.degrees).toBeCloseTo(0, 1);
    expect(measureTilt(gate(lookingUp, 2), W, H)!.degrees).toBeCloseTo(2, 1);
  });

  it('needs three long edges that agree, from more than one object', () => {
    expect(measureTilt(gate(upright, 2).slice(0, 2), W, H)).toBeNull();
    // Branches: short, and leaning every which way.
    expect(measureTilt([upright(0.2, 0.5, 0.08, 4), upright(0.5, 0.5, 0.09, 4), upright(0.8, 0.5, 0.1, 4)], W, H)).toBeNull();
    // Both sides of one post and a crack in it: one object.
    expect(measureTilt([upright(0.3, 0.5, 0.3, 2), upright(0.31, 0.5, 0.3, 2), upright(0.32, 0.5, 0.2, 2)], W, H)).toBeNull();
  });

  it('won’t let one object decide the answer', () => {
    // A curved vase in the middle and a wall edge at the side happen to fit one steep vanishing point.
    const vase = { x1: 0.41 * W, y1: 0.2 * H, x2: 0.46 * W, y2: 0.52 * H, length: 0.33 * H };
    const wall = [upright(0.97, 0.5, 0.9, 2.5), upright(0.98, 0.85, 0.27, 2.5)];
    expect(measureTilt([vase, ...wall], W, H)).toBeNull();
  });

  it('leaves out the person, and any lean too big to be a slip', () => {
    const legs = [upright(0.45, 0.7, 0.3, 6), upright(0.55, 0.7, 0.3, 6)];
    expect(measureTilt([...gate(upright, 2), ...legs], W, H, { x: 0.35, y: 0.2, w: 0.3, h: 0.8 })!.lines).toHaveLength(4);
    expect(measureTilt(gate(upright, 8), W, H)).toBeNull();
  });
});

// A gray photo with dark posts on a lightly textured background, turned `roll` degrees clockwise. Edges
// are soft over a pixel, as a lens and the downscale draw them (a hard pixel staircase isn't a photo).
function photo(roll: number): Float32Array {
  const gray = new Float32Array(W * H);
  const s = Math.sin(rad(roll)), c = Math.cos(rad(roll));
  const inside = (d: number) => Math.min(1, Math.max(0, 0.5 - d)); // share of the pixel inside an edge
  let seed = 3;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // Where this pixel was before the turn.
      const dx = x - W / 2, dy = y - H / 2;
      const ux = W / 2 + dx * c + dy * s, uy = H / 2 - dx * s + dy * c;
      const along = inside(Math.max(0.15 * H - uy, uy - 0.85 * H));
      const post = Math.max(...[0.2, 0.45, 0.8].map((p) => inside(Math.abs(ux - p * W) - 10))) * along;
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      gray[y * W + x] = 190 - 130 * post + (seed / 2 ** 31) * 6;
    }
  }
  return gray;
}

describe('findSegments', () => {
  it('finds the long straight edges in a photo, and the roll comes out of them', () => {
    const gray = photo(2);
    const segments = findSegments(gray, W, H, 0.06 * H);
    expect(segments.length).toBeGreaterThanOrEqual(6); // both sides of three posts
    for (const s of segments) expect(s.length).toBeGreaterThan(0.6 * H);
    expect(measureTilt(segments, W, H)!.degrees).toBeCloseTo(2, 0);
  });

  it('finds nothing in a flat photo', () => {
    expect(findSegments(new Float32Array(100 * 100).fill(128), 100, 100, 10)).toEqual([]);
  });
});
