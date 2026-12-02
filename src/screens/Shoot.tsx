// The on-site coach, ported from PhotoGENicImport web/v2/main.jsx. One photo in, one suggested
// move out. The style comes from the saved session; calls go through src/lib/openrouter.ts.
import { useEffect, useRef, useState } from 'react';
import { AiTag } from '../components/AiTag';
import { CostBadge } from '../components/CostBadge';
import { openSettings } from '../lib/events';
import { money, secs } from '../lib/format';
import { ApiError } from '../lib/openrouter';
import { navigate } from '../lib/router';
import { coachPhoto, hashFile, PhotoOpenError } from '../shoot/coach';
import { readCameraSettings, settingsSummary, type CameraSettings } from '../shoot/exif';
import { exposureSummary } from '../shoot/exposure';
import { instructionText, instructionTitle, isLeveling, lookVerdict, type Guidance } from '../shoot/guidance';
import { FOCUS_KEY, FRAMING_KEY, LEVEL_KEY, measuredFix, measureShot, withMeasuredLevel, type Measured } from '../shoot/measure';
import { GoodVisual, MeasuredVisual } from '../shoot/MeasuredVisual';
import { Glyph, Instruction, LOOK_EXPLAINER, LookList, PhotoButton, photoLabel, Sheet, SubjectTip, Visual } from '../shoot/parts';
import { preloadPose } from '../shoot/pose';
import '../shoot/shoot.css';
import { useSession } from '../state/session';
import type { CallMeta } from '../types';

const VIEW_KEY = 'photogenic-shoot-view';
const AUTO_KEY = 'photogenic-shoot-auto';
const LOOK_NOTE_KEY = 'photogenic-shoot-look-note';
const offKey = (profileId: string) => `photogenic-shoot-off:${profileId}`;
const TRY_AGAIN = 'Try again (may cost another request)';

interface Shot { id: string; file: File; url: string; settings: CameraSettings; measured: Measured | null }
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
    if (err.kind === 'nokey' || err.kind === 'auth') return { problem: { title: 'Your OpenRouter key needs attention.', text: err.message, action: 'settings' }, uncertain: false };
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

