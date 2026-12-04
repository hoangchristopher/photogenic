// The last shot, always on screen, with what the app found drawn on it (docs/design/canvas, R-* boards).
// One color per meaning: green = measured and fine, red = measured and a problem, dashed blue = the
// coach's guess, ink with a white edge = your move, thin white = a ruler with no verdict. Every mark also
// has a shape and a label, never color alone. Labels sit on the photo next to what they name, so there is
// no key to read back and forth.
import type { CSSProperties } from 'react';
import { formatMeters, NATURAL } from './distance';
import { formatAngle, isLeveling, levelTurn, type Direction, type Guidance } from './guidance';
import { cropLabel, passedChecks, type Measured, type MeasuredFix } from './measure';
import type { CropIssue, Edge } from './pose';
import type { Rect } from './sharpness';
import type { Segment } from './tilt';

export type ShotMode =
  | { kind: 'plain' }
  | { kind: 'good'; measured: Measured | null }
  | { kind: 'fix'; measured: Measured; fix: MeasuredFix }
  | { kind: 'move'; guidance: Guidance };

type Tone = 'pass' | 'alert' | 'ai';
// belowTurn: the turn arrow is drawn across the top middle, so the label starts under it.
// leftward: the label runs left from its anchor (by default, when the anchor is in the right part of the photo).
// edge: the label sits just inside that edge, above the bracket drawn on it, centered on x (or y on a side edge).
interface Chip { text: string; tone: Tone; x: number; y: number; belowTurn?: boolean; leftward?: boolean; edge?: Edge }

const pct = (v: number) => `${+(v * 100).toFixed(2)}%`;
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
const mid = (s: Segment) => (s.x1 + s.x2) / 2;

// The longest edge, and the longest one well away from it, so two different things show the same lean.
function twoPlaces(lines: Segment[]): Segment[] {
  const sorted = [...lines].sort((p, q) => q.length - p.length);
  const other = sorted.find((s) => Math.abs(mid(s) - mid(sorted[0])) > 0.15);
  return other ? [sorted[0], other] : sorted.slice(0, 1);
}

// Each leaning edge is drawn across the whole photo, beside an upright line through its middle: the gap
// that opens toward the top and bottom is the tilt.
function leaningLines(lines: Segment[], ratio: number) {
  return twoPlaces(lines).map((s) => {
    const slope = (s.x2 - s.x1) / (s.y2 - s.y1); // across per down, in shares of width and height
    const my = (s.y1 + s.y2) / 2;
    const at = (y: number) => (mid(s) + (y - my) * slope) * ratio * 100;
    return { key: `${s.x1},${s.y1}`, top: at(0), bottom: at(1), upright: mid(s) * ratio * 100 };
  });
}

const EDGE: Partial<Record<Direction, 'left' | 'right' | 'top' | 'bottom'>> = {
  left: 'left', right: 'right', raise: 'top', tilt_up: 'top', lower: 'bottom', tilt_down: 'bottom',
};

/** What is marked, in words: read by screen readers, and what decides whether Hide Marks is offered. */
export function markList(mode: ShotMode): { label: string; items: string[] } | null {
  if (mode.kind === 'good' && mode.measured) {
    const p = passedChecks(mode.measured);
    const items = [p.face && 'Face: sharp', p.sharp && 'Sharp', p.level && 'Level', p.framing && 'No joint cut'].filter((x): x is string => !!x);
    return items.length ? { label: 'Measured on this shot', items } : null;
  }
  if (mode.kind === 'fix') {
    const { fix, measured: m } = mode;
    if (fix.kind === 'focus') return { label: 'Measured on this shot', items: ['Face: soft', ...(m.sharpness.sharpest ? ['Sharpest spot'] : [])] };
    if (fix.kind === 'sharper') return { label: 'Measured on this shot', items: ['Nothing is fully sharp'] };
    if (fix.kind === 'crop' && m.crop[0]) return { label: 'Measured on this shot', items: [cropLabel(m.crop[0])] };
    if (fix.kind === 'distance' && m.distance) {
      return { label: 'Measured on this shot', items: [`Face ≈ ${formatMeters(m.distance.meters)} from the camera`, 'Ruler: the eye spacing it was measured from', `Step back to ≈ ${formatMeters(NATURAL)}`] };
    }
    if (fix.kind === 'level' && m.tilt) {
      return { label: 'Measured on this shot', items: [`Your edges lean ${formatAngle(Math.abs(m.tilt.degrees))}`, 'Dashed lines: upright', ...(fix.turn ? [`Turn ${fix.turn}`] : [])] };
    }
    return null;
  }
  if (mode.kind === 'move') {
    const g = mode.guidance;
    if (isLeveling(g)) {
      const turn = levelTurn(g);
      return turn ? { label: 'The coach’s estimate', items: [`Guess: leans ${turn.amount}`, turn.short] } : null;
    }
    if (EDGE[g.direction] || g.direction === 'closer' || g.direction === 'back') return { label: 'Your move', items: [moveCue(g.direction)] };
  }
  return null;
}

