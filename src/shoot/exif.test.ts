// Ported from PhotoGENicImport web/v2/exif.test.js.
import { expect, it } from 'vitest';
import { cameraSettings, exifTags, readCameraSettings, settingsSummary } from './exif';

type Entry = [number, number, string | number | [number, number]];

// Builds a minimal JPEG whose APP1 block holds IFD0 (make, model, GPS pointer) and an Exif IFD.
function jpegWithExif(little: boolean): Uint8Array {
  const entries0: Entry[] = [[0x010f, 2, 'NIKON CORPORATION'], [0x0110, 2, 'NIKON Z 6_2'], [0x8769, 4, 0], [0x8825, 4, 900]];
  const entries1: Entry[] = [[0x829a, 5, [1, 250]], [0x829d, 5, [40, 10]], [0x8827, 3, 400], [0x9209, 3, 16],
    [0x920a, 5, [500, 10]], [0xa405, 3, 50], [0xa434, 2, 'NIKKOR Z 24-70mm f/4 S']];
  const tiff = new DataView(new ArrayBuffer(1024));
  const u16 = (at: number, v: number) => tiff.setUint16(at, v, little);
  const u32 = (at: number, v: number) => tiff.setUint32(at, v, little);
  tiff.setUint16(0, little ? 0x4949 : 0x4d4d); u16(2, 42); u32(4, 8);
  let data = 600;
  const writeIfd = (at: number, entries: Entry[]) => {
    u16(at, entries.length);
    entries.forEach(([tag, type, value], i) => {
      const entry = at + 2 + i * 12;
      u16(entry, tag); u16(entry + 2, type);
      if (type === 2) {
        const bytes = [...(value as string)].map((c) => c.charCodeAt(0)).concat(0);
        u32(entry + 4, bytes.length);
        const target = bytes.length <= 4 ? entry + 8 : data;
        if (bytes.length > 4) { u32(entry + 8, data); data += bytes.length; }
        bytes.forEach((b, j) => tiff.setUint8(target + j, b));
      } else if (type === 5) {
        const [top, bottom] = value as [number, number];
        u32(entry + 4, 1); u32(entry + 8, data); u32(data, top); u32(data + 4, bottom); data += 8;
      } else {
        u32(entry + 4, 1);
        if (type === 3) u16(entry + 8, value as number); else u32(entry + 8, value as number);
      }
    });
    u32(at + 2 + entries.length * 12, 0);
  };
  const exifAt = 8 + 2 + entries0.length * 12 + 4;
  entries0[2][2] = exifAt;
  writeIfd(8, entries0);
  writeIfd(exifAt, entries1);
  const app1 = new Uint8Array(2 + 2 + 6 + 1024);
  const view = new DataView(app1.buffer);
  view.setUint16(0, 0xffe1); view.setUint16(2, 2 + 6 + 1024);
  [0x45, 0x78, 0x69, 0x66, 0, 0].forEach((b, i) => { app1[4 + i] = b; });
  app1.set(new Uint8Array(tiff.buffer), 10);
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, ...app1, 0xff, 0xd9]);
}

for (const little of [false, true]) {
  it(`reads Nikon-style camera settings (${little ? 'little' : 'big'}-endian)`, () => {
    const settings = cameraSettings(exifTags(jpegWithExif(little).buffer as ArrayBuffer));
    expect(settings).toEqual({
      Camera: 'NIKON Z 6_2', Lens: 'NIKKOR Z 24-70mm f/4 S', 'Focal length': '50 mm',
      'Focal length (35 mm equivalent)': '50 mm', Aperture: 'f/4', 'Shutter speed': '1/250 s', ISO: '400', Flash: 'Did not fire',
    });
    expect(settingsSummary(settings)).toBe('50 mm · f/4 · 1/250 s · ISO 400');
  });
}

it('never reads the GPS pointer', () => {
  expect(Object.keys(exifTags(jpegWithExif(true).buffer as ArrayBuffer))).not.toContain('gps');
  expect(JSON.stringify(exifTags(jpegWithExif(true).buffer as ArrayBuffer))).not.toContain('900');
});

it('gives no settings for files without EXIF and for non-JPEGs', async () => {
  expect(exifTags(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer)).toEqual({});
  expect(exifTags(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer)).toEqual({});
  expect(await readCameraSettings(new File([jpegWithExif(false)], 'a.png', { type: 'image/png' }))).toEqual({});
  expect((await readCameraSettings(new File([jpegWithExif(false)], 'a.jpg', { type: 'image/jpeg' }))).ISO).toBe('400');
});

it('never throws on a truncated EXIF block', async () => {
  const cut = jpegWithExif(true).slice(0, 60);
  expect(await readCameraSettings(new File([cut], 'cut.jpg', { type: 'image/jpeg' }))).toEqual({});
});

it('formats shutter speed as a fraction only for fast exposures', () => {
  expect(cameraSettings({ exposure: 0.8 })['Shutter speed']).toBe('0.8 s');
  expect(cameraSettings({ exposure: 1 / 250 })['Shutter speed']).toBe('1/250 s');
});

it('flags a handheld shutter slower than 1/focal length', () => {
  expect(cameraSettings({ exposure: 1 / 30, focalLength: 85 })['Handheld shake risk']).toBe('1/30 s is slower than 1/85 s (1/focal-length rule)');
  // The 35 mm equivalent wins over the real focal length: 1/60 s is fast enough for 50 mm.
  expect(cameraSettings({ exposure: 1 / 60, focalLength: 33, focal35: 50 })['Handheld shake risk']).toBeUndefined();
  expect(cameraSettings({ exposure: 1 / 30 })['Handheld shake risk']).toBeUndefined();
});
