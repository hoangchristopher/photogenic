// Ported from PhotoGENicImport web/v2/GuidanceMap.jsx.
// A diagram of one instruction plus the coach's scene estimates. Nothing here is measured:
// positions are fractions of the box, drawn at true pixel size, and every number reads as "≈".
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { formatAngle, formatDistance, lightLabel, moveAmount, TITLES, type Direction, type Guidance, type Light, type Step } from './guidance';

type Point = [number, number];
type Side = 'left' | 'right' | 'above' | 'below';

const SIDE_VIEW = new Set<Direction>(['lower', 'raise', 'tilt_up', 'tilt_down']);
const CAMERA = 27, TARGET = 30, SUBJECT = 26;
const DIMENSION_TICK = 5;
// Drawn at true pixel size, but never in a box smaller than this, where badges and labels would run into
// each other: a smaller box (a sideways phone under Safari's bar) gets the whole drawing scaled down instead.
const MIN_DRAWN = { width: 260, height: 176 };
// forward: the direction the camera faces on screen. Top views face up (sideways moves)
// or right (distance moves, so the move has room); side views face right.
const LAYOUT: Record<Direction, { forward: Point; subject: Point; from?: Point; to: Point }> = {
  left: { forward: [0, -1], subject: [0.5, 0.28], from: [0.76, 0.68], to: [0.26, 0.68] },
  right: { forward: [0, -1], subject: [0.5, 0.28], from: [0.24, 0.68], to: [0.74, 0.68] },
  hold: { forward: [0, -1], subject: [0.5, 0.26], to: [0.5, 0.7] },
  closer: { forward: [1, 0], subject: [0.84, 0.4], from: [0.16, 0.4], to: [0.5, 0.4] },
  back: { forward: [1, 0], subject: [0.84, 0.4], from: [0.5, 0.4], to: [0.16, 0.4] },
  raise: { forward: [1, 0], subject: [0.8, 0.5], from: [0.3, 0.72], to: [0.3, 0.26] },
  lower: { forward: [1, 0], subject: [0.8, 0.5], from: [0.3, 0.28], to: [0.3, 0.74] },
  tilt_up: { forward: [1, 0], subject: [0.8, 0.5], to: [0.3, 0.5] },
  tilt_down: { forward: [1, 0], subject: [0.8, 0.5], to: [0.3, 0.5] },
};
// Where light comes from, as [beyond the subject, toward the photographer's right].
const LIGHT_AXES: Record<string, Point> = {
  back: [1, 0], back_right: [0.71, 0.71], right: [0, 1], front_right: [-0.71, 0.71],
  front: [-1, 0], front_left: [-0.71, -0.71], left: [0, -1], back_left: [0.71, -0.71],
};
// Where the person should step, as [away from the camera, toward the photographer's right].
const STEP_AXES: Record<Step, Point> = { closer: [-1, 0], back: [1, 0], left: [0, -1], right: [0, 1] };
const SIDE_VECTORS: Record<Side, Point> = { right: [1, 0], left: [-1, 0], above: [0, -1], below: [0, 1] };
const fixed = (p: Point): Point => [+p[0].toFixed(1), +p[1].toFixed(1)];

function stepDirection(step: Step | null, forward: Point, side: boolean): Point | null {
  if (!step) return null;
  if (side) return step === 'closer' ? [-1, 0] : step === 'back' ? [1, 0] : null; // left/right don't show from the side
  const [along, across] = STEP_AXES[step];
  const [fx, fy] = forward, [rx, ry] = [-fy, fx];
  return [along * fx + across * rx, along * fy + across * ry];
}

function useSize(ref: RefObject<HTMLDivElement | null>): { width: number; height: number } | null {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry!.contentRect.width, height: entry!.contentRect.height }));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

