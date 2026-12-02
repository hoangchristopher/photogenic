import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { annotate } from '../ai/annotate';
import { metaFixture, synthesizedState } from '../test/fixtures';
import { renderWithSession } from '../test/utils';
import { Inspect } from './Inspect';

vi.mock('../ai/analyzePhoto', () => ({ analyzePhoto: vi.fn() }));
vi.mock('../ai/synthesize', () => ({ synthesize: vi.fn() }));
vi.mock('../ai/annotate', () => ({ annotate: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(annotate).mockResolvedValue({
    data: [{ themeId: 'rule-of-thirds', x: 0.66, y: 0.33, note: 'The sun sits on the upper-right third.' }],
    meta: metaFixture,
    discarded: 0,
  });
});

it('annotates the current photo, waits for navigation before requesting the next, and links markers to notes', async () => {
  const user = userEvent.setup();
  renderWithSession(<Inspect index={0} />, synthesizedState());

  expect(await screen.findByText('The sun sits on the upper-right third.')).toBeInTheDocument();
  await waitFor(() => expect(annotate).toHaveBeenCalledTimes(1));

  const marker = screen.getByRole('button', { name: 'Marker 1' });
  await user.click(marker);
  expect(marker).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByTestId('marker-area-1')).not.toBeInTheDocument(); // legacy marker: pin only
  expect(screen.getByRole('button', { name: /Rule of thirds.*upper-right third/ })).toHaveAttribute('aria-pressed', 'true');

  await user.click(screen.getByRole('button', { name: 'Next photo' }));
  expect(window.location.hash).toBe('#/inspect/1');
});

it('offers a retry when annotation fails', async () => {
  vi.mocked(annotate).mockRejectedValue(new Error('timeout'));
  renderWithSession(<Inspect index={1} />, synthesizedState());
  expect(await screen.findByText('timeout')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Next photo' })).toBeDisabled();
});

it('does not show per-photo camera settings', () => {
  renderWithSession(<Inspect index={0} />, synthesizedState());
  expect(screen.queryByText('Camera settings')).not.toBeInTheDocument();
  expect(screen.queryByText(/How the AI estimated/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Confirm themes/ })).toBeInTheDocument();
});

it('Back returns to /summary', async () => {
  window.location.hash = '#/here';
  renderWithSession(<Inspect index={0} />, synthesizedState());
  await userEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(window.location.hash).toBe('#/summary');
});

it('draws box markers as circular pins at placed coordinates, with the anchor in the note', async () => {
  const user = userEvent.setup();
  vi.mocked(annotate).mockResolvedValue({
    data: [
      { themeId: 'rule-of-thirds', x: 0.7, y: 0.2, anchor: 'the low sun', box: { x0: 0.6, y0: 0.1, x1: 0.8, y1: 0.3 }, note: 'The sun sits on the upper-right third.' },
      { themeId: 'deep-focus', x: 0.3, y: 0.6, box: { x0: 0.1, y0: 0.5, x1: 0.5, y1: 0.7 }, note: 'Lines pull inward.' },
    ],
    meta: metaFixture,
    discarded: 0,
  });
  renderWithSession(<Inspect index={0} />, synthesizedState());
  expect(await screen.findByText('The sun sits on the upper-right third.')).toBeInTheDocument();

  expect(screen.queryByTestId('marker-area-1')).not.toBeInTheDocument();
  const pin = screen.getByRole('button', { name: 'Marker 1' });
  expect(pin).toHaveClass('-translate-x-1/2', '-translate-y-1/2', 'rounded-full');
  const left = parseFloat(pin.style.left);
  expect(left).toBeGreaterThanOrEqual(63 - 1e-6);
  expect(left).toBeLessThanOrEqual(77 + 1e-6);
  expect(parseFloat(pin.style.top)).toBeCloseTo(20);
  expect(screen.getByText(/— the low sun/)).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Marker 1' }));
  expect(screen.getByRole('button', { name: /Rule of thirds.*upper-right third/ })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Marker 2' })).toHaveClass('opacity-40');
  expect(screen.getByRole('button', { name: 'Marker 1' })).not.toHaveClass('opacity-40');
  expect(screen.queryByText(/1\. Rule of thirds/)).not.toBeInTheDocument();
});
