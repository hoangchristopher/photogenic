// The pupils of a face that the pose model put close to the camera, measured with MediaPipe Face
// Landmarker on a full-size crop: the pose model's eyes are good for finding the face, not for measuring
// it (on the user's shots they were up to 2× off). Loaded only for such a shot, then cached by the browser;
// the photo never leaves the phone.
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import type { Pixel } from './distance';
import { WASM } from './pose';

const MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const PUPILS = [468, 473] as const; // the 478-point mesh with irises: the two iris centers

let landmarker: Promise<FaceLandmarker> | null = null;

function load(): Promise<FaceLandmarker> {
  landmarker ??= import('@mediapipe/tasks-vision').then(async ({ FilesetResolver, FaceLandmarker }) =>
    FaceLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(WASM), {
      baseOptions: { modelAssetPath: MODEL },
      runningMode: 'IMAGE',
      numFaces: 1,
      outputFacialTransformationMatrixes: true,
    }),
  ).catch((err: unknown) => {
    landmarker = null; // try again with the next shot
    throw err;
  });
  return landmarker;
}

export interface Crop { left: number; top: number; side: number; out: number }

/** A square around the face, five eye spacings wide, drawn at up to 768 px: the face model's input. */
export function cropAround([a, b]: [Pixel, Pixel]): Crop {
  const spacing = Math.hypot(a.x - b.x, a.y - b.y);
  const side = Math.max(5 * spacing, 300);
  const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2 + 0.6 * spacing; // the eyes sit above the middle of a face
  return { left: x - side / 2, top: y - side / 2, side, out: Math.min(768, Math.round(side)) };
}

export interface Pupils { eyes: [Pixel, Pixel]; yaw: number }

/**
 * Pupil centers in photo pixels and how far the head is turned (degrees), from the face model's landmarks
 * (fractions of the crop) and its head pose (a column-major 4 × 4 matrix).
 */
export function pupilsFrom(landmarks: { x: number; y: number }[], crop: Crop, matrix: number[] | null): Pupils | null {
  if (landmarks.length < 478) return null;
  const at = (i: number): Pixel => ({ x: crop.left + landmarks[i]!.x * crop.side, y: crop.top + landmarks[i]!.y * crop.side });
  const yaw = matrix ? (Math.asin(Math.min(1, Math.max(-1, matrix[8]!))) * 180) / Math.PI : 0;
  return { eyes: [at(PUPILS[0]), at(PUPILS[1])], yaw };
}

/** Null when there is no face where the pose model saw one. Throws when the model can't load. */
export async function findPupils(bitmap: ImageBitmap, around: [Pixel, Pixel]): Promise<Pupils | null> {
  const crop = cropAround(around);
  const canvas = Object.assign(document.createElement('canvas'), { width: crop.out, height: crop.out });
  canvas.getContext('2d')?.drawImage(bitmap, crop.left, crop.top, crop.side, crop.side, 0, 0, crop.out, crop.out);
  const result = (await load()).detect(canvas);
  const landmarks = result.faceLandmarks[0];
  if (!landmarks) return null;
  return pupilsFrom(landmarks, crop, result.facialTransformationMatrixes?.[0]?.data ?? null);
}