function labelAt(x: number, y: number, radius: number, side: Side): { x: number; y: number; textAnchor: 'start' | 'middle' | 'end' } {
  if (side === 'below') return { x, y: y + radius + 20, textAnchor: 'middle' };
  if (side === 'above') return { x, y: y - radius - 10, textAnchor: 'middle' };
  if (side === 'right') return { x: x + radius + 12, y: y + 5, textAnchor: 'start' };
  return { x: x - radius - 12, y: y + 5, textAnchor: 'end' };
}

function Subject({ at: [x, y], labelSide }: { at: Point; labelSide: Side }) {
  return <g className="subject">
    <circle className="badge" cx={x} cy={y} r={SUBJECT} />
    <circle className="figure" cx={x} cy={y - 7} r="6.5" />
    <path className="figure" d={`M${x - 11.5} ${y + 13}q0-13 11.5-13t11.5 13Z`} />
    <text {...labelAt(x, y, SUBJECT, labelSide)}>Subject</text>
  </g>;
}

function Camera({ at: [x, y], label, labelSide, suggested = false, rotate = 0 }: { at: Point; label: string; labelSide: Side; suggested?: boolean; rotate?: number }) {
  const radius = suggested ? TARGET : CAMERA;
  return <g className={suggested ? 'camera suggested' : 'camera'}>
    <circle className="badge" cx={x} cy={y} r={radius} />
    <g className="camera-glyph" transform={`translate(${x} ${y}) rotate(${rotate})`}>
      <path d="M-11 -5h4.5l2-3h9l2 3h4.5v13h-22Z" /><circle cy="1.5" r="4.2" />
    </g>
    <text className={suggested ? 'target' : undefined} {...labelAt(x, y, radius, labelSide)}>{label}</text>
  </g>;
}

function route(direction: Direction, [x1, y1]: Point, [x2, y2]: Point): string {
  if (direction === 'left' || direction === 'right') {
    // Curve under the subject, trimmed clear of both badges.
    const s = Math.sign(x2 - x1);
    const a = [x1 + s * (CAMERA + 8), y1 + 12], b = [x2 - s * (TARGET + 10), y2 + 12];
    return `M${a} Q${(a[0]! + b[0]!) / 2} ${y1 + 52} ${b}`;
  }
  const length = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / length, uy = (y2 - y1) / length;
  return `M${fixed([x1 + ux * (CAMERA + 7), y1 + uy * (CAMERA + 7)])}L${fixed([x2 - ux * (TARGET + 9), y2 - uy * (TARGET + 9)])}`;
}

function moveLabelAt(direction: Direction, [x1, y1]: Point, [x2, y2]: Point): { x: number; y: number; textAnchor: 'start' | 'middle' | 'end' } {
  if (direction === 'left' || direction === 'right') return { x: (x1 + x2) / 2, y: y1 + 56, textAnchor: 'middle' };
  if (y1 === y2) return { x: (x1 + x2) / 2, y: y1 - 14, textAnchor: 'middle' };
  return { x: x1 - 14, y: (y1 + y2) / 2 + 5, textAnchor: 'end' };
}

// The furthest point along a direction that stays inside the box.
function toEdge([sx, sy]: Point, [dx, dy]: Point, width: number, height: number, reach: number): Point {
  const margin = 20;
  let t = reach;
  if (dx > 0) t = Math.min(t, (width - margin - sx) / dx);
  if (dx < 0) t = Math.min(t, (margin - sx) / dx);
  if (dy > 0) t = Math.min(t, (height - margin - sy) / dy);
  if (dy < 0) t = Math.min(t, (margin - sy) / dy);
  t = Math.max(t, 0);
  return [sx + dx * t, sy + dy * t];
}

function lightDirection(light: Light, forward: Point, side: boolean): Point | null {
  if (side) {
    // From the side only depth and height show; pure left/right light is in the list below the map.
    if (light.from === 'above') return [0, -1];
    if (light.from.startsWith('back')) return [0.6, -0.8];
    if (light.from.startsWith('front')) return [-0.75, -0.66];
    return null;
  }
  if (light.from === 'above') return [0.71, -0.71];
  const [along, across] = LIGHT_AXES[light.from]!;
  const [fx, fy] = forward, [rx, ry] = [-fy, fx];
  return [along * fx + across * rx, along * fy + across * ry];
}

