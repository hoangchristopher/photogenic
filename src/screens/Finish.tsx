// End of a shoot, as its own page: every shot the user liked, all checked. They uncheck what they don't want
// and save the rest in one go (iPhone: the share sheet's "Save N Images"; browsers that can't share download
// them instead). Clearing the shoot deletes the kept photos and returns to the home screen.
import { useEffect, useMemo, useState } from 'react';
import { BackButton } from '../components/BackButton';
import { navigate } from '../lib/router';
import { clearKeepers, keeperFile, loadKeepers, savePhotos, type Keeper } from '../shoot/keepers';
import { endShoot } from '../shoot/memory';

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function Finish({ quick = false }: { quick?: boolean }) {
  const [keepers, setKeepers] = useState<Keeper[] | null>(null);
  useEffect(() => {
    let live = true;
    void loadKeepers().then((kept) => { if (live) setKeepers(kept); });
    return () => { live = false; };
  }, []);
  // Built as soon as the photos load, so the Save tap can open the share sheet at once (Safari needs that).
  const files = useMemo(() => (keepers ?? []).map(keeperFile), [keepers]);
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const made = files.map((f) => URL.createObjectURL(f));
    setUrls(made);
    return () => made.forEach((u) => URL.revokeObjectURL(u));
  }, [files]);
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set());
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const list = keepers ?? [];
  const chosen = files.filter((_, i) => !unchecked.has(list[i]!.id));
  const repeated = (name: string) => list.filter((k) => k.name === name).length > 1;

  function toggle(id: string) {
    setUnchecked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function save() {
    setError(null);
    const n = chosen.length;
    savePhotos(chosen).then(
      (outcome) => {
        if (outcome === 'shared') setSaved(`Saved ${count(n, 'photo')}.`);
        else if (outcome === 'downloaded') setSaved(`Downloaded ${count(n, 'photo')}.`);
      },
      () => setError('Couldn’t open the share sheet. Try saving fewer photos at a time.'),
    );
  }

  async function clearShoot() {
    if (!saved && !window.confirm(`Clear ${count(list.length, 'liked photo')} without saving them?`)) return;
    await clearKeepers();
    endShoot();
    navigate('/');
  }

  return (
    <div className="space-y-6">
      <BackButton to={quick ? '/shoot/quick' : '/shoot'} label="Back to shoot" />
      <header className="space-y-2">
        <p className="eyebrow">Finish shoot</p>
        <h1 className="display">Keep your favorite shots.</h1>
        <p className="lead">Every photo you liked is checked. Uncheck any you don’t want, then save the rest.</p>
      </header>

      {keepers === null ? (
        <p className="text-muted" role="status">Loading your photos…</p>
      ) : list.length === 0 ? (
        <p className="card text-sm">No liked photos yet. Tap “I Like This One” on a shot you want to keep.</p>
      ) : (
        <>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2">
            {list.map((k, i) => (
              <label key={k.id} className="relative block cursor-pointer overflow-hidden rounded-xl bg-line">
                {urls[i] && <img src={urls[i]} alt="" className={`block aspect-square w-full object-cover transition-opacity ${unchecked.has(k.id) ? 'opacity-35' : ''}`} />}
                <input
                  type="checkbox"
                  className="absolute right-2 top-2 h-6 w-6 cursor-pointer accent-accent-ink"
                  aria-label={repeated(k.name) ? `Keep photo ${i + 1}, ${k.name}` : `Keep ${k.name}`}
                  checked={!unchecked.has(k.id)}
                  onChange={() => toggle(k.id)}
                />
              </label>
            ))}
          </div>
          <p className="hint">Photos stay on this device until you clear the shoot. Nothing is uploaded.</p>
          {/* Pinned to the bottom of the screen: on a landscape phone the photos scroll and Save stays in reach. */}
          <div className="sticky bottom-0 -mx-4 space-y-2 border-t border-line bg-bg px-4 py-3">
            {error && <p role="alert" className="text-sm font-semibold">{error}</p>}
            {saved && <p role="status" className="text-sm font-semibold">{saved}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-primary min-h-11" disabled={chosen.length === 0} onClick={save}>Save {count(chosen.length, 'Photo')}</button>
              <button type="button" className="btn-secondary min-h-11" onClick={() => void clearShoot()}>Clear This Shoot</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
