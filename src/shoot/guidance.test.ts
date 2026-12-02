// Cases ported from PhotoGENicImport web/v2/coach.test.js and backend/test_server.py.
import { describe, expect, it } from 'vitest';
import { ValidationError } from '../lib/json';
import { formatDistance, instructionText, instructionTitle, isLeveling, levelTurn, lookVerdict, moveAmount, readGuidance, sceneFacts, subjectTip, TITLES } from './guidance';

const reply = (extra: Record<string, unknown> = {}) => ({ direction: 'lower', reason: 'More sky behind the car.', ...extra });

describe('readGuidance', () => {
  it('reads scene estimates and keeps only valid ones', () => {
    const g = readGuidance(reply({
      move: { distance_m: 0.3 },
      scene: { subject_distance_m: 3.3, camera_height: 'chest', camera_pitch_deg: -5,
        light: [{ source: 'sun', from: 'back_left', role: 'key' }, { source: 'laser', from: 'left' }, { source: 'window', from: 'right', role: 'fill' }] },
    }));
    expect(g.distance).toBe(0.3);
    expect(g.angle).toBeNull();
    expect(g.scene.lights).toEqual([{ source: 'sun', from: 'back_left', role: 'key' }, { source: 'window', from: 'right', role: 'fill' }]);
    expect(sceneFacts(g).map((f) => f.text)).toEqual([
      'Sun behind the subject, on your left', 'Window light from your right (fill)', 'Subject ≈ 3.5 m away', 'Camera at chest height, tilted ≈ 5° down',
    ]);
  });

  it('accepts a two-field reply with no estimates', () => {
    const g = readGuidance(reply());
    expect(g.reason).toBe('More sky behind the car.');
    expect(moveAmount(g)).toBeNull();
    expect(sceneFacts(g)).toEqual([]);
    expect(subjectTip(g)).toBeNull();
  });

  it('never gives hold a distance, and gives tilts an angle', () => {
    expect(readGuidance({ direction: 'hold', reason: 'Keep it.', move: { distance_m: 1 } }).distance).toBeNull();
    expect(moveAmount(readGuidance({ direction: 'tilt_up', reason: 'Show the trees.', move: { angle_deg: 10 } }))).toBe('≈ 10°');
    expect(readGuidance({ direction: 'left', reason: 'x', move: { angle_deg: 10 } }).angle).toBeNull();
  });

  it('drops out-of-range estimates but keeps the instruction', () => {
    const g = readGuidance(reply({ move: { distance_m: 50 }, scene: { subject_distance_m: -1, camera_height: 'roof', camera_pitch_deg: 120, light: 'sun' } }));
    expect(g.direction).toBe('lower');
    expect(g.distance).toBeNull();
    expect(g.scene).toEqual({ subjectDistance: null, cameraHeight: null, cameraPitch: null, lights: [] });
  });

  it('keeps at most two lights', () => {
    const light = { source: 'lamp', from: 'left' };
    expect(readGuidance(reply({ scene: { light: [light, light, light] } })).scene.lights).toHaveLength(2);
  });

  it('rejects unknown directions and missing or long reasons', () => {
    for (const bad of [{ direction: 'spin', reason: 'Try.' }, { direction: 'left', reason: 'x'.repeat(141) }, { direction: 'left', reason: ' ' }, { reason: 'Try.' }, { direction: [], reason: 'Try.' }, 'left', null]) {
      expect(() => readGuidance(bad)).toThrow(ValidationError);
    }
  });

  it('counts characters, not UTF-16 units, for the reason limit', () => {
    expect(readGuidance({ direction: 'hold', reason: '📷'.repeat(140) }).reason).toHaveLength(280);
  });
});

describe('subject tips', () => {
  it('prefers the coach’s words, with a plain description as backup', () => {
    const both = readGuidance(reply({ subject: { face: 'chin_down', step: 'closer', say: 'Lower your chin and step toward me.' } }));
    expect(subjectTip(both)).toEqual({ say: 'Lower your chin and step toward me.', described: 'Ask them to lower their chin a little and step toward you.' });
    const describedOnly = readGuidance(reply({ subject: { face: 'turn_left', step: 'upstairs', say: 'x'.repeat(101) } }));
    expect(subjectTip(describedOnly)).toEqual({ say: null, described: 'Ask them to turn their head to your left.' });
  });
});

describe('formatting', () => {
  it('reads distances as approximate', () => {
    expect(formatDistance(0.32)).toBe('≈ 30 cm');
    expect(formatDistance(1.26)).toBe('≈ 1.5 m');
    expect(formatDistance(14.2)).toBe('≈ 14 m');
  });

  it('has a title for every direction', () => {
    expect(TITLES.left).toBe('Move a little left.');
    expect(TITLES.hold).toBe('Keep this angle.');
  });
});

