import { describe, expect, it } from 'vitest';
import { readGuidance } from './guidance';
import {
  cropLabel, cropSentence, DISTANCE_KEY, FACE_SOFT, focusVerdict, FOCUS_KEY, FRAMING_KEY, LEVEL_KEY, levelVerdict, measuredFix, measuredSettings, measureShot,
  passedChecks, placeName, withMeasuredLevel, type Measured,
} from './measure';
import type { Tilt } from './tilt';

const shot = (over: Partial<Measured> = {}): Measured => ({
  width: 6000, height: 4000, personFound: true, head: { x: 2800, y: 900, w: 300, h: 300 },
  sharpness: { sharpest: { score: 0.25, x: 0.8, y: 0.8 }, subject: 0.3 }, tilt: null, crop: [], distance: null, ...over,
});
const tilt = (degrees: number, sd = 0.2): Tilt => ({ degrees, sd, lines: [] });
const soft = { sharpest: { score: 0.25, x: 0.8, y: 0.8 }, subject: 0.65 }; // focus landed on the lower right
const blurry = { sharpest: { score: 0.63, x: 0.6, y: 0.1 }, subject: null };
const knees = { joint: 'knees' as const, edge: 'bottom' as const, at: { x: 0.5, y: 1 }, span: [0.42, 0.58] as [number, number] };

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
  expect(cropSentence({ joint: 'half', edge: 'right', at: { x: 1, y: 0.4 }, span: [0.1, 0.9] })).toBe('The right edge cuts through their body.');
  expect(cropLabel(knees)).toBe('Cuts at the knees');
  expect(cropLabel({ ...knees, joint: 'feet' })).toBe('Cuts off their feet');
});

describe('the crop fix', () => {
  const fix = (over: Partial<typeof knees> | { joint: string; edge: string }, settings = {}) =>
    measuredFix(shot({ crop: [{ ...knees, ...over } as typeof knees] }), settings);

  it('is one move that shows more of the person, and says where the edge should stop', () => {
    expect(fix({ joint: 'neck' })).toMatchObject({ title: 'Step back.', text: 'The bottom edge cuts them at the neck. Stop when it reaches mid-chest.' });
    expect(fix({ joint: 'waist' })).toMatchObject({ title: 'Step back.', text: 'The bottom edge cuts them at the waist. Stop when it reaches mid-thigh.' });
    expect(fix({ joint: 'knees' })?.text).toBe('The bottom edge cuts them at the knees. Stop when their feet are in, with a little floor under them.');
    expect(fix({ joint: 'feet' })).toMatchObject({ title: 'Step back a little.', text: 'The bottom edge cuts off their feet. Stop when there’s a little floor under them.' });
    expect(fix({ joint: 'elbow', edge: 'right' })).toMatchObject({ title: 'Step back a little.', text: 'The right edge cuts them at an elbow. Stop when there’s a little space beyond it.' });
    // An arm cut by the bottom edge hangs past the waist: the next good line is mid-thigh.
    expect(fix({ joint: 'hand', edge: 'bottom' })).toMatchObject({ title: 'Step back.', text: 'The bottom edge cuts off a hand. Stop when it reaches mid-thigh.' });
    expect(fix({ joint: 'half', edge: 'left' })).toMatchObject({ title: 'Turn the camera a little left.', text: 'The left edge cuts through their body. Stop when they’re all in.' });
  });

  it('zooms out instead of stepping back when the lens could have gone wider', () => {
    const zoom = (at: string) => ({ Camera: 'NIKON CORPORATION NIKON Z 6_2', Lens: 'NIKKOR Z 24-70mm f/4 S', 'Focal length': at });
    expect(fix({ joint: 'waist' }, zoom('50 mm'))?.title).toBe('Zoom out.');
    expect(fix({ joint: 'feet' }, zoom('50 mm'))?.title).toBe('Zoom out a little.');
    // Already at its widest, a prime lens, or a phone: step back.
    expect(fix({ joint: 'waist' }, zoom('24 mm'))?.title).toBe('Step back.');
    expect(fix({ joint: 'waist' }, { Lens: 'NIKKOR Z 50mm f/1.8 S', 'Focal length': '50 mm' })?.title).toBe('Step back.');
    expect(fix({ joint: 'waist' }, { Camera: 'Apple iPhone 13 mini', Lens: 'iPhone 13 mini back dual wide camera 5.1mm f/1.6', 'Focal length': '5.1 mm' })?.title).toBe('Step back.');
    // Turning, not zooming, brings in the other half.
    expect(fix({ joint: 'half', edge: 'right' }, zoom('50 mm'))?.title).toBe('Turn the camera a little right.');
  });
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
    const eyes: [{ x: number; y: number }, { x: number; y: number }] = [{ x: 2900, y: 1000 }, { x: 3100, y: 1000 }];
    expect(measuredSettings(shot({ distance: { meters: 0.47, eyes, from: 'pupils' } }))[DISTANCE_KEY])
      .toBe('the face was ≈ 45 cm from the camera (from the eye spacing and the focal length): close enough to make the nose look bigger');
    expect(measuredSettings(shot({ distance: { meters: 2.3, eyes, from: 'pose' } }))[DISTANCE_KEY]).toBe('the face was ≈ 2.3 m from the camera (from the eye spacing and the focal length)');
    // A rough estimate that looked close but couldn't be checked against the pupils isn't told at all.
    expect(measuredSettings(shot({ distance: { meters: 1.1, eyes, from: 'pose' } }))[DISTANCE_KEY]).toBeUndefined();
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
  it('puts a missed focus first, then a blurry shot, then the level, then the distance, then the framing', () => {
    expect(measuredFix(shot({ sharpness: soft, tilt: tilt(3), crop: [knees] }), {})).toEqual({
      kind: 'focus', title: 'Refocus on the face.', text: 'Focus landed on the lower right, not the face. Put the focus point on their eyes.',
    });
    expect(measuredFix(shot({ sharpness: blurry, tilt: tilt(3), crop: [knees] }), {})?.kind).toBe('sharper');
    expect(measuredFix(shot({ tilt: tilt(2.4), crop: [knees] }), {})).toEqual({
      kind: 'level', title: 'Level the camera.', text: 'Upright edges in your shot lean ≈ 2°. Turn the camera clockwise ≈ 2°.', turn: 'clockwise ≈ 2°',
    });
    expect(measuredFix(shot({ tilt: tilt(-3.3) }), {})?.turn).toBe('counterclockwise ≈ 3°');
    const close = { meters: 0.5, eyes: [{ x: 2900, y: 1000 }, { x: 3100, y: 1000 }] as [{ x: number; y: number }, { x: number; y: number }], from: 'pupils' as const };
    // Distance after the level and before the framing: stepping back changes where the edges fall.
    expect(measuredFix(shot({ tilt: tilt(2.4), distance: close, crop: [knees] }), {})?.kind).toBe('level');
    expect(measuredFix(shot({ distance: close, crop: [knees] }), {})).toEqual({
      kind: 'distance', title: 'Step back.', text: 'Their face was about 50 cm from the camera, close enough to make the nose look bigger. Step back to about 1.5 m, and crop in afterwards if you want it tighter.',
    });
    expect(measuredFix(shot({ distance: { ...close, meters: 1.2 }, crop: [knees] }), {})?.kind).toBe('crop');
    expect(measuredFix(shot({ crop: [knees] }), {})).toEqual({
      kind: 'crop', title: 'Step back.', text: 'The bottom edge cuts them at the knees. Stop when their feet are in, with a little floor under them.',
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