function moveCue(d: Direction): string {
  if (d === 'closer') return 'Arrows at the corners point out: get closer so they fill more of the frame';
  if (d === 'back') return 'Arrows at the corners point in: step back so more fits in the frame';
  return `Chevrons on the ${EDGE[d]} edge: move the frame that way`;
}

// ---- drawing --------------------------------------------------------------------------------------

// Kept 5rem from the corners, so a centered label never runs off the photo.
function onEdge(edge: Edge, x: number, y: number): CSSProperties {
  const across = `clamp(5rem, ${pct(x)}, calc(100% - 5rem))`;
  const down = `clamp(14px, ${pct(y)}, calc(100% - 14px))`;
  if (edge === 'bottom') return { left: across, bottom: '21px' };
  if (edge === 'top') return { left: across, top: '21px' };
  return edge === 'right' ? { right: '21px', top: down } : { left: '21px', top: down };
}

function ChipLabel({ chip }: { chip: Chip }) {
  if (chip.edge) return <span className={`chip-label is-${chip.tone} on-edge edge-${chip.edge}`} style={onEdge(chip.edge, chip.x, chip.y)}>{chip.text}</span>;
  // Placed beside its anchor, on whichever side has room, so it never runs off the photo.
  const right = chip.leftward ?? chip.x > 0.55;
  const top = pct(clamp(chip.y, 0.07, 0.93));
  // The arrow ends 32px down (.marks .turn): a 20px label centered at 46px clears it on a small photo.
  const style: CSSProperties = { left: pct(chip.x), top: chip.belowTurn ? `max(${top}, 46px)` : top };
  return <span className={`chip-label is-${chip.tone}${right ? ' from-right' : ''}`} style={style}>{chip.text}</span>;
}

// Placed by its center, so a small face far away still gets a box big enough to see.
function FaceBox({ head, m, tone }: { head: Rect; m: Measured; tone: 'pass' | 'alert' }) {
  return (
    <span
      className={`mark face is-${tone}`}
      style={{ left: pct((head.x + head.w / 2) / m.width), top: pct((head.y + head.h / 2) / m.height), ['--w' as string]: pct(head.w / m.width), ['--h' as string]: pct(head.h / m.height) }}
    />
  );
}

const faceChip = (head: Rect, m: Measured, text: string, tone: Tone): Chip => {
  const cx = (head.x + head.w / 2) / m.width;
  const half = Math.max(head.w / m.width / 2, 0.03);
  return { text, tone, x: cx > 0.55 ? cx - half : cx + half, y: (head.y + head.h / 2) / m.height };
};

/** Ink with a white edge: the move. The halo keeps it readable on dark and light photos alike. */
function Halo({ d, className, width, height }: { d: string; className: string; width: number; height: number }) {
  return (
    <svg className={`mark move ${className}`} width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path className="halo" d={d} />
      <path className="ink" d={d} />
    </svg>
  );
}

