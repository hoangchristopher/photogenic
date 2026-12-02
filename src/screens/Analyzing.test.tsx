import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { analyzePhoto } from '../ai/analyzePhoto';
import { synthesize } from '../ai/synthesize';
import { ApiError } from '../lib/openrouter';
import { initialState } from '../state/session';
import { analysisFixture, analyzedState, makePhoto, metaFixture, synthesisFixture } from '../test/fixtures';
import { renderWithSession } from '../test/utils';
import { Analyzing } from './Analyzing';

vi.mock('../ai/analyzePhoto', () => ({ analyzePhoto: vi.fn() }));
vi.mock('../ai/synthesize', () => ({ synthesize: vi.fn() }));
vi.mock('../ai/annotate', () => ({ annotate: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  window.location.hash = '#/analyzing';
});

const twoPhotos = () => ({ ...initialState, photos: [makePhoto('p1'), makePhoto('p2')] });

it('analyzes every photo, shows the spinner count, then finds themes and redirects to the summary', async () => {
  vi.mocked(analyzePhoto).mockResolvedValue({ data: analysisFixture, meta: metaFixture, discarded: 0 });
  vi.mocked(synthesize).mockResolvedValue({ data: synthesisFixture, meta: metaFixture, discarded: 0 });
  const { state } = renderWithSession(<Analyzing />, twoPhotos());

  expect(screen.getByRole('heading', { name: 'Looking at the photos you picked…' })).toBeInTheDocument();
  expect(screen.getByText('Processing the photos…')).toBeInTheDocument();
  expect(screen.getByRole('status', { name: 'Processed 0 of 2 photos' })).toHaveTextContent('0/2');
  await waitFor(() => expect(state().synthesis.status).toBe('done'));
  expect(analyzePhoto).toHaveBeenCalledTimes(2);
  expect(synthesize).toHaveBeenCalledTimes(1);
  expect(state().selectedThemeIds).toEqual(['rule-of-thirds', 'deep-focus']);
  expect(screen.getByRole('status', { name: 'Processed 2 of 2 photos' })).toHaveTextContent('2/2');
  await waitFor(() => expect(window.location.hash).toBe('#/summary'));
});

it('lets the user retry or exclude a failed photo and waits for two successes', async () => {
  vi.mocked(analyzePhoto).mockImplementation(async (photo) => {
    if (photo.id === 'p2') throw new Error('boom');
    return { data: analysisFixture, meta: metaFixture, discarded: 0 };
  });
  const { state } = renderWithSession(<Analyzing />, twoPhotos());
  expect(await screen.findByText('Failed: boom')).toBeInTheDocument();
  expect(screen.getByText('1 analyzed · 1 failed')).toBeInTheDocument();
  expect(synthesize).not.toHaveBeenCalled();

  vi.mocked(analyzePhoto).mockResolvedValue({ data: analysisFixture, meta: metaFixture, discarded: 0 });
  vi.mocked(synthesize).mockResolvedValue({ data: synthesisFixture, meta: metaFixture, discarded: 0 });
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(state().synthesis.status).toBe('done'));
});

it('shows the raw answer and a retry when synthesis cannot be read', async () => {
  vi.mocked(analyzePhoto).mockResolvedValue({ data: analysisFixture, meta: metaFixture, discarded: 0 });
  vi.mocked(synthesize).mockRejectedValue(new ApiError("Couldn't read the AI's answer.", 'parse', 'garbled text'));
  renderWithSession(<Analyzing />, twoPhotos());
  expect(await screen.findByText("Couldn't read the AI's answer.")).toBeInTheDocument();
  expect(screen.getByText('garbled text')).toBeInTheDocument();
});

