// End of a shoot: every shot the user liked, all checked. They uncheck what they don't want and save the rest
// in one go (iPhone: the share sheet's "Save N Images"; browsers that can't share download them instead).
import { useEffect, useMemo, useState } from 'react';
import { keeperFile, savePhotos, type Keeper } from './keepers';
import { Sheet } from './parts';

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function FinishShoot({ keepers, onClose, onClear }: { keepers: Keeper[]; onClose: () => void; onClear: () => void }) {
  // Built when the sheet opens, so the Save tap can open the share sheet at once (Safari needs that).
  const files = useMemo(() => keepers.map(keeperFile), [keepers]);
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const made = files.map((f) => URL.createObjectURL(f));
    setUrls(made);
    return () => made.forEach((u) => URL.revokeObjectURL(u));
  }, [files]);
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set());
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const chosen = files.filter((_, i) => !unchecked.has(keepers[i]!.id));
  const repeated = (name: string) => keepers.filter((k) => k.name === name).length > 1;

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

  function clearShoot() {
    if (!saved && !window.confirm(`Clear ${count(keepers.length, 'liked photo')} without saving them?`)) return;
    onClear();
  }

  return (
    <Sheet title="Finish Shoot" onClose={onClose}>
      <p className="hint">Every photo you liked is checked. Uncheck any you don’t want, then save the rest.</p>
      <div className="keeper-grid">
        {keepers.map((k, i) => (
          <label key={k.id} className={`keeper${unchecked.has(k.id) ? ' is-off' : ''}`}>
            {urls[i] && <img src={urls[i]} alt="" />}
            <input
              type="checkbox"
              className="accent-accent-ink"
              aria-label={repeated(k.name) ? `Keep photo ${i + 1}, ${k.name}` : `Keep ${k.name}`}
              checked={!unchecked.has(k.id)}
              onChange={() => toggle(k.id)}
            />
          </label>
        ))}
      </div>
      <p className="hint mt-2">Photos stay on this device until you clear the shoot. Nothing is uploaded.</p>
      {/* Pinned to the bottom of the sheet: on a landscape phone the photos scroll and Save stays in reach. */}
      <div className="keeper-actions">
        {error && <p role="alert" className="text-sm font-semibold">{error}</p>}
        {saved && <p role="status" className="text-sm font-semibold">{saved}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary min-h-11" disabled={chosen.length === 0} onClick={save}>Save {count(chosen.length, 'Photo')}</button>
          <button type="button" className="btn-secondary min-h-11" onClick={clearShoot}>Done, Clear This Shoot</button>
        </div>
      </div>
    </Sheet>
  );
}
