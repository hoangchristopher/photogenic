// Small UI pieces ported from PhotoGENicImport web/v2/main.jsx (Glyph, Instruction, SubjectTip,
// ImportButton), reshaped for the photo-first Shoot screen (docs/design/canvas, R-* boards). Sheets use
// this app's overlay pattern instead of <dialog>.
import type { ReactNode } from 'react';
import type { Gear } from '../shared/style-profile';
import { GuidanceMap } from './GuidanceMap';
import { isLeveling, sceneFacts, subjectTip, type Direction, type Guidance, type LookVerdict } from './guidance';

const SHAPES: Record<string, ReactNode> = {
  photo: <><rect x="3.5" y="5" width="17" height="14" rx="3" /><circle cx="9" cy="10" r="1.6" /><path d="m4.5 17.5 4.5-4.5 3.5 3 3-3.5 4 5" /></>,
  settings: <><path d="M4 6h7m4 0h5M4 12h2m4 0h10M4 18h10m4 0h2" /><circle cx="13" cy="6" r="2" /><circle cx="8" cy="12" r="2" /><circle cx="16" cy="18" r="2" /></>,
  camera: <><path d="M3.5 8.5h3.5l1.7-2.5h6.6L17 8.5h3.5v10h-17Z" /><circle cx="12" cy="13.2" r="3.4" /></>,
  alert: <><path d="M12 4.5 20.5 19h-17Z" /><path d="M12 10v4M12 16.6v.2" /></>,
  light: <><circle cx="12" cy="12" r="4" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" /></>,
  distance: <><path d="M3.5 12h17M7 8.5 3.5 12 7 15.5M17 8.5l3.5 3.5-3.5 3.5" /></>,
  person: <><circle cx="12" cy="7.5" r="3.5" /><path d="M5 20c0-4 3-6.5 7-6.5s7 2.5 7 6.5" /></>,
  back: <path d="M15 5l-7 7 7 7" />,
  gear: <><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 16v-5M12 8h.01" /></>,
  'eye-off': <><path d="M10.73 5.08A10.7 10.7 0 0 1 21.94 11.65a1 1 0 0 1 0 .7 10.7 10.7 0 0 1-1.44 2.49" /><path d="M14.08 14.16a3 3 0 0 1-4.24-4.24" /><path d="M17.48 17.5A10.75 10.75 0 0 1 2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 4.45-5.14" /><path d="m2 2 20 20" /></>,
  eye: <><path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0" /><circle cx="12" cy="12" r="3" /></>,
  map: <><path d="M14.1 5.55a2 2 0 0 0 1.8 0l3.65-1.83A1 1 0 0 1 21 4.62v12.76a1 1 0 0 1-.55.9l-4.55 2.27a2 2 0 0 1-1.8 0l-4.2-2.1a2 2 0 0 0-1.8 0l-3.65 1.83A1 1 0 0 1 3 19.38V6.62a1 1 0 0 1 .55-.9l4.55-2.27a2 2 0 0 1 1.8 0z" /><path d="M15 5.76v15M9 3.24v15" /></>,
};

export function Glyph({ name }: { name: keyof typeof SHAPES }) {
  return <svg className="glyph" viewBox="0 0 24 24" aria-hidden="true">{SHAPES[name]}</svg>;
}

/** `aside`: a drawing beside the move and its reason (the crop guide). */
export function Instruction({ tag, title, text, tone, extra, children, footer, aside }: {
  tag?: ReactNode; title: string; text?: string; tone?: 'alert'; extra?: ReactNode; children?: ReactNode; footer?: ReactNode; aside?: ReactNode;
}) {
  const words = <>
    <h1>{tone === 'alert' && <Glyph name="alert" />}<span>{title}</span></h1>
    {text && <p className="reason">{text}</p>}
  </>;
  return (
    <div className={`instruction${tone ? ` ${tone}` : ''}`} aria-live="polite">
      {tag && <div className="tag-row">{tag}</div>}
      {aside ? <div className="instruction-body"><div className="instruction-words">{words}</div>{aside}</div> : words}
      {extra}
      {children && <div className="actions">{children}</div>}
      {footer && <div className="instruction-footer">{footer}</div>}
    </div>
  );
}

/** Where this advice comes from: the coach (AI), or a measurement made on the phone. */
export function MeasuredTag() {
  return <span className="measured-tag">Measured</span>;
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

// The map adds only what is outside the frame (where the light comes from, the space to step into), so it
// stays behind Show Map. Closer is straight ahead, leveling is a turn on the spot, and hold is no move.
export const hasMap = (g: Guidance) => !isLeveling(g) && !(['hold', 'closer'] as Direction[]).includes(g.direction);

export function MapPanel({ guidance, tag, onHide }: { guidance: Guidance; tag: ReactNode; onHide: () => void }) {
  const facts = sceneFacts(guidance);
  const side = ['lower', 'raise', 'tilt_up', 'tilt_down'].includes(guidance.direction);
  return (
    <section className="map-panel" aria-label="How to get there">
      <div className="map-panel-head">
        <h2>How to get there</h2>
        <button type="button" className="button secondary" onClick={onHide}><Glyph name="map" />Hide Map</button>
      </div>
      <div className="map-panel-tag">{tag}<span>{side ? 'Side' : 'Top'} view, estimated</span></div>
      <div className="map-area"><GuidanceMap guidance={guidance} /></div>
      {facts.length > 0 && (
        <ul className="scene-facts" aria-label="Scene, estimated from your last shot">
          {facts.map((f) => <li key={f.text} className={`is-${f.kind}`}><Glyph name={f.kind} />{f.text}</li>)}
        </ul>
      )}
    </section>
  );
}

export function photoLabel(gear: Gear | null | undefined): string {
  return gear?.kind === 'phone' ? 'Take Photo' : gear?.kind === 'camera' ? 'Import Photo' : 'Add Photo';
}

// A label-wrapped file input: works from inside sheets and from the keyboard. Phones open the camera.
export function PhotoButton({ label, gear, onFile, variant = 'prominent', disabled = false, icon = false }: {
  label: string; gear: Gear | null | undefined; onFile: (file: File) => void; variant?: 'prominent' | 'secondary' | 'tool'; disabled?: boolean; icon?: boolean;
}) {
  return (
    <label className={`button ${variant}${disabled ? ' is-disabled' : ''}`}>
      {icon && <Glyph name="camera" />}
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
          <button type="button" className="btn-secondary min-h-11" onClick={onClose}>Done</button>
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
              {i.showing ? <><span aria-hidden="true">✓</span> {i.name} <span className="visually-hidden">showing</span></> : <>Not yet: {i.name}</>}
            </li>
          ))}
        </ul>
      )}
      {verdict.note && <p className="look-note">{verdict.note}</p>}
    </div>
  );
}

export const LOOK_EXPLAINER = 'The coach compares your shots to the style you chose, not to a ‘right’ photo. If you like a shot, it’s a keeper.';