function placeLight(light: Light, forward: Point, side: boolean, subject: Point, occupied: [number, number, number][], width: number, height: number): Point | null {
  const direction = lightDirection(light, forward, side);
  if (!direction) return null;
  const length = Math.hypot(...direction), d = [direction[0] / length, direction[1] / length] as Point;
  // Light from behind the photographer sits at the edge behind the camera; other light stays near the subject.
  const reach = side || light.from.startsWith('front') ? 1000 : light.from === 'above' ? 56 : 110;
  for (const turn of [0, 0.4, -0.4, 0.8, -0.8]) {
    const c = Math.cos(turn), s = Math.sin(turn);
    const point = toEdge(subject, [d[0] * c - d[1] * s, d[0] * s + d[1] * c], width, height, reach);
    if (occupied.every(([x, y, r]) => Math.hypot(point[0] - x, point[1] - y) > r + 24)) return point;
  }
  return toEdge(subject, d, width, height, reach);
}

function LightGlyph({ source, at: [x, y] }: { source: Light['source']; at: Point }) {
  if (source === 'window') {
    return <g className="light-glyph" transform={`translate(${x} ${y})`}><rect x="-8" y="-8" width="16" height="16" rx="2" /><path d="M0 -8V8M-8 0H8" /></g>;
  }
  const sun = source === 'sun', count = sun ? 8 : 4;
  return <g className={`light-glyph${sun ? ' is-sun' : ''}`} transform={`translate(${x} ${y})`}>
    <circle r={sun ? 6.5 : 5.5} />
    {Array.from({ length: count }, (_, i) => {
      const a = (i / count) * Math.PI * 2 + (sun ? 0 : Math.PI / 4);
      return <path key={i} d={`M${fixed([Math.cos(a) * 10.5, Math.sin(a) * 10.5])}L${fixed([Math.cos(a) * 14, Math.sin(a) * 14])}`} />;
    })}
  </g>;
}

function LightMark({ light, at, subject, height }: { light: Light; at: Point; subject: Point; height: number }) {
  const [x, y] = at, [sx, sy] = subject;
  const length = Math.hypot(sx - x, sy - y), ux = (sx - x) / length, uy = (sy - y) / length;
  const ray = length > SUBJECT + 40
    ? `M${fixed([x + ux * 17, y + uy * 17])}L${fixed([sx - ux * (SUBJECT + 8), sy - uy * (SUBJECT + 8)])}` : null;
  return <g className={`light${light.role === 'fill' ? ' is-fill' : ''}`}>
    {ray && <path className="ray" d={ray} markerEnd="url(#shoot-light-arrow)" />}
    <LightGlyph source={light.source} at={at} />
    <text className="light-label" x={x} y={y > height * 0.6 ? y - 19 : y + 30} textAnchor="middle">{lightLabel(light)}</text>
  </g>;
}

function Dimension({ x1, x2, y, label }: { x1: number; x2: number; y: number; label: string }) {
  const [a, b] = x1 < x2 ? [x1, x2] : [x2, x1];
  return <g className="dimension">
    <path d={`M${a} ${y - DIMENSION_TICK}V${y + DIMENSION_TICK}M${a} ${y}H${b}M${b} ${y - DIMENSION_TICK}V${y + DIMENSION_TICK}`} />
    <text className="measure" x={(a + b) / 2} y={y - 8} textAnchor="middle">{label}</text>
  </g>;
}

