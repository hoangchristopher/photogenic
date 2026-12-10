// What the coach remembers between screens during one shoot (memory only; the liked photos themselves are
// stored by keepers.ts). Shared by the Shoot screen and the Finish page.
import type { CameraSettings } from './exif';
import type { Measured } from './measure';

export interface Shot { id: string; file: File; url: string; settings: CameraSettings; measured: Measured | null }

// Photos the user marked "I like this one" (their call overrules the coach).
export const liked = new Set<string>();

// The shot on screen and the one before it, so leaving for the Finish page (or anywhere else) and coming back
// shows the same shot and advice, without asking the coach again. Object URLs are made again on return.
export const lastShot: { current: { profileId: string; shot: Shot; previous: Shot | null } | null } = { current: null };

/** Clear This Shoot: forget the likes and the shot on screen. */
export function endShoot(): void {
  liked.clear();
  lastShot.current = null;
}
