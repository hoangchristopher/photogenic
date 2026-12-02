// Whether the camera was held level, measured on the phone from the straight lines in the shot.
//
// The vertical edges of posts, walls and door frames are plumb in the world. In a photo they all point at
// one vanishing point: straight above or below the middle of the frame when the camera looks up or down
// (so they lean toward or away from each other), or at infinity when it doesn't (so they're parallel).
// Rolling the camera turns all of them together. So the vertical through the middle of the frame leans
// by exactly the roll, whatever the pitch. Lines through one point satisfy t = a + b·u exactly, with t
// each edge's lean and u where it crosses the middle row, so a straight-line fit of lean against
// crossing gives the roll as its intercept.

export interface Segment { x1: number; y1: number; x2: number; y2: number; length: number }

// ---- Straight edges -----------------------------------------------------------------------------
// A small version of LSD (von Gioi et al., 2012): grow regions of pixels whose edges point the same way,
// then keep the long, thin ones.

const TOLERANCE = Math.PI / 8; // 22.5°: how far a pixel's edge may turn from its region's, as in LSD
const MIN_GRADIENT = 2 / Math.sin(TOLERANCE); // LSD's threshold, in grey levels
const MAX_SPREAD = 1.2; // px: how far, on average, a straight edge's pixels lie off its axis

function smooth(gray: Float32Array, w: number, h: number): Float32Array {
  const tmp = new Float32Array(gray.length);
  const out = new Float32Array(gray.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      tmp[i] = (gray[i - (x > 0 ? 1 : 0)] + 2 * gray[i] + gray[i + (x < w - 1 ? 1 : 0)]) / 4;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      out[i] = (tmp[i - (y > 0 ? w : 0)] + 2 * tmp[i] + tmp[i + (y < h - 1 ? w : 0)]) / 4;
    }
  }
  return out;
}

/** Straight edges at least `minLength` pixels long, in the image's own pixels. */
export function findSegments(gray: Float32Array, w: number, h: number, minLength: number): Segment[] {
  if (w < 3 || h < 3) return [];
  const g = smooth(gray, w, h);
  const n = w * h;
  const mag = new Float32Array(n);
  const angle = new Float32Array(n);
  let top = 0;
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x;
      const gx = (g[i + 1] + g[i + w + 1] - g[i] - g[i + w]) / 2;
      const gy = (g[i + w] + g[i + w + 1] - g[i] - g[i + 1]) / 2;
      mag[i] = Math.hypot(gx, gy);
      angle[i] = Math.atan2(gx, -gy); // along the edge, not across it
      if (mag[i] > top) top = mag[i];
    }
  }
  if (top <= MIN_GRADIENT) return [];

  // Seeds from the strongest edges down (a bucket sort, as in LSD).
  const BINS = 1024;
  const counts = new Int32Array(BINS + 1);
  const bin = (m: number) => Math.min(BINS - 1, Math.floor((m / top) * BINS));
  for (let i = 0; i < n; i++) if (mag[i] > MIN_GRADIENT) counts[bin(mag[i]) + 1]++;
  for (let b = 0; b < BINS; b++) counts[b + 1] += counts[b];
  const order = new Int32Array(counts[BINS]);
  const fill = counts.slice(0, BINS);
  for (let i = 0; i < n; i++) if (mag[i] > MIN_GRADIENT) order[fill[bin(mag[i])]++] = i;

  const used = new Uint8Array(n);
  const region = new Int32Array(n);
  const segments: Segment[] = [];
  for (let s = order.length - 1; s >= 0; s--) {
    const seed = order[s];
    if (used[seed]) continue;
    used[seed] = 1;
    region[0] = seed;
    let count = 1;
    let sx = Math.cos(angle[seed]), sy = Math.sin(angle[seed]);
    let theta = angle[seed];
    for (let k = 0; k < count; k++) {
      const px = region[k] % w, py = (region[k] - px) / w;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const qx = px + dx, qy = py + dy;
          if (qx < 0 || qy < 0 || qx >= w - 1 || qy >= h - 1) continue;
          const q = qy * w + qx;
          if (used[q] || mag[q] <= MIN_GRADIENT) continue;
          let diff = Math.abs(angle[q] - theta);
          if (diff > Math.PI) diff = 2 * Math.PI - diff;
          if (diff > TOLERANCE) continue;
          used[q] = 1;
          region[count++] = q;
          sx += Math.cos(angle[q]);
          sy += Math.sin(angle[q]);
          theta = Math.atan2(sy, sx);
        }
      }
    }
    if (count < minLength) continue; // too few pixels to be that long

    // The region's axis, weighted by edge strength. Gradients sit between pixels, hence the half pixel.
    let m0 = 0, mx = 0, my = 0;
    for (let k = 0; k < count; k++) {
      const p = region[k], x = (p % w) + 0.5, y = Math.floor(p / w) + 0.5;
      m0 += mag[p]; mx += mag[p] * x; my += mag[p] * y;
    }
    const cx = mx / m0, cy = my / m0;
    let cxx = 0, cyy = 0, cxy = 0;
    for (let k = 0; k < count; k++) {
      const p = region[k], x = (p % w) + 0.5 - cx, y = Math.floor(p / w) + 0.5 - cy;
      cxx += mag[p] * x * x; cyy += mag[p] * y * y; cxy += mag[p] * x * y;
    }
    const phi = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    const ux = Math.cos(phi), uy = Math.sin(phi);
    let lo = Infinity, hi = -Infinity, across = 0;
    for (let k = 0; k < count; k++) {
      const p = region[k], x = (p % w) + 0.5 - cx, y = Math.floor(p / w) + 0.5 - cy;
      const along = x * ux + y * uy, off = -x * uy + y * ux;
      if (along < lo) lo = along;
      if (along > hi) hi = along;
      across += mag[p] * off * off;
    }
    const length = hi - lo;
    if (length < minLength || Math.sqrt(across / m0) > MAX_SPREAD) continue;
    segments.push({ x1: cx + ux * lo, y1: cy + uy * lo, x2: cx + ux * hi, y2: cy + uy * hi, length });
  }
  return segments;
}

