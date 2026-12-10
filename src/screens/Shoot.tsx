// The on-site coach, ported from PhotoGENicImport web/v2/main.jsx. One photo in, one suggested
// move out. The style comes from the saved session; calls go through src/lib/openrouter.ts.
// Photo-first (docs/design/canvas, R-* boards): once there is a shot it never leaves the screen, with
// what the app found drawn on it; the words sit beside it (phone sideways) or under it (phone upright).
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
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
import { exposureSummary } from '../shoot/exposure';
import { instructionText, instructionTitle, isLeveling, lookVerdict, type Guidance } from '../shoot/guidance';
import { DISTANCE_KEY, FOCUS_KEY, FRAMING_KEY, LEVEL_KEY, measuredFix, measureShot, withMeasuredLevel, type Measured } from '../shoot/measure';
import { CropGuide } from '../shoot/CropGuide';
import { addKeeper, loadKeepers, type Keeper } from '../shoot/keepers';
import { lastShot, liked, type Shot } from '../shoot/memory';
import { Glyph, hasMap, Instruction, LOOK_EXPLAINER, LookList, MapPanel, MeasuredTag, PhotoButton, photoLabel, Sheet, SubjectTip } from '../shoot/parts';
import { markList, ShotPhoto, type ShotMode } from '../shoot/PhotoMarks';
import { preloadPose } from '../shoot/pose';
import '../shoot/shoot.css';
import { useSession } from '../state/session';
import type { CallMeta } from '../types';

const AUTO_KEY = 'photogenic-shoot-auto';
const LOOK_NOTE_KEY = 'photogenic-shoot-look-note';
const offKey = (profileId: string) => `photogenic-shoot-off:${profileId}`;
const TRY_AGAIN = 'Try again (may cost another request)';

type Record_ = { status: 'done'; guidance: Guidance; meta: CallMeta } | { status: 'uncertain' };
interface Problem { title: string; text: string; action: 'settings' | 'credit' | 'retry' | 'retry-cost' | null }

// Memory-only: survives leaving and re-entering the screen, never persisted. Keyed by photo + style +
// switched-off themes, so the same photo coached toward a different style is asked again.
const coached = new Map<string, Record_>();
const coachedKey = (shotId: string, profileId: string, off: readonly string[]) => `${shotId}|${profileId}|${[...off].sort().join(',')}`;
export const resetCoachedForTests = () => { coached.clear(); liked.clear(); lastShot.current = null; };
// Coming back to this style's shoot: the shot that was on screen, with fresh object URLs.
const revive = (s: Shot): Shot => ({ ...s, url: URL.createObjectURL(s.file) });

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