function TiltCue({ at: [x, y], up, angle, reach }: { at: Point; up: boolean; angle: number | null; reach: number }) {
  // Small angles are drawn a little wider so they read; the label carries the estimate.
  const drawn = (Math.min(40, Math.max(12, (angle ?? 10) * 1.6)) * Math.PI / 180) * (up ? -1 : 1);
  const length = Math.min(170, reach * 0.85), r = 66;
  const point = (distance: number) => fixed([x + Math.cos(drawn) * distance, y + Math.sin(drawn) * distance]);
  const middle = fixed([x + Math.cos(drawn / 2) * (r + 12), y + Math.sin(drawn / 2) * (r + 12) + 5]);
  return <g>
    <path className="route" d={`M${point(TARGET + 8)}L${point(length)}`} markerEnd="url(#shoot-arrow)" />
    <path className="angle-arc" d={`M${x + r},${y}A${r} ${r} 0 0 ${up ? 0 : 1} ${point(r)}`} />
    {angle && <text className="measure move" x={middle[0]} y={middle[1]}>{formatAngle(angle)}</text>}
  </g>;
}

function Diagram({ guidance, width, height, scale = 1 }: { guidance: Guidance; width: number; height: number; scale?: number }) {
  const { direction } = guidance;
  const layout = LAYOUT[direction] ?? LAYOUT.hold;
  const at = ([x, y]: Point): Point => [Math.round(x * width), Math.round(y * height)];
  const subject = at(layout.subject), to = at(layout.to), from = layout.from && at(layout.from);
  const side = SIDE_VIEW.has(direction);
  const tilt = direction === 'tilt_up' || direction === 'tilt_down';
  const across = direction === 'closer' || direction === 'back';
  const camera = from ?? to;
  const target = direction === 'hold' ? 'Keep this angle' : tilt ? (direction === 'tilt_up' ? 'Tilt up' : 'Tilt down') : 'Try here';
  const amount = moveAmount(guidance);
  const scene = guidance.scene;
  const drawnTilt = tilt ? (Math.min(40, Math.max(12, (guidance.angle ?? 10) * 1.6))) * (direction === 'tilt_up' ? -1 : 1) : 0;

  const cameraSide = side ? 'left' : 'below';
  const step = stepDirection(guidance.subject.step, layout.forward, side);
  // The "Subject" label moves out of the way of the subject's own step arrow.
  const preferred = direction === 'hold' || direction === 'left' || direction === 'right' ? 'right' : 'below';
  const subjectSide = ([preferred, 'left', 'above', 'right', 'below'] as Side[]).find(where => {
    const [vx, vy] = SIDE_VECTORS[where];
    if (where === 'right' && subject[0] > width * 0.75) return false;
    if (where === 'left' && subject[0] < width * 0.25) return false;
    return !step || vx * step[0] + vy * step[1] < 0.5;
  })!;
  const stepTip = step && [subject[0] + step[0] * (SUBJECT + 40), subject[1] + step[1] * (SUBJECT + 40)] as Point;
  const moveLabel = amount && from ? moveLabelAt(direction, from, to) : null;
  const dimensionY = side ? height - 14 : camera[1] + 96;
  // The scene estimates below the map still show the distance when the ruler won't fit.
  const dimension = scene.subjectDistance && (side || across) && dimensionY + DIMENSION_TICK + 1 <= height
    ? { y: dimensionY } : null;
  const distanceLabel = scene.subjectDistance && !side && !across
    ? { x: (camera[0] + subject[0]) / 2 + 10, y: (camera[1] + subject[1]) / 2 + 4 } : null;

  // Keep light sources clear of every badge and label already on the diagram.
  const labelSpot = ([x, y]: Point, radius: number, where: Side): [number, number, number] => where === 'below' ? [x, y + radius + 16, 36] : where === 'above' ? [x, y - radius - 14, 30]
    : where === 'right' ? [x + radius + 34, y, 30] : [x - radius - 40, y, 36];
  const occupied: [number, number, number][] = [
    ...(stepTip ? [[...stepTip, 18] as [number, number, number]] : []),
    [...to, TARGET], labelSpot(to, TARGET, cameraSide), labelSpot(subject, SUBJECT, subjectSide),
    ...(from ? [[...from, CAMERA] as [number, number, number], labelSpot(from, CAMERA, cameraSide)] : []),
    ...(moveLabel ? [[moveLabel.x, moveLabel.y - 4, 26] as [number, number, number]] : []),
    ...(distanceLabel ? [[distanceLabel.x + 22, distanceLabel.y - 4, 26] as [number, number, number]] : []),
    ...(dimension ? [[(camera[0] + subject[0]) / 2, dimension.y - 10, 26] as [number, number, number]] : []),
  ];
  const lights: { light: Light; at: Point }[] = [];
  for (const light of scene.lights ?? []) {
    const point = placeLight(light, layout.forward, side, subject, occupied, width, height);
    if (point) { lights.push({ light, at: point }); occupied.push([...point, 16]); }
  }

  return <svg viewBox={`0 0 ${width} ${height}`} width={width * scale} height={height * scale} aria-hidden="true">
    <defs>
      <marker id="shoot-arrow" markerUnits="userSpaceOnUse" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="12" markerHeight="12" orient="auto"><path className="arrowhead" d="M2 1 8 5 2 9" /></marker>
      <marker id="shoot-light-arrow" markerUnits="userSpaceOnUse" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="10" markerHeight="10" orient="auto"><path className="light-arrowhead" d="M2 1 8 5 2 9" /></marker>
      <marker id="shoot-step-arrow" markerUnits="userSpaceOnUse" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="11" markerHeight="11" orient="auto"><path className="step-arrowhead" d="M2 1 8 5 2 9" /></marker>
    </defs>
    {lights.map(({ light, at: point }) => <LightMark key={`${light.source}-${light.from}`} light={light} at={point} subject={subject} height={height} />)}
    <path className="sightline" d={`M${camera}L${subject}${from ? `L${to}` : ''}`} />
    {from && <path className="route" d={route(direction, from, to)} markerEnd="url(#shoot-arrow)" />}
    {tilt && <TiltCue at={to} up={direction === 'tilt_up'} angle={guidance.angle} reach={subject[0] - to[0]} />}
    {step && stepTip && <path className="step" d={`M${fixed([subject[0] + step[0] * (SUBJECT + 6), subject[1] + step[1] * (SUBJECT + 6)])}L${fixed(stepTip)}`} markerEnd="url(#shoot-step-arrow)" />}
    <Subject at={subject} labelSide={subjectSide} />
    {from && <Camera at={from} label="Last position" labelSide={cameraSide} />}
    <Camera at={to} label={target} labelSide={cameraSide} suggested rotate={drawnTilt} />
    {moveLabel && <text className="measure move" {...moveLabel}>{amount}</text>}
    {dimension && <Dimension x1={camera[0]} x2={subject[0]} y={dimension.y} label={formatDistance(scene.subjectDistance!)} />}
    {distanceLabel && <text className="measure" {...distanceLabel}>{formatDistance(scene.subjectDistance!)}</text>}
  </svg>;
}

export function GuidanceMap({ guidance }: { guidance: Guidance }) {
  const box = useRef<HTMLDivElement>(null);
  const size = useSize(box);
  const view = SIDE_VIEW.has(guidance.direction) ? 'Side' : 'Top';
  const step = guidance.subject.step ? ` The subject steps ${guidance.subject.step === 'closer' ? 'toward you' : guidance.subject.step === 'back' ? 'back' : `to your ${guidance.subject.step}`}.` : '';
  return (
    <div className="map" ref={box} role="img" aria-label={`${view} view: ${TITLES[guidance.direction]}${step} Positions and distances are estimates from your last shot, not measurements.`}>
      {size && size.width > 0 && size.height > 0 && (() => {
        const scale = Math.min(1, size.width / MIN_DRAWN.width, size.height / MIN_DRAWN.height);
        return <Diagram guidance={guidance} width={size.width / scale} height={size.height / scale} scale={scale} />;
      })()}
    </div>
  );
}
