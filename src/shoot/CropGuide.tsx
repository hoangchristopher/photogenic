// Where the edge should land, for a shot that cuts the person at a joint (docs/design/canvas, R-Crop boards).
// A drawing of a whole person, the same for everyone: dark where the photo got them, pale where it left
// them out. A red line marks where the edge is now, a dashed ink line where to stop, with an arrow between.
// It shows what the photo can't: the rest of the body. It is a drawing, not this person: the pose model
// can't see the legs the photo left out, so drawing them from the photo would mean making them up.
import { useId } from 'react';
import { goodLine, type GoodLine } from './measure';
import type { CropIssue, Joint } from './pose';

// A standing figure in a 100 × 300 box: top of the head at y = 0, soles at y = 300 (an eight-head figure).
const HEAD = { cx: 50, cy: 19, r: 16 };
const BODY = 'M44 33H56L57 47H43Z'
  + 'M31 50Q50 43 69 50L72 112L74 150H26L28 112Z'
  + 'M30 50Q20 52 19 64L12 142Q14 149 19 147L28 76Z'
  + 'M27 148H49L47 220L45 284H35L32 220Z'
  + 'M51 148H73L68 220L65 284H55L53 220Z'
  + 'M35 282H45L46 293H27Q27 287 35 282Z'
  + 'M55 282H65Q73 287 73 293H54Z';
const ARM_DOWN = 'M70 50Q80 52 81 64L88 142Q86 149 81 147L72 76Z';
const ARM_OUT = 'M70 50Q80 52 84 62L100 98Q102 105 97 109L77 140L70 134L87 103L72 74Z'; // hand on the hip, elbow out

// Down the body, for the bottom edge: where each joint is, and each good line.
const JOINT_AT: Partial<Record<Joint, number>> = { neck: 42, waist: 114, knees: 219, feet: 286, elbow: 100, hand: 146 };
const LINE_AT: Partial<Record<GoodLine, number>> = { chest: 78, thigh: 186, floor: 306 };
const FLOOR = 306;

const NOW_WORDS: Record<Joint, string> = {
  neck: 'at the neck', waist: 'at the waist', knees: 'at the knees', feet: 'at the ankles', elbow: 'at the elbows', hand: 'at the hands', half: 'through the middle of the body',
};
const STOP_WORDS: Record<GoodLine, string> = {
  chest: 'at mid-chest', thigh: 'at mid-thigh', floor: 'a little below the feet', beyond: 'a little past it', all: 'past the far side of the body',
};

interface Plan { along: 'down' | 'across'; cut: number; stop: number; armOut?: boolean; now: string }

// Bottom edges are drawn down the body; a side edge through an arm or the body, across it. Anything else
// (an edge at the top, a person lying down) has no drawing: the words say it alone.
function plan(issue: CropIssue): Plan | null {
  const line = goodLine(issue);
  if (issue.edge === 'bottom') {
    const cut = JOINT_AT[issue.joint], stop = LINE_AT[line];
    return cut !== undefined && stop !== undefined ? { along: 'down', cut, stop, now: NOW_WORDS[issue.joint] } : null;
  }
  if (issue.edge === 'left' || issue.edge === 'right') {
    if (issue.joint === 'elbow') return { along: 'across', cut: 94, stop: 118, armOut: true, now: 'through an elbow' };
    if (issue.joint === 'hand') return { along: 'across', cut: 85, stop: 104, now: 'through a hand' };
    if (issue.joint === 'half') return { along: 'across', cut: 50, stop: 104, now: NOW_WORDS.half };
  }
  return null;
}

const HEIGHT = 150;
const LABEL_W = 28; // "Stop" at 12 px
const f = (n: number) => +n.toFixed(1);

function Stroke({ d, className }: { d: string; className: string }) {
  return <><path className="halo" d={d} /><path className={className} d={d} /></>;
}

