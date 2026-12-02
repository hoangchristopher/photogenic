// Ported from PhotoGENicImport web/v2/LevelGuidance.jsx.
// Leveling is a turn of the camera, not a move, so it gets its own drawing: the horizon as it sits in
// the shot, the level line to match, and which way to turn, seen from behind the camera. The tilt is
// drawn larger than it is so it reads at a glance.
import { useId } from 'react';
import { levelTurn, type Guidance } from './guidance';

export function LevelGuidance({ guidance, view }: { guidance: Guidance; view: 'map' | 'easy' }) {
  const clip = useId();
  const turn = levelTurn(guidance);
  const label = turn ? `${turn.text} Estimated from your last shot.` : 'Line up the horizon with your camera’s level.';
  // The arrows are drawn clockwise; mirror them for counterclockwise.
  const mirror = (width: number) => (turn && !turn.clockwise ? `translate(${width} 0) scale(-1 1)` : undefined);

  if (view === 'easy') {
    return (
      <div className="easy" role="img" aria-label={label}>
        <svg viewBox="0 0 100 100" aria-hidden="true">
          {turn ? (
            <>
              <g transform={mirror(100)}><path d="M21.8 39.7A30 30 0 0 1 78.2 39.7" /><path d="M81.8 26.2 78.2 39.7 66.7 31.7" /></g>
              <path d="M18 70H82" />
            </>
          ) : (
            <><rect x="18" y="38" width="64" height="24" rx="12" /><circle cx="50" cy="50" r="5" /></>
          )}
        </svg>
        {turn && <span className="amount" aria-hidden="true">{turn.amount}</span>}
      </div>
    );
  }

  const horizon = guidance.checks?.horizon;
  const drawn = horizon ? Math.min(18, Math.max(6, horizon.angle * 2)) : 0;
  return (
    <div className="level" role="img" aria-label={label}>
      <svg viewBox="0 0 240 136" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <defs><clipPath id={clip}><rect x="40" y="24" width="160" height="104" rx="10" /></clipPath></defs>
        <rect className="frame" x="40" y="24" width="160" height="104" rx="10" />
        <g clipPath={`url(#${clip})`}>
          <path className="target" d="M40 76H200" />
          {turn && <path className="tilted" d="M20 76H220" transform={`rotate(${turn.clockwise ? drawn : -drawn} 120 76)`} />}
        </g>
        {turn && (
          <g className="turn" transform={mirror(240)}>
            <path d="M90.4 12.6A70 70 0 0 1 149.6 12.6" /><path d="M144.6 3.9 149.6 12.6 139.7 14.3" />
          </g>
        )}
      </svg>
      <p className="level-key" aria-hidden="true">
        {turn && <span className="key-tilted">Your horizon</span>}
        <span className="key-level">Level</span>
        {turn && <span className="key-turn">{turn.short}</span>}
      </p>
    </div>
  );
}
