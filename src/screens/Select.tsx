import { BackButton } from '../components/BackButton';
import { useEffect, useRef, useState } from 'react';
import { readExif } from '../lib/exif';
import { prepareImage } from '../lib/images';
import { navigate } from '../lib/router';
import { useSession } from '../state/session';
import type { PhotoRecord } from '../types';

export const MIN_PICK = 2;
export const MAX_PICK = 12;
export const MAX_LIBRARY = 30;

export function Select() {
  const { state, dispatch } = useSession();
  const [library, setLibrary] = useState<PhotoRecord[]>(state.photos);
  const [selected, setSelected] = useState<string[]>(state.photos.filter((p) => !state.excluded.includes(p.id)).map((p) => p.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [goal, setGoal] = useState(state.goal);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (confirming) panelRef.current?.scrollIntoView?.({ block: 'center' });
  }, [confirming]);

  const onFiles = async (files: File[], replace: boolean) => {
    if (!files.length || busy) return;
    setBusy(true);
    setError(null);
    setConfirming(false);
    const room = replace ? MAX_LIBRARY : Math.max(0, MAX_LIBRARY - library.length);
    const batch = files.slice(0, room);
    const added: PhotoRecord[] = [];
    let failed = 0;
    for (const f of batch) {
      try {
        const [img, exif] = await Promise.all([prepareImage(f), readExif(f)]);
        added.push({ id: crypto.randomUUID(), name: f.name, exif, ...img });
      } catch {
        failed++;
      }
    }
    if (added.length) {
      const addedIds = added.map((p) => p.id);
      setLibrary((current) => replace ? added : [...current, ...added]);
      setSelected((current) => (replace ? addedIds : [...current, ...addedIds]).slice(0, MAX_PICK));
    }
    const problems: string[] = [];
    if (failed) problems.push(`${failed} file${failed > 1 ? 's' : ''} couldn't be opened as an image.`);
    if (files.length > batch.length) problems.push(`You can add up to ${MAX_LIBRARY} photos here.`);
    setError(problems.length ? problems.join(' ') : null);
    setBusy(false);
  };

  const toggle = (id: string) => {
    setConfirming(false);
    setSelected((sel) => (sel.includes(id) ? sel.filter((x) => x !== id) : sel.length >= MAX_PICK ? sel : [...sel, id]));
  };

  const goalTrimmed = goal.trim();
  const goalChanged = goalTrimmed !== state.goal;

  const chosen = library.filter((p) => selected.includes(p.id));
  const photosChanged = chosen.length !== state.photos.length || chosen.some((p) => !state.photos.some((q) => q.id === p.id));
  const hasWork = state.synthesis.status !== 'idle' || Object.values(state.analyses).some((a) => a.state === 'done');
  const newCount = chosen.filter((p) => state.analyses[p.id]?.state !== 'done').length;

  const commit = () => {
    if (goalChanged) dispatch({ type: 'setGoal', goal });
    if (photosChanged) dispatch({ type: 'setPhotos', photos: chosen });
    else if (goalChanged) dispatch({ type: 'resetSynthesis' });
    setConfirming(false);
    navigate('/analyzing');
  };

  const analyze = () => {
    if (!photosChanged && !goalChanged) navigate('/analyzing');
    else if (hasWork) setConfirming(true);
    else {
      if (goalChanged) dispatch({ type: 'setGoal', goal });
      if (photosChanged) dispatch({ type: 'setPhotos', photos: chosen });
      navigate('/analyzing');
    }
  };

  const canAnalyze = selected.length >= MIN_PICK && selected.length <= MAX_PICK && !busy;

  return (
    <div className="space-y-6">
      <BackButton to="/about" />
      <header className="space-y-2">
        <p className="eyebrow">Select inspo</p>
        <h1 className="display">Pick the photos you keep coming back to.</h1>
        <p className="lead">Add screenshots or saved photos, then select {MIN_PICK}–{MAX_PICK} that feel like the style you want.</p>
      </header>

      <label className="block text-sm font-semibold">
        What do you want to shoot? (optional)
        <textarea
          rows={2}
          maxLength={200}
          value={goal}
          onChange={(e) => {
            setGoal(e.target.value);
            setConfirming(false);
          }}
          placeholder="e.g. Portraits of my friends at golden hour in the park"
          className="mt-1 block w-full rounded-xl border border-line bg-bg px-3 py-2 font-normal"
        />
        <span className="mt-1 block text-right text-xs font-normal text-muted">{goal.length}/200</span>
      </label>

      <div className="flex flex-wrap gap-2">
        {(library.length ? ['Add photos', 'Replace photos'] : ['Add photos']).map((label) => (
          <label key={label} className="btn-secondary flex-1 cursor-pointer">
            {label}
            <input type="file" accept="image/*" multiple className="sr-only" disabled={busy}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                void onFiles(files, label === 'Replace photos');
              }}
            />
          </label>
        ))}
      </div>
      {busy && <p role="status" className="hint">Adding…</p>}

      {error && <p role="alert" className="text-sm text-danger">{error}</p>}

      {confirming && (
        <div ref={panelRef} role="alertdialog" aria-label="Selection changed" className="card space-y-3">
          {!photosChanged ? (
            <p className="text-sm">Common themes must be re-identified for your new goal.</p>
          ) : newCount > 0 ? (
            <>
              <p className="text-sm">New photos will have to be processed and common themes must be re-identified.</p>
              <p className="text-sm font-semibold">{newCount} new photo(s) to process.</p>
            </>
          ) : (
            <p className="text-sm">Common themes must be re-identified for your new selection.</p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setConfirming(false)}>Cancel</button>
            <button type="button" className="btn-primary" onClick={commit}>Continue</button>
          </div>
        </div>
      )}

      {selected.length === 1 && <p className="hint">Add a second reference with a detail you like in both, such as similar framing or light. To get feedback on a single shot, use the one-shot option on the home screen.</p>}
      {chosen.length > 0 && <details className="card"><summary>Review selected photos ({chosen.length})</summary><ol className="list-decimal pl-5">{chosen.map(p => <li key={p.id} className="break-all">{p.name}</li>)}</ol></details>}
      {library.length === 0 ? (
        <p className="card text-center text-sm text-muted">No photos yet.</p>
      ) : (
        <ul className="grid grid-cols-3 gap-2">
          {library.map((p) => {
            const on = selected.includes(p.id);
            return (
              <li key={p.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  aria-label={`${on ? 'Deselect' : 'Select'} ${p.name}`}
                  onClick={() => toggle(p.id)}
                  className={`relative block aspect-square w-full overflow-hidden rounded-xl ${on ? 'ring-4 ring-accent-ink' : 'opacity-70'}`}
                >
                  <img src={p.thumb} alt="" className="h-full w-full object-cover" />
                  {on && <span className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-accent-ink text-xs font-bold text-white">✓</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="fixed inset-x-0 bottom-0 border-t border-line bg-bg/95 backdrop-blur">
        <div className="mx-auto flex max-w-xl items-center gap-3 px-4 py-3">
          <p className="flex-1 text-sm">
            {selected.length} selected <span className="text-muted">· pick {MIN_PICK}–{MAX_PICK}</span>
          </p>
          <button type="button" className="btn-primary" disabled={!canAnalyze} onClick={analyze}>
            Analyze
          </button>
        </div>
      </div>
    </div>
  );
}
