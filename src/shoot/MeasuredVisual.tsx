// The shot itself, with what the phone measured marked on it: the face that missed focus and where focus
// landed instead, the upright edges that lean, or the frame edge that cuts the person at a joint. These
// are measured, not estimated, so they're drawn on the photo rather than on the diagram. A good shot gets
// the same photo with what passed marked instead.
import { cropLabel, passedChecks, type Measured, type MeasuredFix } from './measure';
import type { Rect } from './sharpness';
import type { Segment } from './tilt';

const pct = (v: number) => `${+(v * 100).toFixed(2)}%`;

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

// Placed by its center, so a small face far away still gets a box big enough to see.
function FaceMark({ head, m, good = false }: { head: Rect; m: Measured; good?: boolean }) {
  return (
    <span
      className={`mark face${good ? ' is-good' : ''}`}
      style={{ left: pct((head.x + head.w / 2) / m.width), top: pct((head.y + head.h / 2) / m.height), ['--w' as string]: pct(head.w / m.width), ['--h' as string]: pct(head.h / m.height) }}
    />
  );
}

export function MeasuredVisual({ url, measured: m, fix }: { url: string; measured: Measured; fix: MeasuredFix }) {
  const ratio = m.width / m.height;
  const head = fix.kind === 'focus' ? m.head : null;
  const sharpest = fix.kind === 'focus' ? m.sharpness.sharpest : null;
  const crop = fix.kind === 'crop' ? m.crop[0] : null;
  const lean = fix.kind === 'level' && m.tilt ? leaningLines(m.tilt.lines, ratio) : null;
  const turn = fix.kind === 'level' ? fix.turn : null;
  return (
    <div className="measured">
      <div className="measured-photo" style={{ ['--ratio' as string]: ratio }}>
        <img src={url} alt="Your last shot" />
        {head && <FaceMark head={head} m={m} />}
        {sharpest && <span className="mark spot" style={{ left: pct(sharpest.x), top: pct(sharpest.y) }} />}
        {crop && <span className={`mark cut is-${crop.edge}`} />}
        {crop && <span className="mark joint" style={{ left: pct(crop.at.x), top: pct(crop.at.y) }} />}
        {lean && (
          <svg className="mark lean" viewBox={`0 0 ${ratio * 100} 100`} preserveAspectRatio="none" aria-hidden="true">
            {lean.map((l) => (
              <g key={l.key}>
                <line className="upright" x1={l.upright} y1={0} x2={l.upright} y2={100} />
                <line className="leaning" x1={l.top} y1={0} x2={l.bottom} y2={100} />
              </g>
            ))}
          </svg>
        )}
      </div>
      <p className="measured-key">
        <span className="key-measured">Measured</span>
        {head && <span className="key-face">Face: soft</span>}
        {sharpest && <span className="key-spot">Sharpest spot</span>}
        {crop && <span className="key-cut">{cropLabel(crop)}</span>}
        {fix.kind === 'sharper' && <span>Nothing is fully sharp</span>}
        {lean && <span className="key-leaning">Your edges</span>}
        {lean && <span className="key-upright">Upright</span>}
        {turn && <span className="key-turn">Turn {turn}</span>}
      </p>
    </div>
  );
}

/**
 * A shot that has the user's look: the photo, with what the phone measured as fine marked on it, so "good"
 * comes with evidence and not only the coach's word. Checks that couldn't be measured are left out, not
 * claimed. Without any measurement it's just the photo.
 */
export function GoodVisual({ url, measured: m }: { url: string; measured: Measured | null }) {
  const passed = passedChecks(m);
  const ratio = m ? m.width / m.height : null;
  // Upright edges are drawn where they are, not across the photo: nothing to compare them with.
  const upright = m && ratio && passed.level && m.tilt ? twoPlaces(m.tilt.lines) : null;
  const any = passed.face || passed.sharp || passed.level || passed.framing;
  if (!m || !ratio) {
    return <div className="measured is-good"><img className="plain" src={url} alt="Your last shot" /></div>;
  }
  return (
    <div className="measured is-good">
      <div className="measured-photo" style={{ ['--ratio' as string]: ratio }}>
        <img src={url} alt="Your last shot" />
        {passed.face && m.head && <FaceMark head={m.head} m={m} good />}
        {passed.sharp && m.sharpness.sharpest && <span className="mark spot" style={{ left: pct(m.sharpness.sharpest.x), top: pct(m.sharpness.sharpest.y) }} />}
        {upright && (
          <svg className="mark lean" viewBox={`0 0 ${ratio * 100} 100`} preserveAspectRatio="none" aria-hidden="true">
            {upright.map((l) => <line key={`${l.x1},${l.y1}`} className="straight" x1={l.x1 * ratio * 100} y1={l.y1 * 100} x2={l.x2 * ratio * 100} y2={l.y2 * 100} />)}
          </svg>
        )}
      </div>
      {any && (
        <ul className="measured-key" aria-label="Measured on this shot">
          <li className="key-measured">Measured</li>
          {passed.face && <li className="key-face is-good">Face: sharp</li>}
          {passed.sharp && <li className="key-spot">Sharp</li>}
          {passed.level && <li className="key-straight">Level</li>}
          {passed.framing && <li className="key-check">No joint cut</li>}
        </ul>
      )}
    </div>
  );
}