describe('look checks', () => {
  const themes = [{ id: 'a', name: 'Warm light' }, { id: 'b', name: 'Leading lines' }, { id: 'c', name: 'Color pop' }];
  const withChecks = (checks: unknown, direction = 'left') => readGuidance({ direction, reason: 'Try this.', checks });

  it('reads focus, exposure and per-theme showing, dropping anything invalid', () => {
    const g = withChecks({ focus: 'ok', exposure: 'dark', themes: [{ id: 'a', showing: true }, { id: 'b', showing: null }, { id: 'c', showing: 'yes' }, { showing: true }, { id: 'a', showing: false }] });
    expect(g.checks).toEqual({ works: null, focus: 'ok', exposure: 'dark', level: null, horizon: null, themes: [{ id: 'a', showing: true }, { id: 'b', showing: null }] });
    expect(withChecks({ focus: 'blurry', exposure: 'ok', themes: [] }).checks?.focus).toBeNull();
    expect(withChecks('nope').checks).toBeNull();
    expect(readGuidance({ direction: 'left', reason: 'x' }).checks).toBeNull();
  });

  it('has the look when basics fit the style and about two thirds of the themes show', () => {
    const v = lookVerdict(withChecks({ focus: 'ok', exposure: 'ok', themes: [{ id: 'a', showing: true }, { id: 'b', showing: true }, { id: 'c', showing: false }] }), themes);
    expect(v).toEqual({ hasLook: true, note: null, items: [{ id: 'a', name: 'Warm light', showing: true }, { id: 'b', name: 'Leading lines', showing: true }, { id: 'c', name: 'Color pop', showing: false }] });
  });

  it('suggests pushing further when fewer themes show', () => {
    const v = lookVerdict(withChecks({ focus: 'ok', exposure: 'ok', themes: [{ id: 'a', showing: true }, { id: 'b', showing: false }, { id: 'c', showing: false }] }), themes);
    expect(v?.hasLook).toBe(false);
  });

  it('asks rather than judges when basics look off, and does not call it the look', () => {
    const v = lookVerdict(withChecks({ focus: 'soft', exposure: 'bright', themes: [{ id: 'a', showing: true }] }), themes);
    expect(v).toMatchObject({ hasLook: false, note: 'Softer than usual. On purpose?' });
    expect(lookVerdict(withChecks({ focus: 'ok', exposure: 'dark', themes: [] }), themes)?.note).toBe('Darker than usual. On purpose?');
  });

  it('leaves out themes the shot cannot show and themes that are switched off', () => {
    const v = lookVerdict(withChecks({ focus: 'ok', exposure: 'ok', themes: [{ id: 'a', showing: true }, { id: 'c', showing: null }, { id: 'z', showing: false }] }), themes);
    expect(v).toMatchObject({ hasLook: true, items: [{ id: 'a', name: 'Warm light', showing: true }] });
  });

  it('counts a hold with good basics as having the look when no theme can be judged', () => {
    expect(lookVerdict(withChecks({ focus: 'ok', exposure: 'ok', themes: [{ id: 'a', showing: null }] }, 'hold'), themes)?.hasLook).toBe(true);
  });

  it('does not let a hold stand in for themes that are clearly missing', () => {
    expect(lookVerdict(withChecks({ focus: 'ok', exposure: 'ok', themes: [{ id: 'a', showing: false }] }, 'hold'), themes)?.hasLook).toBe(false);
    expect(lookVerdict(withChecks({ focus: 'ok', exposure: 'ok', themes: [] }, 'left'), themes)?.hasLook).toBe(false);
  });

  it('a shot the coach says works has the look even when one theme call is strict, and its move stays optional', () => {
    // The road photo from the first live test: two themes, one called "not showing", a 50 cm move anyway.
    const g = withChecks({ works: true, focus: 'ok', exposure: 'ok', themes: [{ id: 'a', showing: false }, { id: 'b', showing: true }] }, 'left');
    expect(g.checks?.works).toBe(true);
    expect(lookVerdict(g, themes.slice(0, 2))?.hasLook).toBe(true);
    const notYet = withChecks({ works: false, focus: 'ok', exposure: 'ok', themes: [{ id: 'a', showing: false }, { id: 'b', showing: true }] }, 'left');
    expect(lookVerdict(notYet, themes.slice(0, 2))?.hasLook).toBe(false);
    // Working basics still come first: a soft shot never has the look.
    expect(lookVerdict(withChecks({ works: true, focus: 'soft', exposure: 'ok', themes: [] }), themes)?.hasLook).toBe(false);
    expect(withChecks({ works: 'yes', focus: 'ok', exposure: 'ok', themes: [] }).checks?.works).toBeNull();
  });

  it('does not let "works" stand in for themes when none of them show (#85)', () => {
    // The close-up portrait under a landscape style: no theme showing, a coach that calls it working anyway.
    expect(lookVerdict(withChecks({ works: true, focus: 'ok', exposure: 'ok', themes: [{ id: 'a', showing: false }, { id: 'b', showing: false }] }, 'hold'), themes.slice(0, 2))?.hasLook).toBe(false);
    // With no theme that one photo can judge, a coach that says it works is enough.
    expect(lookVerdict(withChecks({ works: true, focus: 'ok', exposure: 'ok', themes: [{ id: 'a', showing: null }] }, 'left'), themes)?.hasLook).toBe(true);
  });

  it('gives no verdict without usable checks', () => {
    expect(lookVerdict(readGuidance({ direction: 'left', reason: 'x' }), themes)).toBeNull();
    expect(lookVerdict(withChecks({ focus: 'ok', themes: [] }), themes)).toBeNull();
  });});

