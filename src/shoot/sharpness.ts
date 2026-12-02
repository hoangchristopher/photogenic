// Full-resolution sharpness, measured on the phone. The coach only sees a 1024 px copy, where a missed
// focus still looks sharp, so focus is judged here at 100 % instead, decided in code.
//
// The score is the re-blur metric (Crété-Roffet et al., 2007): blur a patch a little more and measure how
// much of its pixel-to-pixel contrast that takes away. A sharp patch loses a lot, so it scores low; a soft
// patch is already blurred and barely changes, so it scores high. It depends far less on how much texture
// a patch has than raw edge strength does, which matters when comparing a face with moss or leaves.

export interface Patch { score: number; detail: number }

const RADIUS = 4; // the 9-pixel box blur of the original paper

function boxBlur(gray: Float32Array, w: number, h: number, vertical: boolean): Float32Array {
  const out = new Float32Array(w * h);
  const [outer, inner] = vertical ? [w, h] : [h, w];
  for (let o = 0; o < outer; o++) {
    for (let i = 0; i < inner; i++) {
      let sum = 0;
      for (let k = -RADIUS; k <= RADIUS; k++) {
        const j = Math.min(inner - 1, Math.max(0, i + k));
        sum += vertical ? gray[j * w + o] : gray[o * w + j];
      }
      out[vertical ? i * w + o : o * w + i] = sum / (2 * RADIUS + 1);
    }
  }
  return out;
}

/**
 * Score one grayscale patch: 0 is perfectly sharp, 1 is completely blurred. `detail` is the mean
 * pixel-to-pixel contrast (0–255 scale); flat patches such as clear sky have too little to judge, so the
 * score is null there.
 */
export function blurScore(gray: Float32Array, w: number, h: number): Patch | null {
  if (w < 2 * RADIUS + 2 || h < 2 * RADIUS + 2) return null;
  const blurV = boxBlur(gray, w, h, true);
  const blurH = boxBlur(gray, w, h, false);
  let sumV = 0, keptV = 0, sumH = 0, keptH = 0;
  for (let y = 1; y < h; y++) {
    for (let x = 1; x < w; x++) {
      const at = y * w + x;
      const dV = Math.abs(gray[at] - gray[at - w]);
      const dH = Math.abs(gray[at] - gray[at - 1]);
      sumV += dV;
      sumH += dH;
      keptV += Math.max(0, dV - Math.abs(blurV[at] - blurV[at - w]));
      keptH += Math.max(0, dH - Math.abs(blurH[at] - blurH[at - 1]));
    }
  }
  const detail = (sumV + sumH) / (2 * (w - 1) * (h - 1));
  if (!sumV || !sumH) return null;
  return { score: Math.max((sumV - keptV) / sumV, (sumH - keptH) / sumH), detail };
}

export function toGray(rgba: Uint8ClampedArray): Float32Array {
  const gray = new Float32Array(rgba.length / 4);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j++) gray[j] = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  return gray;
}

export const MIN_DETAIL = 2.5; // below this a patch is too flat to judge (sky, a plain wall)
export const TILE = 256;

export interface Rect { x: number; y: number; w: number; h: number } // in photo pixels

// A grid of 1:1 tiles across the photo; tiles never overlap the edge.
export function tileGrid(width: number, height: number, size = TILE): Rect[] {
  const cols = Math.max(1, Math.round(width / (size * 2.5)));
  const rows = Math.max(1, Math.round(height / (size * 2.5)));
  const tiles: Rect[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx = ((c + 0.5) / cols) * width;
      const cy = ((r + 0.5) / rows) * height;
      const w = Math.min(size, width), h = Math.min(size, height);
      tiles.push({ x: Math.round(Math.min(width - w, Math.max(0, cx - w / 2))), y: Math.round(Math.min(height - h, Math.max(0, cy - h / 2))), w, h });
    }
  }
  return tiles;
}

export interface Sharpness {
  /** The sharpest patch with enough detail to judge, and where it is (0–1 of the photo). */
  sharpest: { score: number; x: number; y: number } | null;
  /** The face, when a person was found, measured the same way. */
  subject: number | null;
}

// Reads 1:1 pixels from the full-size photo; nothing is scaled, so softness can't hide.
export function measureSharpness(source: CanvasImageSource, width: number, height: number, subject: Rect | null): Sharpness {
  const canvas = Object.assign(document.createElement('canvas'), { width: TILE * 2, height: TILE * 2 });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { sharpest: null, subject: null };
  const read = (r: Rect) => {
    ctx.clearRect(0, 0, r.w, r.h);
    ctx.drawImage(source, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    return blurScore(toGray(ctx.getImageData(0, 0, r.w, r.h).data), r.w, r.h);
  };
  let sharpest: Sharpness['sharpest'] = null;
  for (const t of tileGrid(width, height)) {
    const p = read(t);
    if (p && p.detail >= MIN_DETAIL && (!sharpest || p.score < sharpest.score)) {
      sharpest = { score: p.score, x: (t.x + t.w / 2) / width, y: (t.y + t.h / 2) / height };
    }
  }
  const s = subject && read(subject);
  return { sharpest, subject: s && s.detail >= MIN_DETAIL ? s.score : null };
}
