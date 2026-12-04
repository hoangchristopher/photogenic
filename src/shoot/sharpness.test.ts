import { describe, expect, it } from 'vitest';
import { blurScore, tileGrid } from './sharpness';

// A deterministic noisy patch: fine detail, like leaves or hair in focus.
function noise(w: number, h: number): Float32Array {
  let seed = 7;
  return Float32Array.from({ length: w * h }, () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) * 255);
}

// The same patch as a lens out of focus would draw it: a soft, bell-shaped blur (three small box blurs).
function blurred(gray: Float32Array, w: number, h: number): Float32Array {
  return [2, 2, 2].reduce((g, radius) => boxBlur2d(g, w, h, radius), gray);
}

function boxBlur2d(gray: Float32Array, w: number, h: number, radius: number): Float32Array {
  const out = new Float32Array(gray.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0, n = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const yy = Math.min(h - 1, Math.max(0, y + dy)), xx = Math.min(w - 1, Math.max(0, x + dx));
          sum += gray[yy * w + xx];
          n++;
        }
      }
      out[y * w + x] = sum / n;
    }
  }
  return out;
}

describe('blurScore', () => {
  it('scores a sharp patch low and the same patch out of focus high', () => {
    const sharp = noise(64, 64);
    const soft = blurScore(blurred(sharp, 64, 64), 64, 64)!;
    const crisp = blurScore(sharp, 64, 64)!;
    expect(crisp.score).toBeLessThan(0.3);
    expect(soft.score).toBeGreaterThan(0.5);
    expect(crisp.detail).toBeGreaterThan(soft.detail);
  });

  it('has nothing to judge on a flat patch or one too small to blur', () => {
    expect(blurScore(new Float32Array(64 * 64).fill(128), 64, 64)).toBeNull();
    expect(blurScore(noise(8, 8), 8, 8)).toBeNull();
  });
});

describe('tileGrid', () => {
  it('spreads 1:1 tiles over a full-size photo without crossing its edges', () => {
    const tiles = tileGrid(6000, 4000);
    expect(tiles).toHaveLength(9 * 6);
    for (const t of tiles) {
      expect(t.w).toBe(256);
      expect(t.x).toBeGreaterThanOrEqual(0);
      expect(t.y).toBeGreaterThanOrEqual(0);
      expect(t.x + t.w).toBeLessThanOrEqual(6000);
      expect(t.y + t.h).toBeLessThanOrEqual(4000);
    }
  });

  it('uses the whole photo when it is smaller than a tile', () => {
    expect(tileGrid(200, 100)).toEqual([{ x: 0, y: 0, w: 200, h: 100 }]);
  });
});
