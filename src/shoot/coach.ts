// One coaching call per photo. Replaces PhotoGENicImport's Python /analyze endpoint: the call now
// goes straight from the browser to the selected provider with the user's own key (src/lib/openrouter.ts).
import { prepareImage } from '../lib/images';
import { chatJSON } from '../lib/openrouter';
import type { StyleProfile } from '../shared/style-profile';
import type { CallMeta } from '../types';
import type { CameraSettings } from './exif';
import { readGuidance, type Guidance } from './guidance';
import { coachSystem, coachUser } from './prompt';

export const COACH_TIMEOUT_MS = 45_000;

export class PhotoOpenError extends Error {
  constructor() {
    super('This photo couldn’t be opened. Try another.');
    this.name = 'PhotoOpenError';
  }
}

export async function hashFile(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function coachPhoto(file: Blob, settings: CameraSettings, profile: StyleProfile): Promise<{ guidance: Guidance; meta: CallMeta }> {
  let image: string;
  try {
    image = (await prepareImage(file)).full;
  } catch {
    throw new PhotoOpenError();
  }
  const { value, meta } = await chatJSON(
    { op: 'coach', photoName: file instanceof File ? file.name : undefined, system: coachSystem(profile), user: coachUser(image, settings), timeoutMs: COACH_TIMEOUT_MS },
    readGuidance,
  );
  return { guidance: value, meta };
}