// Taller than wide: the photo goes on top and the map opens as a sheet under it, not beside it.
function useTall(ref: RefObject<HTMLElement | null>): boolean {
  const [tall, setTall] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      setTall(width > 0 && height > width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return tall;
}

const quickProfile: StyleProfile = {
  version: 1, id: 'one-shot-v1', name: 'Clear subject and framing', createdAt: '',
  user: { level: 'beginner', concepts: defaultConcepts(), gear: null }, genreSettings: [],
  themes: [{ id: 'clear-subject', name: 'Clear subject', summary: 'Keep the intended subject easy to see.', lookFor: 'A distinct subject in the frame', adjustments: [] }],
};

export function Shoot({ quick = false }: { quick?: boolean }) {
  const { state } = useSession();
  const profile = quick ? quickProfile : state.profile;
  // The gear saved with the style first: a style picked from the home screen may come without About answers.
  const gear = profile?.user.gear ?? state.about?.gear ?? null;
  const [returning] = useState(() => (profile && lastShot.current?.profileId === profile.id ? lastShot.current : null));
  const [shot, setShot] = useState<Shot | null>(() => (returning ? revive(returning.shot) : null));
  const [previous, setPrevious] = useState<Shot | null>(() => (returning?.previous ? revive(returning.previous) : null));
  const [result, setResult] = useState<{ guidance: Guidance; meta: CallMeta } | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<null | 'shot' | 'settings' | 'compare'>(null);
  const [keepers, setKeepers] = useState<Keeper[]>([]);
  const [marksHidden, setMarksHidden] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [imageRatio, setImageRatio] = useState<number | null>(null);
  const [auto, setAuto] = useState(() => read(AUTO_KEY) !== 'off');
  const [off, setOff] = useState<string[]>(() => {
    try { return profile ? (JSON.parse(read(offKey(profile.id)) ?? '[]') as string[]) : []; } catch { return []; }
  });
  const [, setLikedTick] = useState(0);
  const [showLookNote, setShowLookNote] = useState(false);
  const busyRef = useRef(false);
  const holding = useRef(false);
  const currentId = useRef<string | null>(returning?.shot.id ?? null);
  const stageRef = useRef<HTMLElement>(null);
  const sheetDragFrom = useRef<number | null>(null);
  const tall = useTall(stageRef);

  useEffect(() => write(AUTO_KEY, auto ? 'on' : 'off'), [auto]);
  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot.url); }, [shot]);
  // A new shot or a new answer starts with the words, not a map left open from the last one.
  useEffect(() => setMapOpen(false), [shot, result]);
  useEffect(() => setImageRatio(null), [shot]);
  // Fetch the person finder while the user lines up the first shot, so that shot doesn't wait for it.
  useEffect(() => preloadPose(), []);

  useEffect(() => () => { if (previous) URL.revokeObjectURL(previous.url); }, [previous]);
  // Liked shots from earlier in this shoot, including before a reload.
  useEffect(() => {
    let live = true;
    void loadKeepers().then((kept) => {
      if (!live) return;
      kept.forEach((k) => liked.add(k.id));
      setKeepers(kept);
      setLikedTick((n) => n + 1);
    });
    return () => { live = false; };
  }, []);
  // Coming back: the advice for the shot on screen, from what the coach already answered (no new request).
  useEffect(() => {
    if (!shot || !profile) return;
    const known = coached.get(coachedKey(shot.id, profile.id, off));
    if (known?.status === 'done') setResult({ guidance: known.guidance, meta: known.meta });
    else if (known?.status === 'uncertain') setProblem({ title: 'This shot’s last suggestion wasn’t confirmed.', text: 'It wasn’t sent again automatically.', action: 'retry-cost' });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Remember the shot on screen for the next visit to this style's shoot.
  useEffect(() => {
    if (profile && shot) lastShot.current = { profileId: profile.id, shot, previous };
  }, [profile, shot, previous]);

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

  function like(s: Shot) {
    liked.add(s.id);
    setLikedTick((n) => n + 1);
    void addKeeper(s.id, s.file).then(loadKeepers).then(setKeepers);
  }
  const keyFor = (id: string, excludedThemes = off) => coachedKey(id, profile.id, excludedThemes);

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
        // What the phone measured (brightness, focus at full size, framing, distance) travels with the
        // camera settings as evidence for the coach. The distance needs the focal length, so EXIF comes first.
        const settings = await readCameraSettings(file);
        const [id, measured] = await Promise.all([hashFile(file), measureShot(file, settings)]);
        next = { id, file, url: URL.createObjectURL(file), settings: { ...settings, ...measured.settings }, measured: measured.measured };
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
  let mapSheet = null;
  const isLiked = shot ? liked.has(shot.id) : false;
  // A problem the phone measured on the shot (missed focus, a tilted frame, a face shot from too close, an
  // edge cutting the person at a joint).
  const fix = shot ? measuredFix(shot.measured, shot.settings) : null;
  // What to say first: a missed focus, then leveling, then distance, then a crop, then the coach's move.
  const first = guidance && fix && ((fix.kind !== 'crop' && fix.kind !== 'distance') || !isLeveling(guidance)) ? fix : null;
  // Calm when the shot has the user's look and nothing measured says otherwise, or they like it.
  const calm = isLiked || (!!verdict?.hasLook && !fix);
  const title = (g: Guidance) => (isLiked ? 'Your call, and it counts.' : calm ? 'This one has your look.' : first?.title ?? instructionTitle(g));
  // The headline comes from a measurement or from the coach, and the tag says which.
  const measuredHeadline = !calm && !!first;
  const ratio = shot?.measured ? shot.measured.width / shot.measured.height : imageRatio ?? 3 / 2;
  // What is drawn on the photo: what passed on a good shot, the measured problem, or the coach's move.
  let mode: ShotMode = { kind: 'plain' };
  if (shot && result && guidance && !busy) {
    if (calm) mode = { kind: 'good', measured: shot.measured };
    else if (first && shot.measured) mode = { kind: 'fix', measured: shot.measured, fix: first };
    else mode = { kind: 'move', guidance };
  }
  const marks = shot && !busy ? markList(mode) : null;
  const photo = shot && <ShotPhoto url={shot.url} ratio={ratio} mode={mode} hidden={marksHidden} busy={busy} onRatio={setImageRatio} />;

  if (opening !== null) {
    stage = <div className="empty-state" role="status"><h1>Opening your photo…</h1><p>{opening}</p></div>;
  } else if (result && guidance && !busy && shot) {
    const g = guidance;
    const tag = measuredHeadline ? <MeasuredTag /> : <AiTag />;
    // A measured fix comes alone: one change per shot, so the style checks wait for the next one.
    const look = verdict && !measuredHeadline && <LookList verdict={verdict} />;
    const optional = first
      ? <p className="optional">Want to try one more? <strong>{first.title}</strong> {first.text}</p>
      : (g.direction !== 'hold' || isLeveling(g)) && <p className="optional">Want to try one more? <strong>{instructionTitle(g)}</strong> {instructionText(g)}</p>;
    const withMap = !calm && !first && hasMap(g);
    const panel = withMap && mapOpen && <MapPanel guidance={g} tag={<AiTag />} onHide={() => setMapOpen(false)} />;
    // The sheet has a grabber, so a swipe down closes it, as Hide Map does.
    if (panel && tall) mapSheet = (
      <div
        className="map-sheet"
        onPointerDown={(e) => { sheetDragFrom.current = e.clientY; }}
        onPointerUp={(e) => { if (sheetDragFrom.current !== null && e.clientY - sheetDragFrom.current > 48) setMapOpen(false); sheetDragFrom.current = null; }}
        onPointerCancel={() => { sheetDragFrom.current = null; }}
      >{panel}</div>
    );
    stage = (
      <div className="shot-layout">
        {photo}
        {panel && !tall ? panel : (
          <Instruction
            tag={<>
              {tag}
              {!isLiked && (
                <button type="button" className="like" onClick={() => like(shot)}>I Like This One</button>
              )}
            </>}
            title={title(g)}
            text={calm ? undefined : first?.text ?? instructionText(g)}
            aside={!calm && first?.kind === 'crop' && shot.measured?.crop[0] ? <CropGuide issue={shot.measured.crop[0]} /> : undefined}
            extra={<>
              {look}
              {calm && optional}
              {!calm && !first && !isLeveling(g) && <SubjectTip guidance={g} />}
              {showLookNote && <p className="look-explainer">{LOOK_EXPLAINER}</p>}
            </>}
            footer={withMap && (
              <button type="button" className="button secondary" aria-expanded={mapOpen} onClick={() => setMapOpen(true)}><Glyph name="map" />Show Map</button>
            )}
          />
        )}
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
    stage = <div className="shot-layout">{photo}{instruction}</div>;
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
        <section className="stage" aria-label="Next-shot coaching" ref={stageRef}>{stage}</section>
      </div>
      {/* Grouped by job: leave or finish this shoot, this photo, then the next shot and what it costs. */}
      <nav className="toolbar" aria-label="Controls">
        <div className="tool-group leave">
          <button type="button" className="tool round" aria-label="Back" onClick={() => navigate(quick ? '/' : '/saved')}><Glyph name="back" /></button>
          <button type="button" className="tool round" aria-label="Shoot settings" onClick={() => setSheet('settings')}><Glyph name="gear" /></button>
          {keepers.length > 0 && (
            <button type="button" className="tool finish" aria-label={`Finish Shoot, ${keepers.length} liked`} disabled={busy} onClick={() => navigate(quick ? '/finish/quick' : '/finish')}>
              <span>Finish</span><span className="count">{keepers.length}</span>
            </button>
          )}
        </div>
        {shot && (
          <div className="tool-group photo">
            <button type="button" className="tool round" aria-label="Shot details" disabled={opening !== null} onClick={() => setSheet('shot')}><Glyph name="info" /></button>
            {marks && (
              <button type="button" className="tool" onClick={() => setMarksHidden((h) => !h)}>
                <Glyph name={marksHidden ? 'eye' : 'eye-off'} /><span>{marksHidden ? 'Show Marks' : 'Hide Marks'}</span>
              </button>
            )}
          </div>
        )}
        <div className="tool-group next">
          <CostBadge placement="above" />
          {shot && <PhotoButton label="Next Shot" gear={gear} icon onFile={(f) => void addShot(f)} disabled={busy} />}
        </div>
      </nav>
      {mapSheet}

      {sheet === 'shot' && (
        <Sheet title="Shot Details" onClose={() => setSheet(null)}>
          {shot ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div><img key={shot.url} src={shot.url} alt="Your last shot" className="w-full rounded-xl" />
                <p className="break-all">{shot.file.name}</p>
                {previous && <button type="button" className="btn-secondary min-h-11" onClick={() => setSheet('compare')}>Compare last two shots</button>}</div>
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
                {shot.settings[DISTANCE_KEY] && <p className="text-muted">Distance: {shot.settings[DISTANCE_KEY]}</p>}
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

      {sheet === 'compare' && previous && shot && <Sheet title="Compare last two shots" onClose={() => setSheet(null)}>
        <div className="grid grid-cols-2 gap-2">{[previous, shot].map((item, index) => <figure key={item.id}>
          <img src={item.url} alt={index ? 'Current shot' : 'Previous shot'} className="max-h-[48dvh] w-full object-contain" />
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
