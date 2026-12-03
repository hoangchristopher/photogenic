// The on-site coach, ported from PhotoGENicImport web/v2/main.jsx. One photo in, one suggested
// move out. The style comes from the saved session; calls go through src/lib/openrouter.ts.
import { useEffect, useRef, useState } from 'react';
import { defaultConcepts } from '../lib/level';
import type { StyleProfile } from '../shared/style-profile';
import { AiTag } from '../components/AiTag';
import { CostBadge } from '../components/CostBadge';
import { openSettings } from '../lib/events';
import { money, secs } from '../lib/format';
import { ApiError } from '../lib/openrouter';
import { navigate } from '../lib/router';
import { coachPhoto, hashFile, PhotoOpenError } from '../shoot/coach';
import { readCameraSettings, settingsSummary, type CameraSettings } from '../shoot/exif';
import { lookVerdict, TITLES, type Guidance } from '../shoot/guidance';
import { Glyph, Instruction, LOOK_EXPLAINER, LookList, PhotoButton, photoLabel, Sheet, SubjectTip, Visual } from '../shoot/parts';
import '../shoot/shoot.css';
import { useSession } from '../state/session';
import type { CallMeta } from '../types';

const VIEW_KEY = 'photogenic-shoot-view';
const AUTO_KEY = 'photogenic-shoot-auto';
const LOOK_NOTE_KEY = 'photogenic-shoot-look-note';
const offKey = (profileId: string) => `photogenic-shoot-off:${profileId}`;
const TRY_AGAIN = 'Try again (may cost another request)';

interface Shot { id: string; file: File; url: string; settings: CameraSettings }
type Record_ = { status: 'done'; guidance: Guidance; meta: CallMeta } | { status: 'uncertain' };
interface Problem { title: string; text: string; action: 'settings' | 'credit' | 'retry' | 'retry-cost' | null }

// Memory-only: survives leaving and re-entering the screen, never persisted. Keyed by photo + style +
// switched-off themes, so the same photo coached toward a different style is asked again.
const coached = new Map<string, Record_>();
// Photos the user marked "I like this one" (their call overrules the coach).
const liked = new Set<string>();
export const resetCoachedForTests = () => { coached.clear(); liked.clear(); };

const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* optional preference */ } };

function problemFor(err: unknown): { problem: Problem; uncertain: boolean } {
  if (err instanceof PhotoOpenError) return { problem: { title: 'Couldn’t use this photo.', text: err.message, action: null }, uncertain: false };
  if (err instanceof ApiError) {
    if (err.kind === 'nokey' || err.kind === 'auth') return { problem: { title: 'Your API key needs attention.', text: err.message, action: 'settings' }, uncertain: false };
    if (err.kind === 'model') return { problem: { title: 'The selected model is unavailable.', text: err.message, action: 'settings' }, uncertain: false };
    if (err.kind === 'credit') return { problem: { title: 'Out of credit.', text: err.message, action: 'credit' }, uncertain: false };
    if (err.kind === 'rate') return { problem: { title: 'Too many requests.', text: err.message, action: 'retry' }, uncertain: false };
    if (err.kind === 'parse') {
      console.warn('Coach reply could not be read:', err.raw);
      return { problem: { title: 'Couldn’t read the coach’s answer.', text: 'The AI replied in an unexpected format.', action: 'retry' }, uncertain: false };
    }
    if (err.kind === 'server') return { problem: { title: 'The coach couldn’t answer.', text: err.message, action: 'retry' }, uncertain: false };
    return { problem: { title: 'Couldn’t confirm the suggestion.', text: `${err.message} It wasn’t retried automatically, because it may already have cost a request.`, action: 'retry-cost' }, uncertain: true };
  }
  return { problem: { title: 'Couldn’t get a suggestion.', text: err instanceof Error ? err.message : String(err), action: 'retry' }, uncertain: false };
}

const quickProfile: StyleProfile = {
  version: 1, id: 'one-shot-v1', name: 'Clear subject and framing', createdAt: '',
  user: { level: 'beginner', concepts: defaultConcepts(), gear: null }, genreSettings: [],
  themes: [{ id: 'clear-subject', name: 'Clear subject', summary: 'Keep the intended subject easy to see.', lookFor: 'A distinct subject in the frame', adjustments: [] }],
};

