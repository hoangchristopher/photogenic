// Shots the user marked "I like this one", kept on this device until they finish the shoot. The original
// file is stored (not the smaller copy sent to the coach) in IndexedDB, so a reload, which iPhone Safari can
// do after the camera opens, doesn't lose them. Nothing here is uploaded.
import { clear, createStore, entries, set, type UseStore } from 'idb-keyval';

export interface Keeper { id: string; name: string; type: string; data: ArrayBuffer; addedAt: number }

// Opened on first use, not at import, so screens that never like a photo never open the database.
let db: UseStore | null = null;
const store = () => (db ??= createStore('photogenic-keepers', 'keepers'));
// Also kept in memory, so liking still works for this visit when storage is blocked (private mode, full disk).
const memory = new Map<string, Keeper>();

const byTime = (a: Keeper, b: Keeper) => a.addedAt - b.addedAt;

export async function addKeeper(id: string, file: File): Promise<void> {
  if (memory.has(id)) return;
  const keeper: Keeper = { id, name: file.name || 'photo.jpg', type: file.type || 'image/jpeg', data: await file.arrayBuffer(), addedAt: Date.now() };
  memory.set(id, keeper);
  try { await set(id, keeper, store()); } catch { /* memory copy still works for this visit */ }
}

export async function loadKeepers(): Promise<Keeper[]> {
  try {
    for (const [, k] of await entries<string, Keeper>(store())) if (!memory.has(k.id)) memory.set(k.id, k);
  } catch { /* storage blocked: memory only */ }
  return [...memory.values()].sort(byTime);
}

export async function clearKeepers(): Promise<void> {
  memory.clear();
  try { await clear(store()); } catch { /* nothing stored */ }
}

export const keeperFile = (k: Keeper) => new File([k.data], k.name, { type: k.type });

export type SaveOutcome = 'shared' | 'downloaded' | 'cancelled';

// Must be called straight from a tap: Safari opens the share sheet only right after a user gesture, so
// share() runs before anything is awaited. iPhone's sheet offers "Save N Images" to Photos; browsers that
// can't share files (Firefox) download each photo instead.
export async function savePhotos(files: File[]): Promise<SaveOutcome> {
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (typeof nav.share === 'function' && nav.canShare?.({ files })) {
    try {
      await nav.share({ files });
      return 'shared';
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return 'cancelled';
      throw err;
    }
  }
  for (const file of files) {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return 'downloaded';
}

/** Tests: forget the memory copy only, as a reload would. */
export const forgetKeepersInMemoryForTests = () => memory.clear();
