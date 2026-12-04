// Ported from PhotoGENicImport: backend/server.py (normalize_guidance) and web/v2/coach.js.
// Direction and reason are strict (a bad one triggers chatJSON's stricter retry). Estimates are
// lenient: an invalid one is dropped so a paid answer is never thrown away for it.
import { ValidationError } from '../lib/json';

export const TITLES = {
  left: 'Move a little left.', right: 'Move a little right.',
  lower: 'Lower the camera.', raise: 'Raise the camera.',
  closer: 'Move a little closer.', back: 'Take a step back.',
  tilt_up: 'Tilt slightly up.', tilt_down: 'Tilt slightly down.', hold: 'Keep this angle.',
} as const;
export type Direction = keyof typeof TITLES;

const SOURCES = { sun: 'Sun', sky: 'Sky light', window: 'Window light', lamp: 'Lamp', street_light: 'Street light', screen: 'Screen glow', flash: 'Flash', mixed: 'Mixed light' } as const;
const SHORT_SOURCES: Record<LightSource, string> = { sun: 'Sun', sky: 'Sky', window: 'Window', lamp: 'Lamp', street_light: 'Street light', screen: 'Screen', flash: 'Flash', mixed: 'Light' };
export type LightSource = keyof typeof SOURCES;

export const LIGHT_DIRECTIONS = {
  front: 'behind you', front_left: 'behind you, on your left', left: 'from your left',
  back_left: 'behind the subject, on your left', back: 'behind the subject',
  back_right: 'behind the subject, on your right', right: 'from your right',
  front_right: 'behind you, on your right', above: 'overhead',
} as const;
export type LightFrom = keyof typeof LIGHT_DIRECTIONS;

const HEIGHTS = { ground: 'at ground level', low: 'held low', waist: 'at waist height', chest: 'at chest height', eye: 'at eye level', high: 'above eye level' } as const;
export type CameraHeight = keyof typeof HEIGHTS;

// Subject tips, left/right as seen from the camera.
const FACE = {
  turn_left: 'turn their head to your left', turn_right: 'turn their head to your right',
  tilt_left: 'tilt their head to your left', tilt_right: 'tilt their head to your right',
  chin_up: 'lift their chin a little', chin_down: 'lower their chin a little',
} as const;
export type Face = keyof typeof FACE;

export const STEP_PHRASES = { left: 'step to your left', right: 'step to your right', closer: 'step toward you', back: 'step back' } as const;
export type Step = keyof typeof STEP_PHRASES;

export interface Light {
  source: LightSource;
  from: LightFrom;
  role: 'key' | 'fill';
}

export interface Guidance {
  direction: Direction;
  reason: string;
  distance: number | null;
  angle: number | null;
  scene: { subjectDistance: number | null; cameraHeight: CameraHeight | null; cameraPitch: number | null; lights: Light[] };
  subject: { face: Face | null; step: Step | null; say: string | null };
  checks: LookChecks | null;
}

// How the shot compares with the style the user chose. Not a grade: focus and exposure are judged
// against the style (a dark frame suits a low-key look), and `showing: null` means the shot can't show
// that theme (e.g. an effect added in editing). `level` is null when the photo has no clear horizon or
// vertical line; `horizon` says which side sits low and by how much, only when it is tilted. `works` is
// the coach's overall call: the shot already works in this style, even if something could be polished.
export interface LookChecks {
  works: boolean | null;
  focus: 'ok' | 'soft' | null;
  exposure: 'ok' | 'dark' | 'bright' | null;
  level: 'ok' | 'tilted' | null;
  horizon: { lowSide: 'left' | 'right'; angle: number } | null;
  themes: { id: string; showing: boolean | null }[];
}

const MOVES = new Set<Direction>(['left', 'right', 'lower', 'raise', 'closer', 'back']);
const TILTS = new Set<Direction>(['tilt_up', 'tilt_down']);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const has = <T extends object>(table: T, v: unknown): v is keyof T => typeof v === 'string' && Object.hasOwn(table, v);
const num = (v: unknown, low: number, high: number) => (typeof v === 'number' && Number.isFinite(v) && v >= low && v <= high ? v : null);
const chars = (s: string) => [...s].length;