it('shows one key panel, not "not enough photos", when every photo fails with a rejected key', async () => {
  vi.mocked(analyzePhoto).mockRejectedValue(new ApiError('OpenRouter rejected the key (nope).', 'auth'));
  const { state } = renderWithSession(<Analyzing />, twoPhotos());
  expect(await screen.findByText("Your API key isn't working")).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Open settings' })).toBeInTheDocument();
  expect(screen.queryByText('Not enough photos analyzed')).not.toBeInTheDocument();

  vi.mocked(analyzePhoto).mockResolvedValue({ data: analysisFixture, meta: metaFixture, discarded: 0 });
  vi.mocked(synthesize).mockResolvedValue({ data: synthesisFixture, meta: metaFixture, discarded: 0 });
  await userEvent.click(screen.getByRole('button', { name: 'Retry all failed photos (2)' }));
  await waitFor(() => expect(state().synthesis.status).toBe('done'));
});

it('Back returns to /select', async () => {
  window.location.hash = '#/here';
  renderWithSession(<Analyzing />, initialState);
  await userEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(window.location.hash).toBe('#/select');
});

it('shows the processed count and no camera while photos are processing', () => {
  vi.mocked(analyzePhoto).mockReturnValue(new Promise(() => {}));
  renderWithSession(<Analyzing />, twoPhotos());
  expect(screen.getByRole('status', { name: 'Processed 0 of 2 photos' })).toHaveTextContent('0/2');
  expect(screen.queryByTestId('camera-fill')).not.toBeInTheDocument();
});

it('swaps the ring for the camera fill while finding common themes', async () => {
  vi.mocked(synthesize).mockReturnValue(new Promise(() => {}));
  renderWithSession(<Analyzing />, { ...analyzedState(), synthesis: { status: 'pending' } });
  expect(await screen.findByTestId('camera-fill')).toBeInTheDocument();
  expect(screen.getByRole('status', { name: 'Finding common themes' })).toBeInTheDocument();
  expect(screen.getByText('Finding common themes…')).toBeInTheDocument();
  expect(screen.queryByText('2/2')).not.toBeInTheDocument();
});

it('passes the shoot goal to synthesis', async () => {
  vi.mocked(analyzePhoto).mockResolvedValue({ data: analysisFixture, meta: metaFixture, discarded: 0 });
  vi.mocked(synthesize).mockResolvedValue({ data: synthesisFixture, meta: metaFixture, discarded: 0 });
  renderWithSession(<Analyzing />, { ...twoPhotos(), goal: 'street at night' });
  await waitFor(() => expect(synthesize).toHaveBeenCalled());
  expect(vi.mocked(synthesize).mock.calls[0][3]).toBe('street at night');
});

it('renders the camera on the first render when synthesis is already pending', () => {
  vi.mocked(synthesize).mockReturnValue(new Promise(() => {}));
  renderWithSession(<Analyzing />, { ...analyzedState(), synthesis: { status: 'pending' } });
  expect(screen.getByTestId('camera-fill')).toBeInTheDocument();
  expect(screen.queryByText('2/2')).not.toBeInTheDocument();
});

it('retries the entire failed batch after a model error and keeps successful analyses', async () => {
  const result = { data: analysisFixture, meta: metaFixture, discarded: 0 };
  const failure = 'No endpoints found for the selected model';
  vi.mocked(analyzePhoto).mockImplementation(async (photo) => {
    if (['p3', 'p4'].includes(photo.id)) throw new ApiError(failure, 'model');
    return result;
  });
  vi.mocked(synthesize).mockResolvedValue({ data: synthesisFixture, meta: metaFixture, discarded: 0 });
  const { state } = renderWithSession(<Analyzing />, {
    ...initialState, photos: ['p1', 'p2', 'p3', 'p4'].map((id) => makePhoto(id)),
  });
  expect(await screen.findByText('The selected model is unavailable')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Open settings' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Continue with 2 analyzed photos' })).toBeInTheDocument();
  expect(synthesize).not.toHaveBeenCalled();

  vi.mocked(analyzePhoto).mockClear().mockResolvedValue(result);
  await userEvent.click(screen.getByRole('button', { name: 'Retry all failed photos (2)' }));
  await waitFor(() => expect(state().synthesis.status).toBe('done'));
  expect(vi.mocked(analyzePhoto).mock.calls.map(([photo]) => photo.id)).toEqual(['p3', 'p4']);
  expect(vi.mocked(synthesize).mock.calls[0][0]).toHaveLength(4);
});
