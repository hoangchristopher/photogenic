import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addKeeper, clearKeepers, forgetKeepersInMemoryForTests, keeperFile, loadKeepers, savePhotos } from './keepers';

const photo = (name: string, body = 'bytes-' + name) => new File([body], name, { type: 'image/jpeg' });

beforeEach(async () => {
  await clearKeepers();
});

describe('keepers store', () => {
  it('keeps the original file, in the order liked, once per photo', async () => {
    await addKeeper('a', photo('a.jpg'));
    await addKeeper('b', photo('b.jpg'));
    await addKeeper('a', photo('a.jpg'));
    const kept = await loadKeepers();
    expect(kept.map((k) => k.name)).toEqual(['a.jpg', 'b.jpg']);
    const file = keeperFile(kept[0]!);
    expect(file.name).toBe('a.jpg');
    expect(file.type).toBe('image/jpeg');
    expect(await file.text()).toBe('bytes-a.jpg');
  });

  it('survives a reload', async () => {
    await addKeeper('a', photo('a.jpg'));
    forgetKeepersInMemoryForTests();
    expect((await loadKeepers()).map((k) => k.id)).toEqual(['a']);
  });

  it('does not bring back a photo that was still being stored when the shoot was cleared', async () => {
    const adding = addKeeper('a', photo('a.jpg'));
    await clearKeepers();
    await adding;
    forgetKeepersInMemoryForTests();
    expect(await loadKeepers()).toEqual([]);
  });

  it('does not bring back a photo from a read that was under way when the shoot was cleared', async () => {
    await addKeeper('a', photo('a.jpg'));
    forgetKeepersInMemoryForTests();
    const reading = loadKeepers();
    await clearKeepers();
    await reading;
    expect(await loadKeepers()).toEqual([]);
  });

  it('clears everything when the shoot is finished', async () => {
    await addKeeper('a', photo('a.jpg'));
    await clearKeepers();
    forgetKeepersInMemoryForTests();
    expect(await loadKeepers()).toEqual([]);
  });
});

describe('savePhotos', () => {
  const nav = navigator as Navigator & { canShare?: unknown };
  afterEach(() => {
    delete (nav as { share?: unknown }).share;
    delete nav.canShare;
  });

  it('opens the share sheet with every file', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(nav, { share, canShare: () => true });
    const files = [photo('a.jpg'), photo('b.jpg')];
    expect(await savePhotos(files)).toBe('shared');
    expect(share).toHaveBeenCalledWith({ files });
  });

  it('treats closing the share sheet as cancelled, not an error', async () => {
    Object.assign(nav, { share: vi.fn().mockRejectedValue(new DOMException('closed', 'AbortError')), canShare: () => true });
    expect(await savePhotos([photo('a.jpg')])).toBe('cancelled');
  });

  it('reports a share sheet that fails to open', async () => {
    Object.assign(nav, { share: vi.fn().mockRejectedValue(new DOMException('too big', 'NotAllowedError')), canShare: () => true });
    await expect(savePhotos([photo('a.jpg')])).rejects.toMatchObject({ name: 'NotAllowedError' });
  });

  it('downloads each photo when the browser cannot share files', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const names: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    expect(await savePhotos([photo('a.jpg'), photo('b.jpg')])).toBe('downloaded');
    expect(names).toEqual(['a.jpg', 'b.jpg']);
    click.mockRestore();
  });
});
