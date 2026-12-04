import { describe, expect, it } from 'vitest';
import { distanceFix, faceDistance, focal35, formatMeters, type FaceDistance } from './distance';

// A 6000 × 4000 photo (diagonal 7211 px) at 50 mm full-frame: the lens's focal length is 8333 px.
const at = (spacing: number): [{ x: number; y: number }, { x: number; y: number }] => [{ x: 3000, y: 1500 }, { x: 3000 + spacing, y: 1500 }];
const away = (meters: number, from: FaceDistance['from'] = 'pupils'): FaceDistance => ({ meters, eyes: at(200), from });
const nikon = (focal: number) => ({ Lens: 'NIKKOR Z 24-70mm f/4 S', 'Focal length': `${focal} mm`, 'Focal length (35 mm equivalent)': `${focal} mm` });

describe('faceDistance', () => {
  it('works out the distance from the eye spacing and the focal length', () => {
    expect(faceDistance(at(400), 6000, 4000, 50)!.meters).toBeCloseTo(1.31, 2);
    // The same face at twice the focal length, from the same spot, is twice as big: same distance.
    expect(faceDistance(at(800), 6000, 4000, 100)!.meters).toBeCloseTo(1.31, 2);
    // A tilted head: the spacing is measured along the line between the eyes.
    expect(faceDistance([{ x: 3000, y: 1500 }, { x: 3240, y: 1820 }], 6000, 4000, 50)!.meters).toBeCloseTo(1.31, 2);
  });

  it('undoes the shortening of a turned head, and gives up past 40°', () => {
    // Turned 30°: 400 px spacing seen as 346 px.
    expect(faceDistance(at(346), 6000, 4000, 50, { from: 'pupils', yaw: 30 })!.meters).toBeCloseTo(1.31, 2);
    expect(faceDistance(at(346), 6000, 4000, 50, { from: 'pupils', yaw: -30 })!.from).toBe('pupils');
    expect(faceDistance(at(300), 6000, 4000, 50, { yaw: 45 })).toBeNull();
  });

  it('says nothing without the eyes, without a 35 mm focal length, or for a face too small to measure', () => {
    expect(faceDistance(null, 6000, 4000, 50)).toBeNull();
    expect(faceDistance(at(400), 6000, 4000, null)).toBeNull();
    expect(faceDistance(at(2), 6000, 4000, 50)).toBeNull();
  });
});

it('reads the 35 mm focal length from the camera settings', () => {
  expect(focal35({ 'Focal length (35 mm equivalent)': '26 mm' })).toBe(26);
  expect(focal35({ 'Focal length': '6.8 mm' })).toBeNull();
});

it('writes short distances in centimeters, to the nearest 5', () => {
  expect(formatMeters(0.47)).toBe('45 cm');
  expect(formatMeters(0.999)).toBe('1 m');
  expect(formatMeters(1.24)).toBe('1.2 m');
});

describe('distanceFix', () => {
  it('leaves a face 1 m away or farther alone, and never warns from the pose model’s rough eyes', () => {
    expect(distanceFix(away(1), nikon(24))).toBeNull();
    expect(distanceFix(null, nikon(24))).toBeNull();
    expect(distanceFix(away(0.5, 'pose'), nikon(24))).toBeNull();
  });

  it('says to step back and how far to zoom to keep the framing, within the lens’s reach', () => {
    expect(distanceFix(away(0.5), nikon(24))).toEqual({
      title: 'Step back and zoom in.',
      text: 'Their face was about 50 cm from the camera, close enough to make the nose look bigger. Step back to about 1.5 m and zoom in to about 70 mm to keep the framing.',
    });
    // 36 mm at 60 cm would need 90 mm: the 24–70 stops at 70.
    expect(distanceFix(away(0.6), nikon(36))!.text).toMatch(/Step back to about 1\.5 m and zoom in to 70 mm; frame a little looser, or crop in afterwards\.$/);
    // On a crop sensor the zoom is said in the lens's own millimeters: 16 mm (24 mm equivalent) → about 45 mm.
    expect(distanceFix(away(0.5), { Lens: 'XF16-80mmF4 R OIS WR', 'Focal length': '16 mm', 'Focal length (35 mm equivalent)': '24 mm' })!.text)
      .toMatch(/zoom in to about 50 mm/);
  });

  it('tells a phone to zoom in, and a fixed lens to crop in afterwards', () => {
    expect(distanceFix(away(0.4), { Camera: 'Apple iPhone 15 Pro', 'Focal length (35 mm equivalent)': '24 mm' })!.text).toMatch(/Step back to about 1\.5 m and zoom in \(2× or more\) to keep the framing\.$/);
    expect(distanceFix(away(0.6), { Lens: 'FE 35mm F1.8', 'Focal length': '35 mm', 'Focal length (35 mm equivalent)': '35 mm' })).toEqual({
      title: 'Step back.',
      text: 'Their face was about 60 cm from the camera, close enough to make the nose look bigger. Step back to about 1.5 m, and crop in afterwards if you want it tighter.',
    });
  });
});