export function readGuidance(raw: unknown): Guidance {
  if (!isObj(raw)) throw new ValidationError('The coach did not return an object.');
  const direction = raw.direction;
  if (!has(TITLES, direction)) throw new ValidationError('The coach returned an unknown direction.');
  const reason = typeof raw.reason === 'string' ? raw.reason.trim() : '';
  if (!reason || chars(reason) > 140) throw new ValidationError('The coach’s reason was missing or too long.');

  const move = isObj(raw.move) ? raw.move : {};
  const scene = isObj(raw.scene) ? raw.scene : {};
  const subject = isObj(raw.subject) ? raw.subject : {};
  const say = typeof subject.say === 'string' ? subject.say.trim() : '';
  const lights: Light[] = [];
  for (const l of Array.isArray(scene.light) ? scene.light : []) {
    if (isObj(l) && has(SOURCES, l.source) && has(LIGHT_DIRECTIONS, l.from)) {
      lights.push({ source: l.source, from: l.from, role: l.role === 'fill' ? 'fill' : 'key' });
    }
    if (lights.length === 2) break;
  }

  return {
    direction,
    reason,
    distance: MOVES.has(direction) ? num(move.distance_m, 0.1, 10) : null,
    angle: TILTS.has(direction) ? num(move.angle_deg, 1, 60) : null,
    scene: {
      subjectDistance: num(scene.subject_distance_m, 0.2, 200),
      cameraHeight: has(HEIGHTS, scene.camera_height) ? scene.camera_height : null,
      cameraPitch: num(scene.camera_pitch_deg, -90, 90),
      lights,
    },
    subject: {
      face: has(FACE, subject.face) ? subject.face : null,
      step: has(STEP_PHRASES, subject.step) ? subject.step : null,
      say: say && chars(say) <= 100 ? say : null,
    },
    checks: readChecks(raw.checks),
  };
}

const FOCUS = { ok: true, soft: true } as const;
const EXPOSURE = { ok: true, dark: true, bright: true } as const;
const LEVEL = { ok: true, tilted: true } as const;
const LOW_SIDES = { left: true, right: true } as const;

function readChecks(raw: unknown): LookChecks | null {
  if (!isObj(raw)) return null;
  const themes: LookChecks['themes'] = [];
  for (const t of Array.isArray(raw.themes) ? raw.themes : []) {
    if (!isObj(t) || typeof t.id !== 'string' || !t.id || t.id.length > 80) continue;
    if (t.showing !== true && t.showing !== false && t.showing !== null) continue;
    if (themes.some((x) => x.id === t.id)) continue;
    themes.push({ id: t.id, showing: t.showing });
    if (themes.length === 12) break;
  }
  const level = has(LEVEL, raw.level) ? raw.level : null;
  const horizon = isObj(raw.horizon) ? raw.horizon : {};
  const angle = num(horizon.angle_deg, 0.5, 45);
  return {
    works: typeof raw.works === 'boolean' ? raw.works : null,
    focus: has(FOCUS, raw.focus) ? raw.focus : null,
    exposure: has(EXPOSURE, raw.exposure) ? raw.exposure : null,
    level,
    horizon: level === 'tilted' && has(LOW_SIDES, horizon.low_side) && angle !== null ? { lowSide: horizon.low_side, angle } : null,
    themes,
  };
}

/**
 * Leveling comes first whenever the coach found the frame tilted, decided in code: the fix is a turn of the
 * camera, not a move, and the model sometimes names a move anyway (one change per shot, so the move waits).
 */
export const isLeveling = (g: Guidance) => g.checks?.level === 'tilted';

export const instructionTitle = (g: Guidance) => (isLeveling(g) ? 'Level the camera.' : TITLES[g.direction]);

// The coach's reason explains its own direction. When leveling overrides a move, that reason is about the
// move, so the turn is described instead.
export function instructionText(g: Guidance): string {
  if (!isLeveling(g) || g.direction === 'hold') return g.reason;
  return levelTurn(g)?.text ?? 'The frame leans. Line up the horizon with your camera’s level.';
}

// Which way to turn, seen from behind the camera: a horizon low on the right means the camera leans
// counterclockwise, so turn it clockwise. Null when the coach couldn't say how far it tilts.
export function levelTurn(g: Guidance): { clockwise: boolean; amount: string; short: string; text: string } | null {
  const horizon = g.checks?.horizon;
  if (!horizon) return null;
  const clockwise = horizon.lowSide === 'right';
  const amount = formatAngle(horizon.angle);
  const way = clockwise ? 'clockwise' : 'counterclockwise';
  return { clockwise, amount, short: `Turn ${way} ${amount}`, text: `Turn the camera ${way} ${amount}.` };
}

