import { describe, expect, it } from 'vitest';
import { readGuidance } from './guidance';
import {
  cropLabel, cropSentence, FACE_SOFT, focusVerdict, FOCUS_KEY, FRAMING_KEY, LEVEL_KEY, levelVerdict, measuredFix, measuredSettings, measureShot,
  passedChecks, placeName, withMeasuredLevel, type Measured,
} from './measure';
import type { Tilt } from './tilt';

const shot = (over: Partial<Measured> = {}): Measured => ({
  width: 6000, height: 4000, personFound: true, head: { x: 2800, y: 900, w: 300, h: 300 },
  sharpness: { sharpest: { score: 0.25, x: 0.8, y: 0.8 }, subject: 0.3 }, tilt: null, crop: [], ...over,
});
const tilt = (degrees: number, sd = 0.2): Tilt => ({ degrees, sd, lines: [] });
const soft = { sharpest: { score: 0.25, x: 0.8, y: 0.8 }, subject: 0.65 }; // focus landed on the lower right
const blurry = { sharpest: { score: 0.63, x: 0.6, y: 0.1 }, subject: null };
const knees = { joint: 'knees' as const, edge: 'bottom' as const, at: { x: 0.5, y: 1 } };

describe('focusVerdict', () => {
  it('tells a face that missed focus from one that is only a touch soft', () => {
    expect(focusVerdict(soft)).toBe('face_soft');
    expect(focusVerdict({ sharpest: { score: 0.25, x: 0, y: 0 }, subject: FACE_SOFT - 0.02 })).toBe('ok');
    // Soft enough, but so is everything else: not a focus miss.
    expect(focusVerdict({ sharpest: { score: 0.45, x: 0, y: 0 }, subject: 0.56 })).toBe('ok');
  });

  it('flags a shot where nothing is sharp, and has no verdict without a patch to judge', () => {
    expect(focusVerdict(blurry)).toBe('all_soft');
    expect(focusVerdict({ sharpest: { score: 0.3, x: 0, y: 0 }, subject: null })).toBe('ok');
    expect(focusVerdict({ sharpest: null, subject: null })).toBeNull();
  });
});

it('names places in the photo as the photographer sees them', () => {
  expect(placeName({ x: 0.8, y: 0.8 })).toBe('the lower right');
  expect(placeName({ x: 0.1, y: 0.2 })).toBe('the upper left');
  expect(placeName({ x: 0.5, y: 0.1 })).toBe('the top');
  expect(placeName({ x: 0.1, y: 0.5 })).toBe('the left');
  expect(placeName({ x: 0.5, y: 0.5 })).toBe('the center');
});

it('describes crops in plain words', () => {
  expect(cropSentence(knees)).toBe('The bottom edge cuts them at the knees.');
  expect(cropSentence({ ...knees, joint: 'feet' })).toBe('The bottom edge cuts off their feet.');
  expect(cropSentence({ joint: 'half', edge: 'right', at: { x: 1, y: 0.4 } })).toBe('The right edge cuts through their body.');
  expect(cropLabel(knees)).toBe('Cuts them at the knees');
});

describe('levelVerdict', () => {
  it('calls a lean of 1.5° or more tilted, and has no verdict when the measurement is unsure', () => {
    expect(levelVerdict(tilt(2.4))).toBe('tilted');
    expect(levelVerdict(tilt(-1.5))).toBe('tilted');
    expect(levelVerdict(tilt(1.2))).toBe('ok');
    expect(levelVerdict(tilt(3, 1.1))).toBeNull();
    expect(levelVerdict(null)).toBeNull();
  });
});

describe('withMeasuredLevel', () => {
  const coach = (level: 'ok' | 'tilted' | null) => readGuidance({
    direction: 'hold', reason: 'It works.',
    checks: { works: true, focus: 'ok', exposure: 'ok', level, ...(level === 'tilted' ? { horizon: { low_side: 'left', angle_deg: 4 } } : {}), themes: [] },
  });

  it('replaces the coach’s level check with the measurement, both ways', () => {
    expect(withMeasuredLevel(coach('ok'), shot({ tilt: tilt(2.4) })).checks).toMatchObject({ level: 'tilted', horizon: { lowSide: 'right', angle: 2.4 } });
    expect(withMeasuredLevel(coach('tilted'), shot({ tilt: tilt(-2) })).checks?.horizon).toEqual({ lowSide: 'left', angle: 2 });
    expect(withMeasuredLevel(coach('tilted'), shot({ tilt: tilt(0.4) })).checks).toMatchObject({ level: 'ok', horizon: null });
  });

  it('keeps the coach’s check when nothing could be measured', () => {
    const g = coach('tilted');
    expect(withMeasuredLevel(g, shot({ tilt: tilt(0.4, 2) }))).toBe(g);
    expect(withMeasuredLevel(g, shot())).toBe(g);
    expect(withMeasuredLevel(g, null)).toBe(g);
  });
});