// ---- The roll -----------------------------------------------------------------------------------

export interface Tilt {
  /** How far the scene is turned clockwise in the photo, in degrees: positive means it sits low on the right. */
  degrees: number;
  /** How sure the fit is: one standard deviation, in degrees. */
  sd: number;
  /** The plumb edges it was measured from, in 0–1 of the photo. */
  lines: Segment[];
}

const NEAR_VERTICAL = Math.tan((20 * Math.PI) / 180); // steeper edges than this aren't taken for plumb ones
// Branches and grass are straight for a short way and lean every which way, so only long edges count, and
// it takes three that agree. Posts and door frames easily pass; a few twigs that happen to line up don't.
const PLUMB_MIN = 0.12; // share of the photo's height
const MIN_AGREE = 3;
const INLIER = Math.tan((1 * Math.PI) / 180); // an edge agrees with a fit when it's within 1° of it
const LINE_SD = Math.tan((0.4 * Math.PI) / 180); // how plumb real posts and walls are
const END_SD = 1.5; // px: how well an edge's ends are found
const PITCH_SD = 0.15; // the prior on looking up or down: tan(pitch), about ±9° for one standard deviation
const MAX_PITCH = 0.6; // tan 31°
const CANDIDATES = 60;
const SAME_SITE = 0.04; // share of the photo's width: edges closer than this belong to one object
const STABLE = 1.5; // degrees the roll may move when one object is left out, beyond what the rest can tell
// Handheld shots that drift off level drift a few degrees. A bigger lean is a deliberate tilted frame or
// lines that were never vertical (floorboards seen from above), so it isn't called a mistake here.
const MAX_ROLL = 6;

interface Edge { t: number; v: number; len: number; seg: Segment }

function fit(edges: Edge[]): { a: number; b: number; varA: number } {
  let s0 = 0, s1 = 0, s2 = 0, r0 = 0, r1 = 0;
  for (const e of edges) {
    const wgt = 1 / (LINE_SD ** 2 + (END_SD / e.len) ** 2);
    s0 += wgt; s1 += wgt * e.v; s2 += wgt * e.v * e.v; r0 += wgt * e.t; r1 += wgt * e.v * e.t;
  }
  s2 += 1 / PITCH_SD ** 2;
  const det = s0 * s2 - s1 * s1;
  return { a: (s2 * r0 - s1 * r1) / det, b: (s0 * r1 - s1 * r0) / det, varA: s2 / det };
}