const NOTES = { soft: 'Softer than usual. On purpose?', dark: 'Darker than usual. On purpose?', bright: 'Brighter than usual. On purpose?' } as const;

export interface LookVerdict {
  hasLook: boolean;
  note: string | null;
  items: { id: string; name: string; showing: boolean }[];
}

/**
 * Decided in code, not by the model: the shot "has your look" when focus and exposure suit the style, the
 * frame isn't tilted, and about two thirds of the active themes show, or the coach says the shot works
 * and at least one of them shows. When no theme could be judged, the coach saying it works or choosing
 * hold is enough. Themes the shot can't show and themes the user switched off don't count. Null when the
 * coach gave no usable checks. A coach that says the shot works but still names a move only makes that
 * move optional, so one strict theme call can't turn a good shot into a retake.
 */
export function lookVerdict(g: Guidance, activeThemes: { id: string; name: string }[]): LookVerdict | null {
  const c = g.checks;
  if (!c || !c.focus || !c.exposure) return null;
  const items: LookVerdict['items'] = [];
  for (const t of activeThemes) {
    const entry = c.themes.find((x) => x.id === t.id);
    if (entry && entry.showing !== null) items.push({ id: t.id, name: t.name, showing: entry.showing });
  }
  const basicsOk = c.focus === 'ok' && c.exposure === 'ok' && c.level !== 'tilted';
  const showing = items.filter((i) => i.showing).length;
  const enoughThemes = items.length > 0 && showing >= Math.ceil((items.length * 2) / 3);
  const note = c.focus === 'soft' ? NOTES.soft : c.exposure !== 'ok' ? NOTES[c.exposure] : null;
  // A coach that says the shot works outvotes a strict theme call, but not when none of the themes show;
  // a hold speaks for the themes only when none of them could be judged from this photo.
  const works = c.works === true;
  const themesOk = items.length > 0 ? enoughThemes || (works && showing > 0) : works || g.direction === 'hold';
  return { hasLook: basicsOk && themesOk, note, items };
}

// Estimates read as approximate on purpose: the coach saw one photo and measured nothing.
export function formatDistance(meters: number): string {
  if (meters < 1) return `≈ ${Math.max(5, Math.round(meters * 20) * 5)} cm`;
  if (meters < 10) return `≈ ${Math.round(meters * 2) / 2} m`;
  return `≈ ${Math.round(meters)} m`;
}

export const formatAngle = (degrees: number) => `≈ ${Math.round(degrees)}°`;

export function moveAmount(g: Guidance): string | null {
  if (g.distance) return formatDistance(g.distance);
  if (g.angle) return formatAngle(g.angle);
  return null;
}

export const lightLabel = (light: Light) => SHORT_SOURCES[light.source];

export function subjectTip(g: Guidance): { say: string | null; described: string | null } | null {
  const { face, step, say } = g.subject;
  const actions = [face && FACE[face], step && STEP_PHRASES[step]].filter(Boolean);
  if (!say && !actions.length) return null;
  return { say, described: actions.length ? `Ask them to ${actions.join(' and ')}.` : null };
}

export function sceneFacts(g: Guidance): { kind: 'light' | 'distance' | 'camera'; text: string }[] {
  const { lights, subjectDistance, cameraHeight, cameraPitch } = g.scene;
  const facts: { kind: 'light' | 'distance' | 'camera'; text: string }[] = lights.map((l) => ({
    kind: 'light',
    text: `${SOURCES[l.source]} ${LIGHT_DIRECTIONS[l.from]}${l.role === 'fill' ? ' (fill)' : ''}`,
  }));
  if (subjectDistance) facts.push({ kind: 'distance', text: `Subject ${formatDistance(subjectDistance)} away` });
  const camera: string[] = [];
  if (cameraHeight) camera.push(HEIGHTS[cameraHeight]);
  if (cameraPitch !== null) camera.push(Math.abs(cameraPitch) <= 2 ? 'level' : `tilted ${formatAngle(Math.abs(cameraPitch))} ${cameraPitch > 0 ? 'up' : 'down'}`);
  if (camera.length) facts.push({ kind: 'camera', text: `Camera ${camera.join(', ')}` });
  return facts;
}