export function Shoot() {
  const { state } = useSession();
  const profile = state.profile;
  const gear = state.about?.gear ?? null;
  const [shot, setShot] = useState<Shot | null>(null);
  const [result, setResult] = useState<{ guidance: Guidance; meta: CallMeta } | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<null | 'shot' | 'settings'>(null);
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
  // Fetch the person finder while the user lines up the first shot, so that shot doesn't wait for it.
  useEffect(() => preloadPose(), []);

  const activeThemes = profile ? profile.themes.filter((t) => !off.includes(t.id)) : [];
  // The coach's answer, with its level check replaced by the phone's measurement when there is one.
  const guidance = result ? withMeasuredLevel(result.guidance, shot?.measured ?? null) : null;
  const verdict = guidance ? lookVerdict(guidance, activeThemes) : null;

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
    try {
      let next: Shot;
      try {
        // What the phone measured (brightness, focus at full size, framing) travels with the camera
        // settings as evidence for the coach.
        const [id, settings, measured] = await Promise.all([hashFile(file), readCameraSettings(file), measureShot(file)]);
        next = { id, file, url: URL.createObjectURL(file), settings: { ...settings, ...measured.settings }, measured: measured.measured };
      } catch (err) {
        // Keep the previous photo on screen (spec 5); no Retry, it would coach the old shot.
        setResult(null);
        setProblem({ ...problemFor(err).problem, action: null });
        return;
      }
      currentId.current = next.id;
      setShot(next);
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
      busyRef.current = false;
      setBusy(false);
    }
  }

  const label = photoLabel(gear);
  let stage;
  const isLiked = shot ? liked.has(shot.id) : false;
  // A problem the phone measured on the shot (missed focus, a tilted frame, an edge cutting the person at a joint).
  const fix = shot ? measuredFix(shot.measured, shot.settings) : null;
  // What to say first: a missed focus, then leveling, then a crop, then the coach's move.
  const first = guidance && fix && (fix.kind !== 'crop' || !isLeveling(guidance)) ? fix : null;
  // Calm when the shot has the user's look and nothing measured says otherwise, or they like it.
  const calm = isLiked || (!!verdict?.hasLook && !fix);
  const title = (g: Guidance) => (isLiked ? 'Your call, and it counts.' : calm ? 'This one has your look.' : first?.title ?? instructionTitle(g));
  // The photo itself takes the diagram's place: with what passed marked on a good shot, or with the
  // measured problem marked. Map and Easy only switch the diagram, so they go away with it.
  const photoView = !!shot && (calm ? <GoodVisual url={shot.url} measured={shot.measured} /> : first && shot.measured ? <MeasuredVisual url={shot.url} measured={shot.measured} fix={first} /> : null);
  if (result && guidance && !busy && shot) {
    const g = guidance;
    const look = verdict && <LookList verdict={verdict} />;
    const optional = first
      ? <p className="optional">Want to try one more? <strong>{first.title}</strong> {first.text}</p>
      : (g.direction !== 'hold' || isLeveling(g)) && <p className="optional">Want to try one more? <strong>{instructionTitle(g)}</strong> {instructionText(g)}</p>;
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
          title={title(g)}
          text={calm ? undefined : first?.text ?? instructionText(g)}
          extra={<>{look}{calm && optional}</>}
        />
        {/* The diagram column gives up space for the tip and the one-time note, so the left side fits. */}
        <Visual guidance={g} view={view} measured={photoView || undefined} footer={<>
          {!calm && !first && !isLeveling(g) && <SubjectTip guidance={g} />}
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
      instruction = <Instruction title="Looking at your shot…" text="Checking focus, exposure, level, and your themes." />;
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
        <figure className={`visual shot${busy ? ' is-busy' : ''}`}><img src={shot.url} alt="Your last shot" /></figure>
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
          <button type="button" className="tool round" aria-label="Back" onClick={() => navigate('/saved')}><span aria-hidden="true">←</span></button>
          <button type="button" className="tool" onClick={() => setSheet('shot')}><Glyph name="photo" /><span>Last Shot</span></button>
        </div>
        {result && !busy && !photoView ? (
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
              <img src={shot.url} alt="Your last shot" className="w-full rounded-xl" />
              <div className="space-y-2 text-sm">
                <p className="eyebrow">{result ? <AiTag /> : busy ? 'Looking at it…' : 'Not coached yet'}</p>
                <h3 className="text-lg font-bold">{guidance ? title(guidance) : 'No suggestion yet.'}</h3>
                {guidance && <p>{calm ? `Optional: ${first ? `${first.title} ${first.text}` : `${instructionTitle(guidance)} ${instructionText(guidance)}`}` : first?.text ?? instructionText(guidance)}</p>}
                {verdict && <LookList verdict={verdict} />}
                {result && <p className="hint">Written by AI ({result.meta.model.split('/').pop()}) · {secs(result.meta.ms)} · {money(result.meta.cost)}. It can be wrong.</p>}
                {settingsSummary(shot.settings) && <p className="text-muted">{settingsSummary(shot.settings)}{shot.settings.Lens || shot.settings.Camera ? ` · ${shot.settings.Lens || shot.settings.Camera}` : ''}</p>}
                {exposureSummary(shot.settings) && <p className="text-muted">Measured on this phone: {exposureSummary(shot.settings)}</p>}
                {shot.settings[FOCUS_KEY] && <p className="text-muted">Focus, checked at full size: {shot.settings[FOCUS_KEY]}</p>}
                {shot.settings[LEVEL_KEY] && <p className="text-muted">Level, measured from straight edges: {shot.settings[LEVEL_KEY]}</p>}
                {shot.settings[FRAMING_KEY] && <p className="text-muted">Framing: {shot.settings[FRAMING_KEY]}</p>}
                {!result && !busy && (!problem || problem.action === 'settings' || problem.action === 'credit') && (
                  <button type="button" className="button prominent" onClick={() => { setSheet(null); void coach(shot); }}>Get Guidance</button>
                )}
                {result && <p className="hint">{LOOK_EXPLAINER}</p>}
                <p className="hint">The original stays on this phone. Coaching sends a smaller copy, its camera settings and what was measured here (brightness, focus, level, framing), never its location.</p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted">No shots yet. Add the photo you just took.</p>
          )}
        </Sheet>
      )}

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
            <button type="button" className="btn-secondary" onClick={() => navigate('/confirm')}>Edit style</button>
            <button type="button" className="btn-secondary" onClick={() => { setSheet(null); openSettings(); }}>Key &amp; model</button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
