import { expect, it } from 'vitest';
import { cropAround, pupilsFrom } from './face';

it('crops a square five eye spacings wide around the face, with the eyes above its middle', () => {
  expect(cropAround([{ x: 1000, y: 800 }, { x: 1200, y: 800 }])).toEqual({ left: 600, top: 420, side: 1000, out: 768 });
  // A small face still gets enough around it for the model to find it.
  expect(cropAround([{ x: 500, y: 500 }, { x: 520, y: 500 }])).toMatchObject({ side: 300, out: 300 });
});

it('maps the pupil landmarks back to photo pixels and reads how far the head is turned', () => {
  const landmarks = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  landmarks[468] = { x: 0.4, y: 0.38 };
  landmarks[473] = { x: 0.6, y: 0.38 };
  const crop = { left: 600, top: 420, side: 1000, out: 768 };
  // Turned 30° about the vertical axis: the rotation's first row is (cos 30°, 0, sin 30°).
  const matrix = [Math.cos(Math.PI / 6), 0, -0.5, 0, 0, 1, 0, 0, 0.5, 0, Math.cos(Math.PI / 6), 0, 0, 0, -60, 1];
  const pupils = pupilsFrom(landmarks, crop, matrix)!;
  expect(pupils.eyes).toEqual([{ x: 1000, y: 800 }, { x: 1200, y: 800 }]);
  expect(pupils.yaw).toBeCloseTo(30);
  expect(pupilsFrom(landmarks, crop, null)!.yaw).toBe(0);
  // The mesh without irises has no pupils to measure.
  expect(pupilsFrom(landmarks.slice(0, 468), crop, matrix)).toBeNull();
});
