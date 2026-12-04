// Ported from PhotoGENicImport web/v2/exposure.js. Measures the shot's brightness on this device:
// the camera's meter predicts the exposure, the photo shows what actually happened. Free, no AI call,
// and the same for every camera. Sent with the camera settings as evidence for the coach's exposure check.
// measure.ts runs it on the small copy it also uses for finding the person.
import type { CameraSettings } from './exif';

const BLOWN = 250; // luma at or above this is blown to white
const BLACK = 5; // and at or below this is black

export interface ExposureStats { highlights: number; shadows: number; brightness: number }

export function exposureStats(pixels: Uint8ClampedArray): ExposureStats | null {
  let blown = 0;
  let black = 0;
  let sum = 0;
  const count = pixels.length / 4;
  for (let i = 0; i < pixels.length; i += 4) {
    const luma = 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
    if (luma >= BLOWN) blown++;
    else if (luma <= BLACK) black++;
    sum += luma;
  }
  return count ? { highlights: blown / count, shadows: black / count, brightness: sum / count / 255 } : null;
}

const share = (fraction: number) =>
  fraction === 0 ? '0%' : fraction < 0.001 ? 'under 0.1%' : `${+(fraction * 100).toFixed(fraction < 0.1 ? 1 : 0)}%`;

export function exposureSettings(stats: ExposureStats | null): CameraSettings {
  if (!stats) return {};
  return {
    'Measured share of blown highlights': share(stats.highlights),
    'Measured share of black shadows': share(stats.shadows),
    'Measured average brightness': `${Math.round(stats.brightness * 100)}%`,
  };
}

// One readable line for the Last Shot sheet, e.g. "Highlights 2.1% blown · shadows under 0.1% black".
export function exposureSummary(settings: CameraSettings): string {
  const blown = settings['Measured share of blown highlights'];
  const black = settings['Measured share of black shadows'];
  return blown && black ? `Highlights ${blown} blown · shadows ${black} black` : '';
}

