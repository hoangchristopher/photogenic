// Every style the user saves, kept in this browser so they can shoot with it again from the home screen.
// Only the style itself (themes, settings, level, gear) is kept, never the reference photos. Local storage,
// not a cookie: nothing here needs to reach a server.
import type { StyleProfile } from '../shared/style-profile';

const KEY = 'photogenic.styles.v1';
const MAX_STYLES = 20;

const newestFirst = (a: StyleProfile, b: StyleProfile) => b.createdAt.localeCompare(a.createdAt);

export function listStyles(): StyleProfile[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? (list as StyleProfile[]).filter((p) => p && typeof p.id === 'string' && Array.isArray(p.themes)).sort(newestFirst) : [];
  } catch {
    return [];
  }
}

function write(list: StyleProfile[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // storage blocked or full: the style still works for this session
  }
}

/** Saving the same style again replaces it. */
export function rememberStyle(profile: StyleProfile): void {
  write([profile, ...listStyles().filter((p) => p.id !== profile.id)].sort(newestFirst).slice(0, MAX_STYLES));
}

export function forgetStyle(id: string): void {
  write(listStyles().filter((p) => p.id !== id));
}
