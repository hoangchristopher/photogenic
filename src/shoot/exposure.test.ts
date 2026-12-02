// Ported from PhotoGENicImport web/v2/exposure.test.js.
import { expect, it } from 'vitest';
import { exposureSettings, exposureStats, exposureSummary } from './exposure';

const pixels = (colors: [number, number, number][]) => new Uint8ClampedArray(colors.flatMap(([r, g, b]) => [r, g, b, 255]));

it('measures blown highlights, black shadows, and average brightness', () => {
  const stats = exposureStats(pixels([[255, 255, 255], [0, 0, 0], [128, 128, 128], [128, 128, 128]]));
  expect(stats?.highlights).toBe(0.25);
  expect(stats?.shadows).toBe(0.25);
  expect(stats?.brightness).toBeCloseTo(0.5, 2);
  // A saturated red is bright in one channel but not blown to white.
  expect(exposureStats(pixels([[255, 0, 0]]))?.highlights).toBe(0);
  expect(exposureStats(new Uint8ClampedArray())).toBeNull();
});

it('formats the measurements the coach and Last Shot read', () => {
  const settings = exposureSettings({ highlights: 0.0213, shadows: 0.0004, brightness: 0.463 });
  expect(settings).toEqual({
    'Measured share of blown highlights': '2.1%', 'Measured share of black shadows': 'under 0.1%', 'Measured average brightness': '46%',
  });
  expect(exposureSummary(settings)).toBe('Highlights 2.1% blown · shadows under 0.1% black');
  expect(exposureSettings({ highlights: 0.25, shadows: 0, brightness: 0.7 })['Measured share of blown highlights']).toBe('25%');
  expect(exposureSettings(null)).toEqual({});
  expect(exposureSummary({})).toBe('');
});