describe('level check', () => {
  const themes = [{ id: 'a', name: 'Warm light' }];
  const basics = { focus: 'ok', exposure: 'ok', themes: [{ id: 'a', showing: true }] };
  const shot = (checks: Record<string, unknown>, direction = 'hold') => readGuidance({ direction, reason: 'The sea leans to the right.', checks: { ...basics, ...checks } });

  it('reads the tilt, keeping the horizon only when it is tilted and valid', () => {
    expect(shot({ level: 'tilted', horizon: { low_side: 'right', angle_deg: 2 } }).checks).toMatchObject({ level: 'tilted', horizon: { lowSide: 'right', angle: 2 } });
    expect(shot({ level: 'ok', horizon: { low_side: 'right', angle_deg: 2 } }).checks?.horizon).toBeNull();
    expect(shot({ level: 'tilted', horizon: { low_side: 'up', angle_deg: 2 } }).checks?.horizon).toBeNull();
    expect(shot({ level: 'tilted', horizon: { low_side: 'left', angle_deg: 80 } }).checks?.horizon).toBeNull();
    expect(shot({ level: 'crooked' }).checks?.level).toBeNull();
  });

  it('turns a tilted hold into Level the camera, with which way to turn from behind the camera', () => {
    const g = shot({ level: 'tilted', horizon: { low_side: 'right', angle_deg: 2 } });
    expect(isLeveling(g)).toBe(true);
    expect(instructionTitle(g)).toBe('Level the camera.');
    // Horizon low on the right: the camera leans counterclockwise, so turn it clockwise.
    expect(levelTurn(g)).toEqual({ clockwise: true, amount: '≈ 2°', short: 'Turn clockwise ≈ 2°', text: 'Turn the camera clockwise ≈ 2°.' });
    expect(levelTurn(shot({ level: 'tilted', horizon: { low_side: 'left', angle_deg: 3.4 } }))?.short).toBe('Turn counterclockwise ≈ 3°');
    expect(levelTurn(shot({ level: 'tilted' }))).toBeNull();
    expect(instructionTitle(shot({ level: 'tilted' }))).toBe('Level the camera.');
  });

  it('levels first even when the coach named a move, describing the turn instead of the move', () => {
    const g = shot({ level: 'tilted', horizon: { low_side: 'right', angle_deg: 2 } }, 'left');
    expect(isLeveling(g)).toBe(true);
    expect(instructionTitle(g)).toBe('Level the camera.');
    expect(instructionText(g)).toBe('Turn the camera clockwise ≈ 2°.');
    expect(instructionText(shot({ level: 'tilted' }, 'left'))).toBe('The frame leans. Line up the horizon with your camera’s level.');
    // With hold, the coach's own reason already explains the tilt.
    expect(instructionText(shot({ level: 'tilted', horizon: { low_side: 'right', angle_deg: 2 } }))).toBe('The sea leans to the right.');
    expect(lookVerdict(g, themes)?.note).toBeNull();
  });

  it('a tilted frame does not have the look; a level one, or one with no clear line, can', () => {
    expect(lookVerdict(shot({ level: 'tilted', horizon: { low_side: 'right', angle_deg: 2 } }), themes)).toMatchObject({ hasLook: false, note: null });
    expect(lookVerdict(shot({ level: 'ok' }), themes)?.hasLook).toBe(true);
    expect(lookVerdict(shot({ level: null }), themes)?.hasLook).toBe(true);
    expect(instructionTitle(shot({ level: 'ok' }))).toBe('Keep this angle.');
  });
});
