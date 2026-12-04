// How far the camera was from the person's face, measured from the spacing of their eyes in the photo and
// the lens's focal length. A face shot from close up looks distorted whatever the lens: the nose is nearer
// the camera than the eyes and ears, so it is drawn bigger. A wide lens only makes it tempting, since it
// has to be close to fill the frame. So the check is on distance, and the fix is to step back (and zoom in
// to keep the framing), never just to change lenses.
//
// Two steps, calibrated on the user's 374 shots from 11-26 (see DECISIONS.md): the pose model, which runs on
// every shot, gives the eyes roughly, and read 0.5–1.4× the distance the pupils gave (more often too close
// than too far). Only a face it puts within SCREEN is measured again, from the face model's pupil centers on
// a full-size crop, and only that measurement can say the face was too close.
import type { CameraSettings } from './exif';

export interface Pixel { x: number; y: number }

export interface FaceDistance {
  /** Camera to face, in meters: an estimate (see EYE_SPACING). */
  meters: number;
  /** The two eye centers it was measured between, in photo pixels. */
  eyes: [Pixel, Pixel];
  /** pose: the rough eyes every shot gets; pupils: the face model's pupil centers, the only one that can warn. */
  from: 'pose' | 'pupils';
}

// Average adult interpupillary distance (Dodgson, 2004: mean 63 mm, SD 3.8 mm), so one estimate is good to
// about ±6 %. A head turned by `yaw` shows the spacing shortened by cos(yaw), which is undone; past MAX_YAW
// the face is too far turned to measure. (The iris, 11.7 mm across, varies less between people, but the face
// model drew it about 17 % too big against the pupils on the user's shots.)
export const EYE_SPACING = 0.063; // meters
export const MAX_YAW = 40; // degrees
export const SCREEN = 1.6; // meters: a rough estimate under this gets the pupils measured
const FULL_FRAME_DIAGONAL = 43.27; // mm: 35 mm-equivalent focal lengths are defined on the diagonal

// The nose tip is about 10 cm in front of the eyes, so it is drawn bigger by d / (d − 0.1): about 11 % at
// 1 m, 7 % at 1.5 m, 25 % at 0.5 m. Ward et al. (2018) measured noses 30 % wider at 30 cm than at 1.5 m.
export const TOO_CLOSE = 1.0; // meters: closer than this, the face looks distorted
export const NATURAL = 1.5; // meters: where to step back to

/**
 * Camera-to-face distance, or null when the eyes or the 35 mm-equivalent focal length are unknown, or the
 * head is turned too far.
 */
export function faceDistance(
  eyes: [Pixel, Pixel] | null, width: number, height: number, focal35: number | null,
  { from = 'pose', yaw = 0 }: { from?: FaceDistance['from']; yaw?: number } = {},
): FaceDistance | null {
  if (!eyes || !focal35 || focal35 <= 0 || Math.abs(yaw) > MAX_YAW) return null;
  const spacing = Math.hypot(eyes[0].x - eyes[1].x, eyes[0].y - eyes[1].y) / Math.cos((yaw * Math.PI) / 180);
  if (spacing < 4) return null; // a face too small to measure
  const focalPixels = (focal35 / FULL_FRAME_DIAGONAL) * Math.hypot(width, height);
  return { meters: (focalPixels * EYE_SPACING) / spacing, eyes, from };
}

const millimeters = (value: string | undefined): number | null => {
  const n = value ? parseFloat(value) : NaN;
  return n > 0 ? n : null;
};

export const focal35 = (s: CameraSettings) => millimeters(s['Focal length (35 mm equivalent)']);

const PHONE = /apple|google|samsung|xiaomi|huawei|oneplus|oppo|vivo|motorola|pixel|iphone|galaxy/i;
const isPhone = (s: CameraSettings) => (!!s.Camera && PHONE.test(s.Camera)) || (!!s.Lens && PHONE.test(s.Lens));

/** A camera's zoom lens, from the metadata: its range and where it was set, in its own millimeters. Null for a prime or a phone. */
export function zoomLens(s: CameraSettings): { shortest: number; longest: number; at: number } | null {
  if (isPhone(s)) return null;
  const range = s.Lens?.match(/(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*mm/i);
  const at = millimeters(s['Focal length']);
  return range && at ? { shortest: parseFloat(range[1]!), longest: parseFloat(range[2]!), at } : null;
}

/** Whether the shot's zoom lens could have gone wider: then "Zoom out." does what stepping back would. */
export function canZoomOut(s: CameraSettings): boolean {
  const lens = zoomLens(s);
  return !!lens && lens.at > lens.shortest + 1;
}

// "Step back to about 1.5 m and zoom in to about 60 mm to keep the framing." The zoom is said in the
// lens's own millimeters (what its ring shows), and only as far as the lens in the metadata can reach.
function zoomAdvice(d: FaceDistance, s: CameraSettings): { zoom: boolean; how: string } {
  const back = `Step back to about ${formatMeters(NATURAL)}`;
  if (isPhone(s)) return { zoom: true, how: `${back} and zoom in (2× or more) to keep the framing.` };
  const f35 = focal35(s), lens = zoomLens(s);
  if (lens && f35 && lens.longest > lens.at + 1) {
    const crop = f35 / lens.at;
    const wanted = Math.round((f35 * (NATURAL / d.meters)) / crop / 5) * 5; // same framing from farther back
    return wanted <= lens.longest
      ? { zoom: true, how: `${back} and zoom in to about ${wanted} mm to keep the framing.` }
      : { zoom: true, how: `${back} and zoom in to ${Math.round(lens.longest)} mm; frame a little looser, or crop in afterwards.` };
  }
  return { zoom: false, how: `${back}, and crop in afterwards if you want it tighter.` };
}

// "45 cm", "1.2 m"
export function formatMeters(m: number): string {
  const cm = Math.round(m * 20) * 5; // to the nearest 5 cm
  return cm < 100 ? `${cm} cm` : `${+m.toFixed(1)} m`;
}

export function distanceFix(d: FaceDistance | null, s: CameraSettings): { title: string; text: string } | null {
  if (!d || d.from !== 'pupils' || d.meters >= TOO_CLOSE) return null;
  const { zoom, how } = zoomAdvice(d, s);
  return {
    title: zoom ? 'Step back and zoom in.' : 'Step back.',
    text: `Their face was about ${formatMeters(d.meters)} from the camera, close enough to make the nose look bigger. ${how}`,
  };
}
