// Ported from PhotoGENicImport web/v2/exif.js. Reads only the camera settings the coach uses to
// judge distance and light: never GPS location or other personal data.
export type CameraSettings = Record<string, string>;
type Tags = Record<string, number | string | null>;

const IFD0: Record<number, string> = { 0x010f: 'make', 0x0110: 'model', 0x8769: 'exifPointer' };
const EXIF_IFD: Record<number, string> = {
  0x829a: 'exposure', 0x829d: 'fNumber', 0x8827: 'iso', 0x9206: 'focusDistance', 0x9209: 'flash',
  0x920a: 'focalLength', 0xa405: 'focal35', 0xa434: 'lens',
};
const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

function readTiff(view: DataView, start: number, end: number): Tags {
  if (start + 8 > end) return {};
  const order = view.getUint16(start);
  if (order !== 0x4949 && order !== 0x4d4d) return {};
  const little = order === 0x4949;
  const u16 = (at: number) => view.getUint16(start + at, little);
  const u32 = (at: number) => view.getUint32(start + at, little);
  if (u16(2) !== 42) return {};
  const tags: Tags = {};

  function value(type: number, count: number, at: number): number | string | null {
    if (type === 2) {
      let text = '';
      for (let i = 0; i < count; i++) {
        const code = view.getUint8(start + at + i);
        if (code === 0) break;
        text += String.fromCharCode(code);
      }
      return text.trim();
    }
    if (type === 3) return u16(at);
    if (type === 4) return u32(at);
    if (type === 9) return view.getInt32(start + at, little);
    if (type === 5 || type === 10) {
      const top = type === 5 ? u32(at) : view.getInt32(start + at, little);
      const bottom = type === 5 ? u32(at + 4) : view.getInt32(start + at + 4, little);
      return bottom ? top / bottom : null;
    }
    return null;
  }

  function readIfd(offset: number, wanted: Record<number, string>) {
    if (offset < 8 || start + offset + 2 > end) return;
    const count = u16(offset);
    for (let i = 0; i < count; i++) {
      const entry = offset + 2 + i * 12;
      if (start + entry + 12 > end) return;
      const name = wanted[u16(entry)];
      if (!name) continue;
      const type = u16(entry + 2);
      const n = u32(entry + 4);
      const bytes = (TYPE_SIZE[type] ?? 0) * n;
      const at = bytes <= 4 ? entry + 8 : u32(entry + 8);
      if (!bytes || start + at + bytes > end) continue;
      tags[name] = value(type, n, at);
    }
  }

  readIfd(u32(4), IFD0);
  if (typeof tags.exifPointer === 'number') readIfd(tags.exifPointer, EXIF_IFD);
  return tags;
}

export function exifTags(buffer: ArrayBuffer): Tags {
  const view = new DataView(buffer);
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return {};
  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset);
    if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) break;
    const size = view.getUint16(offset + 2);
    if (marker === 0xffe1 && offset + 10 <= view.byteLength && view.getUint32(offset + 4) === 0x45786966 && view.getUint16(offset + 8) === 0) {
      return readTiff(view, offset + 10, Math.min(view.byteLength, offset + 2 + size));
    }
    offset += 2 + size;
  }
  return {};
}

const trim = (n: number, digits = 1) => String(+n.toFixed(digits));
const pos = (v: unknown): v is number => typeof v === 'number' && v > 0;

export function cameraSettings(tags: Tags): CameraSettings {
  const settings: CameraSettings = {};
  const make = typeof tags.make === 'string' ? tags.make : '';
  const model = typeof tags.model === 'string' ? tags.model : '';
  const camera = model && make && model.toUpperCase().includes(make.split(' ')[0].toUpperCase()) ? model : `${make} ${model}`.trim();
  if (camera) settings.Camera = camera.slice(0, 120);
  if (typeof tags.lens === 'string' && tags.lens) settings.Lens = tags.lens.slice(0, 120);
  if (pos(tags.focalLength)) settings['Focal length'] = `${trim(tags.focalLength)} mm`;
  if (pos(tags.focal35)) settings['Focal length (35 mm equivalent)'] = `${tags.focal35} mm`;
  if (pos(tags.fNumber)) settings.Aperture = `f/${trim(tags.fNumber)}`;
  if (pos(tags.exposure)) settings['Shutter speed'] = tags.exposure <= 0.3 ? `1/${Math.round(1 / tags.exposure)} s` : `${trim(tags.exposure)} s`;
  // Handheld rule of thumb: slower than 1/focal length (35 mm equivalent when known) risks camera shake.
  const focal = pos(tags.focal35) ? tags.focal35 : tags.focalLength;
  if (pos(tags.exposure) && pos(focal) && tags.exposure > 1 / focal) {
    settings['Handheld shake risk'] = `${settings['Shutter speed']} is slower than 1/${Math.round(focal)} s (1/focal-length rule)`;
  }
  if (pos(tags.iso)) settings.ISO = String(tags.iso);
  if (typeof tags.flash === 'number') settings.Flash = tags.flash & 1 ? 'Fired' : 'Did not fire';
  if (pos(tags.focusDistance) && tags.focusDistance < 1000) settings['Focus distance'] = `${trim(tags.focusDistance)} m`;
  return settings;
}

export async function readCameraSettings(file: Blob): Promise<CameraSettings> {
  if (file.type !== 'image/jpeg') return {};
  try {
    return cameraSettings(exifTags(await file.slice(0, 256 * 1024).arrayBuffer()));
  } catch {
    return {};
  }
}

// One readable line for the Last Shot sheet, e.g. "50 mm · f/4 · 1/250 s · ISO 400".
export function settingsSummary(s: CameraSettings): string {
  return [s['Focal length'], s.Aperture, s['Shutter speed'], s.ISO && `ISO ${s.ISO}`].filter(Boolean).join(' · ');
}