export function CropGuide({ issue }: { issue: CropIssue }) {
  const id = useId();
  const p = plan(issue);
  if (!p) return null;
  const down = p.along === 'down';
  // Figure units to pixels. Down: the lines run across, with their labels to the right. Across: the lines
  // run down, with their labels above and below.
  const top = -6, bottom = down ? FLOOR + 6 : 300, pad = down ? 0 : 18;
  const s = down ? (HEIGHT - 8) / (bottom - top) : (HEIGHT - 2 * pad) / (bottom - top);
  const left = down ? -6 / s : -8;
  const X = (u: number) => (u - left) * s;
  const Y = (u: number) => pad + (u - top) * s;
  const width = Math.ceil(down ? X(104) + 5 + LABEL_W : X(Math.max(100, p.stop) + (LABEL_W / 2 + 2) / s));
  // A cut at the left edge is the same drawing, mirrored; the labels stay readable.
  const mirror = issue.edge === 'left';
  const mx = (x: number) => (mirror ? width - x : x);

  const figure = (
    <g transform={`translate(${f(X(0))} ${f(Y(0))}) scale(${s.toFixed(4)})`}>
      <circle {...HEAD} />
      <path d={BODY + (p.armOut ? ARM_OUT : ARM_DOWN)} />
    </g>
  );
  const kept = down
    ? { x: 0, y: 0, width, height: Y(p.cut) }
    : { x: 0, y: 0, width: X(p.cut), height: HEIGHT };
  let lines, arrow = null, labels;
  if (down) {
    const [x1, x2, yc, ys] = [X(-4), X(104), Y(p.cut), Y(p.stop)];
    lines = <><Stroke className="stop" d={`M${f(x1)} ${f(ys)}H${f(x2)}`} /><Stroke className="cut" d={`M${f(x1)} ${f(yc)}H${f(x2)}`} /></>;
    if (ys - yc >= 18) {
      const [x, y1, y2] = [X(50), yc + 6, ys - 5];
      arrow = <Stroke className="arrow" d={`M${f(x)} ${f(y1)}V${f(y2)}M${f(x - 4.5)} ${f(y2 - 5.5)}L${f(x)} ${f(y2)}L${f(x + 4.5)} ${f(y2 - 5.5)}`} />;
    }
    // Close lines (the feet) push their labels apart.
    const gap = Math.max(0, 16 - (ys - yc)) / 2;
    labels = [{ x: x2 + 5, y: yc - gap + 4, text: 'Now', anchor: 'start' as const }, { x: x2 + 5, y: ys + gap + 4, text: 'Stop', anchor: 'start' as const }];
  } else {
    const [xc, xs, y1, y2] = [X(p.cut), X(p.stop), Y(top), Y(bottom)];
    lines = <><Stroke className="stop" d={`M${f(xs)} ${f(y1)}V${f(y2)}`} /><Stroke className="cut" d={`M${f(xc)} ${f(y1)}V${f(y2)}`} /></>;
    if (xs - xc >= 18) {
      const [y, a, b] = [Y(200), xc + 6, xs - 5];
      arrow = <Stroke className="arrow" d={`M${f(a)} ${f(y)}H${f(b)}M${f(b - 5.5)} ${f(y - 4.5)}L${f(b)} ${f(y)}L${f(b - 5.5)} ${f(y + 4.5)}`} />;
    }
    const place = (x: number) => Math.min(Math.max(mx(x), LABEL_W / 2), width - LABEL_W / 2);
    const apart = xs - xc >= LABEL_W + 8;
    labels = [{ x: place(xc), y: 12, text: 'Now', anchor: 'middle' as const }, { x: place(xs), y: apart ? 12 : HEIGHT - 3, text: 'Stop', anchor: 'middle' as const }];
  }
  const clip = `${id}-kept`;
  return (
    <figure
      className="crop-guide"
      role="img"
      aria-label={`Drawing of a whole person: the red line ${p.now} is where the edge is now; the dashed line ${STOP_WORDS[goodLine(issue)]} is where to stop.`}
    >
      <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} aria-hidden="true">
        <defs><clipPath id={clip}><rect {...kept} /></clipPath></defs>
        <g transform={mirror ? `matrix(-1 0 0 1 ${width} 0)` : undefined}>
          <g className="left-out">{figure}</g>
          <g className="in-photo" clipPath={`url(#${clip})`}>{figure}</g>
          {lines}
          {arrow}
        </g>
        {labels.map((l) => (
          <text key={l.text} className={l.text === 'Now' ? 'now' : 'stop-label'} x={f(l.x)} y={f(l.y)} textAnchor={l.anchor}>{l.text}</text>
        ))}
      </svg>
    </figure>
  );
}