/**
 * The camera's roll, from the near-vertical edges among `segments` (in pixels of a w×h image). Edges whose
 * middle falls inside `skip` (0–1 of the photo, such as the person) aren't used: people and trees aren't
 * plumb. Null when there aren't enough edges that agree.
 */
export function measureTilt(segments: Segment[], w: number, h: number, skip: { x: number; y: number; w: number; h: number } | null = null): Tilt | null {
  const f = Math.hypot(w, h); // focal length ≈ the diagonal (43 mm equivalent); it only scales the pitch prior
  const edges: Edge[] = [];
  for (const s of segments) {
    const [top, bottom] = s.y1 <= s.y2 ? [{ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }] : [{ x: s.x2, y: s.y2 }, { x: s.x1, y: s.y1 }];
    const dy = bottom.y - top.y;
    if (dy <= 0 || s.length < PLUMB_MIN * h) continue;
    const t = (bottom.x - top.x) / dy;
    if (Math.abs(t) > NEAR_VERTICAL) continue;
    const mx = (top.x + bottom.x) / 2, my = (top.y + bottom.y) / 2;
    if (skip && mx / w >= skip.x && mx / w <= skip.x + skip.w && my / h >= skip.y && my / h <= skip.y + skip.h) continue;
    const u = mx + (h / 2 - my) * t; // where the edge crosses the middle row
    edges.push({ t, v: (u - w / 2) / f, len: s.length, seg: s });
  }
  if (edges.length < MIN_AGREE) return null;
  edges.sort((p, q) => q.len - p.len);
  const pool = edges.slice(0, CANDIDATES);

  // Try every edge alone (parallel verticals) and every pair (a vanishing point); keep the one most
  // edge length agrees with.
  const support = (a: number, b: number) => pool.reduce((sum, e) => (Math.abs(e.t - a - b * e.v) < INLIER ? sum + e.len : sum), 0);
  let best = { a: 0, b: 0, score: -1 };
  for (let i = 0; i < pool.length; i++) {
    const score = support(pool[i].t, 0);
    if (score > best.score) best = { a: pool[i].t, b: 0, score };
    for (let j = i + 1; j < pool.length; j++) {
      const dv = pool[j].v - pool[i].v;
      if (Math.abs(dv) < 0.05) continue;
      const b = (pool[j].t - pool[i].t) / dv;
      if (Math.abs(b) > MAX_PITCH) continue;
      const a = pool[i].t - b * pool[i].v;
      const s = support(a, b);
      if (s > best.score) best = { a, b, score: s };
    }
  }

  let model = { a: best.a, b: best.b, varA: Infinity };
  let inliers: Edge[] = [];
  for (let round = 0; round < 3; round++) {
    inliers = edges.filter((e) => Math.abs(e.t - model.a - model.b * e.v) < INLIER);
    if (inliers.length < MIN_AGREE) return null;
    model = fit(inliers);
  }
  const deg = (x: number) => (x * 180) / Math.PI;
  const roll = (m: { a: number }) => -deg(Math.atan(m.a));

  // The answer mustn't hang on one object. Edges that cross the middle row close together belong to one
  // thing (both sides of a post, a vase); leave each such thing out in turn, and what the rest say must
  // still agree, as far as they can tell on their own (one post alone can't tell a lean from looking up).
  // A curved vase lined up with a wall edge passes the fit as a steep vanishing point, but not this.
  const sites: Edge[][] = [];
  for (const e of [...inliers].sort((p, q) => p.v - q.v)) {
    const last = sites.at(-1);
    if (last && e.v - last.at(-1)!.v < SAME_SITE * (w / f)) last.push(e);
    else sites.push([e]);
  }
  if (sites.length < 2) return null;
  for (const site of sites) {
    const rest = fit(inliers.filter((e) => !site.includes(e)));
    if (Math.abs(roll(rest) - roll(model)) > STABLE + 2 * deg(Math.sqrt(rest.varA))) return null;
  }
  const degrees = roll(model);
  if (Math.abs(degrees) > MAX_ROLL) return null;
  return {
    degrees,
    sd: deg(Math.sqrt(model.varA)),
    lines: inliers.map(({ seg }) => ({ x1: seg.x1 / w, y1: seg.y1 / h, x2: seg.x2 / w, y2: seg.y2 / h, length: seg.length })),
  };
}
