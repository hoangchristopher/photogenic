// Small UI pieces ported from PhotoGENicImport web/v2/main.jsx (Glyph, Instruction, SubjectTip,
// Visual, ImportButton). Sheets use this app's overlay pattern instead of <dialog>.
import type { ReactNode } from 'react';
import type { Gear } from '../shared/style-profile';
import { EasyGuidance } from './EasyGuidance';
import { GuidanceMap } from './GuidanceMap';
import { isLeveling, moveAmount, sceneFacts, subjectTip, type Guidance, type LookVerdict } from './guidance';
import { LevelGuidance } from './LevelGuidance';

const SHAPES: Record<string, ReactNode> = {
  photo: <><rect x="3.5" y="5" width="17" height="14" rx="3" /><circle cx="9" cy="10" r="1.6" /><path d="m4.5 17.5 4.5-4.5 3.5 3 3-3.5 4 5" /></>,
  settings: <><path d="M4 6h7m4 0h5M4 12h2m4 0h10M4 18h10m4 0h2" /><circle cx="13" cy="6" r="2" /><circle cx="8" cy="12" r="2" /><circle cx="16" cy="18" r="2" /></>,
  camera: <><path d="M3.5 8.5h3.5l1.7-2.5h6.6L17 8.5h3.5v10h-17Z" /><circle cx="12" cy="13.2" r="3.4" /></>,
  alert: <><path d="M12 4.5 20.5 19h-17Z" /><path d="M12 10v4M12 16.6v.2" /></>,
  light: <><circle cx="12" cy="12" r="4" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" /></>,
  distance: <><path d="M3.5 12h17M7 8.5 3.5 12 7 15.5M17 8.5l3.5 3.5-3.5 3.5" /></>,
  person: <><circle cx="12" cy="7.5" r="3.5" /><path d="M5 20c0-4 3-6.5 7-6.5s7 2.5 7 6.5" /></>,
};

export function Glyph({ name }: { name: keyof typeof SHAPES }) {
  return <svg className="glyph" viewBox="0 0 24 24" aria-hidden="true">{SHAPES[name]}</svg>;
}

export function Instruction({ eyebrow, title, text, tone, extra, children }: {
  eyebrow?: ReactNode; title: string; text?: string; tone?: 'alert'; extra?: ReactNode; children?: ReactNode;
}) {
  return (
    <div className={`instruction${tone ? ` ${tone}` : ''}`} aria-live="polite">
      {eyebrow && <div className="eyebrow">{eyebrow}</div>}
      <h1>{tone === 'alert' && <Glyph name="alert" />}<span>{title}</span></h1>
      {text && <p className="reason">{text}</p>}
      {extra}
      {children && <div className="actions">{children}</div>}
    </div>
  );
}

export function SubjectTip({ guidance }: { guidance: Guidance }) {
  const tip = subjectTip(guidance);
  if (!tip) return null;
  return (
    <div className="subject-tip">
      <Glyph name="person" />
      <div>
        <p className="tip-label">Ask your subject</p>
        <p className="tip">{tip.say ? `“${tip.say}”` : tip.described}</p>
      </div>
    </div>
  );
}

export function Visual({ guidance, view, footer, measured }: { guidance: Guidance; view: 'map' | 'easy'; footer?: ReactNode; measured?: ReactNode }) {
  // Leveling is a turn on the spot, and a measured problem is shown on the photo itself, so the scene
  // estimates (distance, light) don't help there.
  const leveling = isLeveling(guidance);
  const facts = leveling || measured ? [] : sceneFacts(guidance);
  return (
    <figure className="visual scene">
      <div className="map-area">
        {measured ?? (leveling
          ? <LevelGuidance guidance={guidance} view={view} />
          : view === 'easy' ? <EasyGuidance direction={guidance.direction} amount={moveAmount(guidance)} /> : <GuidanceMap guidance={guidance} />)}
      </div>
      {facts.length > 0 && (
        <ul className="scene-facts" aria-label="Scene, estimated from your last shot">
          <li className="estimate">Estimated</li>
          {facts.map((f) => <li key={f.text} className={`is-${f.kind}`}><Glyph name={f.kind} />{f.text}</li>)}
        </ul>
      )}
      {footer}
    </figure>
  );
}

export function photoLabel(gear: Gear | null | undefined): string {
  return gear?.kind === 'phone' ? 'Take Photo' : gear?.kind === 'camera' ? 'Import Photo' : 'Add Photo';
}

// A label-wrapped file input: works from inside sheets and from the keyboard. Phones open the camera.
export function PhotoButton({ label, gear, onFile, variant = 'prominent', disabled = false }: {
  label: string; gear: Gear | null | undefined; onFile: (file: File) => void; variant?: 'prominent' | 'secondary' | 'tool'; disabled?: boolean;
}) {
  return (
    <label className={`button ${variant}${disabled ? ' is-disabled' : ''}`}>
      {label}
      <input
        className="visually-hidden"
        type="file"
        accept="image/*"
        aria-label={label}
        {...(gear?.kind === 'phone' ? { capture: 'environment' as const } : {})}
        disabled={disabled}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onFile(file);
        }}
      />
    </label>
  );
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-20 flex items-end justify-center bg-black/30" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="max-h-[90dvh] w-full max-w-2xl overflow-auto rounded-t-3xl bg-surface p-5">
        <header className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold">{title}</h2>
          <button type="button" className="btn-secondary min-h-10" onClick={onClose}>Done</button>
        </header>
        {children}
      </div>
    </div>
  );
}

// The shot compared with the user's own chosen style: what shows, what doesn't yet. Deliberately no
// pass/fail marks: "not showing yet" is information, not a grade.
export function LookList({ verdict }: { verdict: LookVerdict }) {
  if (!verdict.items.length && !verdict.note) return null;
  return (
    <div className="look">
      {verdict.items.length > 0 && (
        <ul aria-label="Your look in this shot">
          {verdict.items.map((i) => (
            <li key={i.id} className={i.showing ? 'is-showing' : undefined}>
              <span aria-hidden="true">{i.showing ? '✓' : '·'}</span> {i.name}{' '}
              <span className="visually-hidden">{i.showing ? 'showing' : 'not showing yet'}</span>
            </li>
          ))}
        </ul>
      )}
      {verdict.note && <p className="look-note">{verdict.note}</p>}
    </div>
  );
}

export const LOOK_EXPLAINER = 'The coach compares your shots to the style you chose, not to a ‘right’ photo. If you like a shot, it’s a keeper.';