describe('measuredSettings', () => {
  it('tells the coach what was measured', () => {
    expect(measuredSettings(shot())).toEqual({ [FOCUS_KEY]: 'the face is sharp', [FRAMING_KEY]: 'no frame edge cuts the person at a joint' });
    expect(measuredSettings(shot({ sharpness: soft, tilt: tilt(-2.4), crop: [knees] }))).toEqual({
      [FOCUS_KEY]: 'the face is clearly softer than the lower right, so focus missed the person',
      [LEVEL_KEY]: 'tilted: upright edges lean ≈ 2°, the horizon sits low on the left',
      [FRAMING_KEY]: 'The bottom edge cuts them at the knees',
    });
    expect(measuredSettings(shot({ tilt: tilt(0.6) }))[LEVEL_KEY]).toBe('level: upright edges are straight');
    expect(measuredSettings(shot({ personFound: false, head: null, sharpness: blurry }))).toEqual({
      [FOCUS_KEY]: 'nothing in the frame is fully sharp (missed focus or camera shake)',
    });
  });
});

describe('passedChecks', () => {
  it('lists only what was measured as fine', () => {
    expect(passedChecks(shot({ tilt: tilt(0.4) }))).toEqual({ face: true, sharp: false, level: true, framing: true });
    // No upright edges: not called level. No person: no face, no framing; a sharp shot is still sharp.
    expect(passedChecks(shot({ personFound: false, head: null, sharpness: { sharpest: { score: 0.3, x: 0.5, y: 0.5 }, subject: null } })))
      .toEqual({ face: false, sharp: true, level: false, framing: false });
    expect(passedChecks(shot({ sharpness: soft, tilt: tilt(2.4), crop: [knees] }))).toEqual({ face: false, sharp: false, level: false, framing: false });
    expect(passedChecks(null)).toEqual({ face: false, sharp: false, level: false, framing: false });
  });
});

describe('measuredFix', () => {
  it('puts a missed focus first, then a blurry shot, then the level, then the framing', () => {
    expect(measuredFix(shot({ sharpness: soft, tilt: tilt(3), crop: [knees] }), {})).toEqual({
      kind: 'focus', title: 'Refocus on the face.', text: 'Focus landed on the lower right, not the face. Put the focus point on their eyes.',
    });
    expect(measuredFix(shot({ sharpness: blurry, tilt: tilt(3), crop: [knees] }), {})?.kind).toBe('sharper');
    expect(measuredFix(shot({ tilt: tilt(2.4), crop: [knees] }), {})).toEqual({
      kind: 'level', title: 'Level the camera.', text: 'Upright edges in your shot lean ≈ 2°. Turn the camera clockwise ≈ 2°.', turn: 'clockwise ≈ 2°',
    });
    expect(measuredFix(shot({ tilt: tilt(-3.3) }), {})?.turn).toBe('counterclockwise ≈ 3°');
    expect(measuredFix(shot({ crop: [knees] }), {})).toEqual({
      kind: 'crop', title: 'Don’t crop at the knees.', text: 'The bottom edge cuts them at the knees. Step back to show their feet, or come closer and crop mid-thigh.',
    });
  });

  it('blames a slow shutter when the camera settings say it was one', () => {
    const settings = { 'Shutter speed': '1/30 s', 'Handheld shake risk': '1/30 s is slower than 1/85 s (1/focal-length rule)' };
    expect(measuredFix(shot({ sharpness: blurry }), settings)?.text).toBe('Nothing is fully sharp, and 1/30 s is slow for this lens. Use a faster shutter or brace the camera.');
    expect(measuredFix(shot({ sharpness: blurry }), {})?.text).toBe('Nothing is fully sharp. Hold still and let the camera confirm focus before you shoot.');
  });

  it('has nothing to say when the shot measures fine or wasn’t measured', () => {
    expect(measuredFix(shot(), {})).toBeNull();
    expect(measuredFix(null, {})).toBeNull();
  });
});

it('measures nothing, instead of failing, where the browser can’t decode the photo', async () => {
  expect(await measureShot(new Blob(['not an image'], { type: 'image/jpeg' }))).toEqual({ measured: null, settings: {} });
});