const CHEVRONS = 'M12 4 4 12l8 8M12 34l-8 8 8 8M12 64l-8 8 8 8';
// The eye spacing the distance was measured from: a ruler (thin white), with a tick at each eye.
type Point = { x: number; y: number };
function EyeRuler({ eyes: [a, b], ratio }: { eyes: [Point, Point]; ratio: number }) {
  const w = ratio * 100;
  const [x1, y1, x2, y2] = [a.x * w, a.y * 100, b.x * w, b.y * 100];
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  const [nx, ny] = [(-(y2 - y1) / length) * 1.6, ((x2 - x1) / length) * 1.6]; // ticks, 1.6 % of the height
  const f = (n: number) => +n.toFixed(2);
  const d = `M${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}M${f(x1 - nx)} ${f(y1 - ny)}L${f(x1 + nx)} ${f(y1 + ny)}M${f(x2 - nx)} ${f(y2 - ny)}L${f(x2 + nx)} ${f(y2 + ny)}`;
  return (
    <svg className="mark lines" viewBox={`0 0 ${w} 100`} preserveAspectRatio="none" aria-hidden="true">
      <path className="ruler" d={d} />
    </svg>
  );
}

// The cut: a red bracket on the edge, only where the edge crosses the person, so it reads as a mark on
// them and not as a border on the photo.
function Bracket({ crop }: { crop: CropIssue }) {
  const [from, to] = crop.span;
  const style: CSSProperties = crop.edge === 'top' || crop.edge === 'bottom' ? { left: pct(from), width: pct(to - from) } : { top: pct(from), height: pct(to - from) };
  return <span className={`mark bracket is-${crop.edge}`} style={style} />;
}

const TURN = 'M6 20a14 14 0 0 1 28 0M28 15l6 5 5-6';
const CORNER = 'M5 19 19 5M9 5h10v10';

function MoveMarks({ direction }: { direction: Direction }) {
  const edge = EDGE[direction];
  if (edge) {
    return <><span className={`mark edge-band is-${edge}`} /><Halo d={CHEVRONS} className={`chevrons is-${edge}`} width={16} height={84} /></>;
  }
  if (direction === 'closer' || direction === 'back') {
    return <>{(['tl', 'tr', 'br', 'bl'] as const).map((c) => <Halo key={c} d={CORNER} className={`corner is-${c} is-${direction}`} width={24} height={24} />)}</>;
  }
  return null;
}

function Turn({ clockwise }: { clockwise: boolean }) {
  return <Halo d={TURN} className={`turn${clockwise ? '' : ' is-ccw'}`} width={40} height={24} />;
}

