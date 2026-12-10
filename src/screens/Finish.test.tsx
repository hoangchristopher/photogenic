import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { addKeeper, clearKeepers, loadKeepers } from '../shoot/keepers';
import { lastShot, liked } from '../shoot/memory';
import { renderWithSession } from '../test/utils';
import { Finish } from './Finish';

const photo = (name: string) => new File(['bytes-' + name], name, { type: 'image/jpeg' });
const nav = navigator as Navigator & { share?: unknown; canShare?: unknown };
const canShare = (share: ReturnType<typeof vi.fn>) => Object.assign(nav, { share, canShare: () => true });

async function keep(...names: string[]) {
  for (const name of names) {
    await addKeeper(name, photo(name));
    liked.add(name);
  }
}

beforeEach(async () => {
  await clearKeepers();
  liked.clear();
  lastShot.current = null;
  URL.createObjectURL = vi.fn(() => 'blob:photo');
  URL.revokeObjectURL = vi.fn();
  window.location.hash = '#/finish';
});
afterEach(() => {
  delete nav.share;
  delete nav.canShare;
  vi.restoreAllMocks();
});

it('is a page of its own with every liked shot checked', async () => {
  await keep('one.jpg', 'two.jpg', 'three.jpg');
  renderWithSession(<Finish />);
  expect(screen.getByRole('heading', { level: 1, name: 'Keep your favorite shots.' })).toBeInTheDocument();
  const boxes = await screen.findAllByRole('checkbox');
  expect(boxes.map((b) => [b.getAttribute('aria-label'), (b as HTMLInputElement).checked])).toEqual([
    ['Keep one.jpg', true], ['Keep two.jpg', true], ['Keep three.jpg', true],
  ]);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('goes back to the shoot it came from', async () => {
  renderWithSession(<Finish />);
  await userEvent.click(screen.getByRole('button', { name: /Back to shoot/ }));
  expect(window.location.hash).toBe('#/shoot');
});

it('goes back to one-shot coaching when it came from there', async () => {
  renderWithSession(<Finish quick />);
  await userEvent.click(screen.getByRole('button', { name: /Back to shoot/ }));
  expect(window.location.hash).toBe('#/shoot/quick');
});

it('says what to do when nothing is liked yet', async () => {
  renderWithSession(<Finish />);
  expect(await screen.findByText(/No liked photos yet/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
});

it('saves only the photos left checked, in one share sheet', async () => {
  const share = vi.fn().mockResolvedValue(undefined);
  canShare(share);
  await keep('one.jpg', 'two.jpg', 'three.jpg');
  renderWithSession(<Finish />);
  await userEvent.click(await screen.findByRole('checkbox', { name: 'Keep two.jpg' }));
  await userEvent.click(screen.getByRole('button', { name: 'Save 2 Photos' }));
  expect((share.mock.calls[0]![0] as { files: File[] }).files.map((f) => f.name)).toEqual(['one.jpg', 'three.jpg']);
  expect(await screen.findByText('Saved 2 photos.')).toBeInTheDocument();
});

it('cannot save with every photo unchecked', async () => {
  await keep('one.jpg');
  renderWithSession(<Finish />);
  await userEvent.click(await screen.findByRole('checkbox', { name: 'Keep one.jpg' }));
  expect(screen.getByRole('button', { name: 'Save 0 Photos' })).toBeDisabled();
});

it('keeps everything when the share sheet is closed without saving', async () => {
  canShare(vi.fn().mockRejectedValue(new DOMException('closed', 'AbortError')));
  await keep('one.jpg');
  renderWithSession(<Finish />);
  await userEvent.click(await screen.findByRole('button', { name: 'Save 1 Photo' }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('checkbox', { name: 'Keep one.jpg' })).toBeChecked();
});

it('says so when the share sheet cannot open', async () => {
  canShare(vi.fn().mockRejectedValue(new DOMException('too much', 'NotAllowedError')));
  await keep('one.jpg');
  renderWithSession(<Finish />);
  await userEvent.click(await screen.findByRole('button', { name: 'Save 1 Photo' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t open the share sheet.');
});

it('downloads the photos on a browser that cannot share them', async () => {
  const names: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
  await keep('one.jpg', 'two.jpg');
  renderWithSession(<Finish />);
  await userEvent.click(await screen.findByRole('button', { name: 'Save 2 Photos' }));
  expect(names).toEqual(['one.jpg', 'two.jpg']);
  expect(await screen.findByText('Downloaded 2 photos.')).toBeInTheDocument();
});

it('asks before clearing photos that were never saved', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await keep('one.jpg', 'two.jpg');
  renderWithSession(<Finish />);
  await userEvent.click(await screen.findByRole('button', { name: 'Clear This Shoot' }));
  expect(confirm).toHaveBeenCalledWith('Clear 2 liked photos without saving them?');
  expect(window.location.hash).toBe('#/finish');
  expect(await loadKeepers()).toHaveLength(2);
});

it('clears the shoot and returns to the home screen', async () => {
  canShare(vi.fn().mockResolvedValue(undefined));
  const confirm = vi.spyOn(window, 'confirm');
  await keep('one.jpg');
  lastShot.current = { profileId: 'p', shot: { id: 'one.jpg', file: photo('one.jpg'), url: '', settings: {}, measured: null }, previous: null };
  renderWithSession(<Finish />);
  await userEvent.click(await screen.findByRole('button', { name: 'Save 1 Photo' }));
  await screen.findByText('Saved 1 photo.');
  await userEvent.click(screen.getByRole('button', { name: 'Clear This Shoot' }));
  expect(confirm).not.toHaveBeenCalled();
  await waitFor(() => expect(window.location.hash).toBe('#/'));
  expect(await loadKeepers()).toEqual([]);
  expect(liked.size).toBe(0);
  expect(lastShot.current).toBeNull();
});