export function Shoot({ quick = false }: { quick?: boolean }) {
  const { state } = useSession();
  const profile = quick ? quickProfile : state.profile;
  const gear = state.about?.gear ?? null;
  const [shot, setShot] = useState<Shot | null>(null);
  const [previous, setPrevious] = useState<Shot | null>(null);
  const [result, setResult] = useState<{ guidance: Guidance; meta: CallMeta } | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<null | 'shot' | 'settings' | 'compare'>(null);
  const [rotateDismissed, setRotateDismissed] = useState(false);
  const [view, setView] = useState<'map' | 'easy'>(() => (read(VIEW_KEY) === 'easy' ? 'easy' : 'map'));
  const [auto, setAuto] = useState(() => read(AUTO_KEY) !== 'off');
  const [off, setOff] = useState<string[]>(() => {
    try { return profile ? (JSON.parse(read(offKey(profile.id)) ?? '[]') as string[]) : []; } catch { return []; }
  });
  const [, setLikedTick] = useState(0);
  const [showLookNote, setShowLookNote] = useState(false);
  const busyRef = useRef(false);
  const holding = useRef(false);
  const currentId = useRef<string | null>(null);

  useEffect(() => write(VIEW_KEY, view), [view]);
  useEffect(() => write(AUTO_KEY, auto ? 'on' : 'off'), [auto]);
  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot.url); }, [shot]);

  useEffect(() => () => { if (previous) URL.revokeObjectURL(previous.url); }, [previous]);

  const activeThemes = profile ? profile.themes.filter((t) => !off.includes(t.id)) : [];
  const verdict = result ? lookVerdict(result.guidance, activeThemes) : null;

  // The one-time explainer appears with the first look checklist, and never again.
  useEffect(() => {
    if (verdict && verdict.items.length && read(LOOK_NOTE_KEY) !== 'seen') {
      write(LOOK_NOTE_KEY, 'seen');
      setShowLookNote(true);
    }
  }, [verdict]);

  if (!profile) return null;
  const keyFor = (id: string, excludedThemes = off) => `${id}|${profile.id}|${[...excludedThemes].sort().join(',')}`;

  function toggleTheme(id: string) {
    if (!profile) return;
    const next = off.includes(id) ? off.filter((x) => x !== id) : [...off, id];
    setOff(next);
    if (shot && result) {
      const known = coached.get(keyFor(shot.id, next));
      setResult(known?.status === 'done' ? { guidance: known.guidance, meta: known.meta } : null);
      if (known?.status === 'uncertain') {
        setProblem({ title: 'This shot’s last suggestion wasn’t confirmed.', text: 'It wasn’t sent again automatically.', action: 'retry-cost' });
      }
    }
    write(offKey(profile.id), JSON.stringify(next));
  }
  async function coach(next: Shot) {
    if (!profile) return;
    if (busyRef.current && !holding.current) return;
    busyRef.current = true;
    setBusy(true);
    setProblem(null);
    setResult(null);
    try {
      const done = await coachPhoto(next.file, next.settings, { ...profile, themes: activeThemes });
      coached.set(keyFor(next.id), { status: 'done', ...done });
      if (next.id === currentId.current) setResult(done);
    } catch (err) {
      const { problem: p, uncertain } = problemFor(err);
      if (uncertain) coached.set(keyFor(next.id), { status: 'uncertain' });
      else coached.delete(keyFor(next.id));
      if (next.id === currentId.current) setProblem(p);
    } finally {
      if (!holding.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  async function addShot(file: File) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setSheet(null);
    setOpening(file.name);
    try {
      let next: Shot;
      try {
        const [id, settings] = await Promise.all([hashFile(file), readCameraSettings(file)]);
        next = { id, file, url: URL.createObjectURL(file), settings };
      } catch (err) {
        // Keep the previous photo on screen (spec 5); no Retry, it would coach the old shot.
        setResult(null);
        setProblem({ ...problemFor(err).problem, text: shot ? `Could not open ${file.name}. Showing your previous shot, ${shot.file.name}.` : problemFor(err).problem.text, action: null });
        return;
      }
      currentId.current = next.id;
      if (shot && shot.id !== next.id) setPrevious({ ...shot, url: URL.createObjectURL(shot.file) });
      setShot(next);
      setOpening(null);
      setResult(null);
      setProblem(null);
      setShowLookNote(false);
      const known = coached.get(keyFor(next.id));
      if (known?.status === 'done') setResult({ guidance: known.guidance, meta: known.meta });
      else if (known?.status === 'uncertain') setProblem({ title: 'This shot’s last suggestion wasn’t confirmed.', text: 'It wasn’t sent again automatically.', action: 'retry-cost' });
      else if (auto) {
        holding.current = true;
        try { await coach(next); } finally { holding.current = false; }
      }
    } finally {
      setOpening(null);
      busyRef.current = false;
      setBusy(false);
    }
  }

  const label = photoLabel(gear);
  let stage;
  const isLiked = shot ? liked.has(shot.id) : false;
  if (opening !== null) {
    stage = <div className="empty-state" role="status"><h1>Opening your photo…</h1><p>{opening}</p></div>;
  } else if (result && !busy && shot) {
    const g = result.guidance;
    // Calm layout when the shot has the user's look, or they said they like it: the move becomes optional.
    const calm = isLiked || !!verdict?.hasLook;
    const look = verdict && <LookList verdict={verdict} />;
    const optional = g.direction !== 'hold' && (
      <p className="optional">Want to try one more? <strong>{TITLES[g.direction]}</strong> {g.reason}</p>
    );
    stage = (
      <div className="stage-grid">
        <Instruction
          eyebrow={
            <span className="eyebrow-row">
              <AiTag />
              {!isLiked && (
                <button type="button" className="like" onClick={() => { liked.add(shot.id); setLikedTick((n) => n + 1); }}>I like this one</button>
              )}
            </span>
          }
          title={isLiked ? 'Your call, and it counts.' : calm ? 'This one has your look.' : TITLES[g.direction]}
          text={calm ? undefined : g.reason}
          extra={<>{look}{calm && optional}</>}
        />
        {/* The diagram column gives up space for the tip and the one-time note, so the left side fits. */}
        <Visual guidance={g} view={view} footer={<>
          {!calm && <SubjectTip guidance={g} />}
          {showLookNote && <p className="look-explainer">{LOOK_EXPLAINER}</p>}
        </>} />
      </div>
    );
  } else if (shot) {
    let instruction;
    if (problem) {
      instruction = (
        <Instruction tone="alert" title={problem.title} text={problem.text}>
          {problem.action === 'settings' && <button type="button" className="button secondary" onClick={openSettings}>Open settings</button>}
          {(problem.action === 'settings' || problem.action === 'credit') && <button type="button" className="button prominent" onClick={() => void coach(shot)}>Get Guidance</button>}
          {problem.action === 'retry' && <button type="button" className="button secondary" onClick={() => void coach(shot)}>Try again</button>}
          {problem.action === 'retry-cost' && <button type="button" className="button secondary" onClick={() => void coach(shot)}>{TRY_AGAIN}</button>}
        </Instruction>
      );
    } else if (busy) {
      instruction = <Instruction title="Looking at your shot…" text="Checking composition and light against your style." />;
    } else {
      instruction = (
        <Instruction title="Shot added." text="Get one move for the next shot.">
          <button type="button" className="button prominent" onClick={() => void coach(shot)}>Get Guidance</button>
        </Instruction>
      );
    }
    stage = (
      <div className="stage-grid">
        {instruction}
        <figure className={`visual shot${busy ? ' is-busy' : ''}`}><img key={shot.url} src={shot.url} alt="Your last shot" /></figure>
      </div>
    );
  } else {
    stage = (
      <div className="empty-state" aria-live="polite">
        <Glyph name="camera" />
        <h1>Take your first shot.</h1>
        <p>Then add it here. The coach suggests one move for the next shot.</p>
        {problem && <p role="alert" className="reason"><strong>{problem.title}</strong> {problem.text}</p>}
        <p className="style-note">Coaching toward <strong>{profile.name}</strong>.</p>
        <PhotoButton label={label} gear={gear} onFile={(f) => void addShot(f)} disabled={busy} />
      </div>
    );
  }

  return (
    <div className="shoot">
      {/* The stage is a size container, so it needs a sized parent: this grid cell. */}
      <div className="shoot-body">
        {!rotateDismissed && (
          <p className="rotate-note">
            <span>Turn your phone sideways for the best view.</span>
            <button type="button" className="font-semibold" onClick={() => setRotateDismissed(true)}>Dismiss</button>
          </p>
        )}
        <section className="stage" aria-label="Next-shot coaching">{stage}</section>
      </div>
      <nav className="toolbar" aria-label="Controls">
        <div className="tool-group start">
          <button type="button" className="tool round" aria-label="Back" onClick={() => navigate(quick ? '/' : '/saved')}><span aria-hidden="true">←</span></button>
          <button type="button" className="tool" disabled={opening !== null} onClick={() => setSheet('shot')}><Glyph name="photo" /><span>Last Shot</span></button>
        </div>
        {result && !busy ? (
          <div className="segmented" role="group" aria-label="Guidance view">
            {(['map', 'easy'] as const).map((v) => (
              <button type="button" key={v} aria-pressed={view === v} onClick={() => setView(v)}>{v === 'map' ? 'Map' : 'Easy'}</button>
            ))}
          </div>
        ) : <span />}
        <div className="tool-group">
          {shot && <PhotoButton label="Next Shot" gear={gear} variant="tool" onFile={(f) => void addShot(f)} disabled={busy} />}
          <CostBadge placement="above" />
          <button type="button" className="tool round" aria-label="Shoot settings" onClick={() => setSheet('settings')}><Glyph name="settings" /></button>
        </div>
      </nav>

      {sheet === 'shot' && (
        <Sheet title="Last Shot" onClose={() => setSheet(null)}>
          {shot ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div><img key={shot.url} src={shot.url} alt="Your last shot" className="w-full rounded-xl" />
                <p className="break-all">{shot.file.name}</p>
                {previous && <button className="btn-secondary" onClick={() => setSheet('compare')}>Compare last two shots</button>}</div>
              <div className="space-y-2 text-sm">
                <p className="eyebrow">{result ? <AiTag /> : busy ? 'Looking at it…' : 'Not coached yet'}</p>
                <h3 className="text-lg font-bold">{result ? (isLiked ? 'Your call, and it counts.' : verdict?.hasLook ? 'This one has your look.' : TITLES[result.guidance.direction]) : 'No suggestion yet.'}</h3>
                {result && <p>{verdict?.hasLook || isLiked ? `Optional: ${TITLES[result.guidance.direction]} ` : ''}{result.guidance.reason}</p>}
                {verdict && <LookList verdict={verdict} />}
                {result && <p className="hint">Written by AI ({result.meta.model.split('/').pop()}) · {secs(result.meta.ms)} · {money(result.meta.cost)}. It can be wrong.</p>}
                {settingsSummary(shot.settings) && <p className="text-muted">{settingsSummary(shot.settings)}{shot.settings.Lens || shot.settings.Camera ? ` · ${shot.settings.Lens || shot.settings.Camera}` : ''}</p>}
                {!result && !busy && (!problem || problem.action === 'settings' || problem.action === 'credit') && (
                  <button type="button" className="button prominent" onClick={() => { setSheet(null); void coach(shot); }}>Get Guidance</button>
                )}
                {result && <p className="hint">{LOOK_EXPLAINER}</p>}
                <p className="hint">The original stays on this phone. Coaching sends a smaller copy and its camera settings, never its location.</p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted">No shots yet. Add the photo you just took.</p>
          )}
        </Sheet>
      )}

      {sheet === 'compare' && previous && shot && <Sheet title="Compare last two shots" onClose={() => setSheet(null)}>
        <div className="grid grid-cols-2 gap-2">{[previous, shot].map((item, index) => <figure key={item.id}>
          <img src={item.url} alt={index ? 'Current shot' : 'Previous shot'} className="w-full object-contain" />
          <figcaption className="break-all">{index ? 'Current' : 'Previous'} · {item.file.name}{liked.has(item.id) && ' · Liked'}</figcaption>
        </figure>)}</div>
      </Sheet>}
      {sheet === 'settings' && (
        <Sheet title="Shoot settings" onClose={() => setSheet(null)}>
          <label className="flex items-center justify-between gap-3 py-2 text-sm font-semibold">
            Coach After Every Shot
            <input type="checkbox" role="switch" className="h-5 w-5 accent-accent-ink" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
          </label>
          <p className="hint">{auto ? 'Each new shot is sent for one suggestion. Each one is a paid request.' : 'Tap Get Guidance when you want a suggestion.'}</p>
          <h3 className="mt-4 text-sm font-semibold">Your style: {profile.name}</h3>
          <fieldset className="mt-1 space-y-1 text-sm">
            <legend className="hint">Themes for now: turned-off themes aren’t coached or checked. Turn them back on anytime.</legend>
            {profile.themes.map((t) => (
              <label key={t.id} className="flex items-center gap-2">
                <input type="checkbox" className="h-4 w-4 accent-accent-ink" checked={!off.includes(t.id)} disabled={busy} onChange={() => toggleTheme(t.id)} />
                {t.name}
              </label>
            ))}
          </fieldset>
          {profile.goal && <p className="hint">Your goal: “{profile.goal}”</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={() => navigate(quick ? '/' : '/confirm')}>{quick ? 'Plan a style' : 'Edit style'}</button>
            <button type="button" className="btn-secondary" onClick={() => { setSheet(null); openSettings(); }}>Key &amp; model</button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