function Marks({ mode, ratio }: { mode: ShotMode; ratio: number }) {
  const chips: Chip[] = [];
  let body = null;
  if (mode.kind === 'good' && mode.measured) {
    const m = mode.measured;
    const p = passedChecks(m);
    const upright = p.level && m.tilt ? twoPlaces(m.tilt.lines) : [];
    if (p.face && m.head) chips.push(faceChip(m.head, m, 'Face: sharp', 'pass'));
    if (p.sharp && m.sharpness.sharpest) chips.push({ text: 'Sharp', tone: 'pass', x: m.sharpness.sharpest.x + 0.03, y: m.sharpness.sharpest.y });
    if (upright[0]) chips.push({ text: 'Level', tone: 'pass', x: Math.min(upright[0].x1, upright[0].x2) + 0.015, y: Math.min(upright[0].y1, upright[0].y2) });
    if (p.framing) chips.push({ text: 'No joint cut', tone: 'pass', x: 0.02, y: 0.93 });
    body = <>
      {p.face && m.head && <FaceBox head={m.head} m={m} tone="pass" />}
      {p.sharp && m.sharpness.sharpest && <span className="mark spot" style={{ left: pct(m.sharpness.sharpest.x), top: pct(m.sharpness.sharpest.y) }} />}
      {upright.length > 0 && (
        <svg className="mark lines" viewBox={`0 0 ${ratio * 100} 100`} preserveAspectRatio="none" aria-hidden="true">
          {upright.map((l) => <line key={`${l.x1},${l.y1}`} className="straight" x1={l.x1 * ratio * 100} y1={l.y1 * 100} x2={l.x2 * ratio * 100} y2={l.y2 * 100} />)}
        </svg>
      )}
    </>;
  } else if (mode.kind === 'fix') {
    const { fix, measured: m } = mode;
    const head = fix.kind === 'focus' ? m.head : null;
    const sharpest = fix.kind === 'focus' ? m.sharpness.sharpest : null;
    const crop = fix.kind === 'crop' ? m.crop[0] : null;
    const lean = fix.kind === 'level' && m.tilt ? leaningLines(m.tilt.lines, ratio) : null;
    const eyes = fix.kind === 'distance' && m.distance ? m.distance.eyes.map((e) => ({ x: e.x / m.width, y: e.y / m.height })) : null;
    if (eyes && m.distance) {
      const [a, b] = eyes[0]!.x < eyes[1]!.x ? [eyes[0]!, eyes[1]!] : [eyes[1]!, eyes[0]!];
      const right = (a.x + b.x) / 2 > 0.55;
      // Past the outer corner of the eye (0.6 eye spacings), so a close-up face doesn't have its eye covered.
      const gap = Math.max(0.03, 0.6 * (b.x - a.x));
      chips.push({ text: `≈ ${formatMeters(m.distance.meters)} away`, tone: 'alert', x: right ? a.x - gap : b.x + gap, y: (a.y + b.y) / 2, leftward: right });
    }
    if (head) chips.push(faceChip(head, m, 'Face: soft', 'alert'));
    if (sharpest) chips.push({ text: 'Sharpest spot', tone: 'pass', x: sharpest.x + (sharpest.x > 0.55 ? -0.03 : 0.03), y: sharpest.y });
    if (fix.kind === 'sharper') chips.push({ text: 'Nothing is fully sharp', tone: 'alert', x: 0.02, y: 0.07 });
    if (crop) {
      const middle = (crop.span[0] + crop.span[1]) / 2;
      chips.push({ text: cropLabel(crop), tone: 'alert', x: middle, y: middle, edge: crop.edge });
    }
    if (lean && m.tilt) {
      const top = lean[lean.length - 1]!.top / (ratio * 100);
      chips.push({ text: `Leans ${formatAngle(Math.abs(m.tilt.degrees))}`, tone: 'alert', x: top + (top > 0.55 ? -0.02 : 0.02), y: 0.1, belowTurn: true });
    }
    body = <>
      {head && <FaceBox head={head} m={m} tone="alert" />}
      {sharpest && <span className="mark spot" style={{ left: pct(sharpest.x), top: pct(sharpest.y) }} />}
      {crop && <Bracket crop={crop} />}
      {lean && (
        <svg className="mark lines" viewBox={`0 0 ${ratio * 100} 100`} preserveAspectRatio="none" aria-hidden="true">
          {lean.map((l) => (
            <g key={l.key}>
              <line className="upright" x1={l.upright} y1={0} x2={l.upright} y2={100} />
              <line className="leaning" x1={l.top} y1={0} x2={l.bottom} y2={100} />
            </g>
          ))}
        </svg>
      )}
      {fix.kind === 'level' && m.tilt && <Turn clockwise={m.tilt.degrees > 0} />}
      {eyes && <EyeRuler eyes={eyes as [Point, Point]} ratio={ratio} />}
    </>;
  } else if (mode.kind === 'move') {
    const g = mode.guidance;
    if (isLeveling(g)) {
      const turn = levelTurn(g);
      if (turn) chips.push({ text: `Guess: leans ${turn.amount}`, tone: 'ai', x: 0.02, y: 0.07, belowTurn: true });
      body = turn ? <Turn clockwise={turn.clockwise} /> : null;
    } else {
      body = <MoveMarks direction={g.direction} />;
    }
  }
  return (
    <div className="marks" aria-hidden="true">
      {body}
      {chips.slice(0, 3).map((c) => <ChipLabel key={c.text} chip={c} />)}
    </div>
  );
}

export function ShotPhoto({ url, ratio, mode, hidden = false, busy = false, onRatio }: {
  url: string; ratio: number; mode: ShotMode; hidden?: boolean; busy?: boolean; onRatio?: (ratio: number) => void;
}) {
  const list = markList(mode);
  return (
    <figure className={`shot-photo${busy ? ' is-busy' : ''}`} style={{ ['--ratio' as string]: ratio }}>
      <img
        src={url}
        alt="Your last shot"
        onLoad={(e) => {
          const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
          if (w && h) onRatio?.(w / h);
        }}
      />
      {!hidden && !busy && <Marks mode={mode} ratio={ratio} />}
      {list && !busy && (
        <ul className="visually-hidden" aria-label={list.label}>
          {list.items.map((i) => <li key={i}>{i}</li>)}
        </ul>
      )}
    </figure>
  );
}
