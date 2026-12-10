import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import App from './App';
import { openSettings } from './lib/events';
import { synthesize } from './ai/synthesize';
import { getSettings, saveSettings } from './lib/settings';
import { saveSession } from './lib/store';
import { synthesizedState } from './test/fixtures';

vi.mock('./ai/analyzePhoto', () => ({ analyzePhoto: vi.fn() }));
vi.mock('./ai/synthesize', () => ({ synthesize: vi.fn() }));
vi.mock('./ai/annotate', () => ({ annotate: vi.fn() }));

it('opens settings when there is no key, and saving a key closes it', async () => {
  vi.stubEnv('VITE_OPENROUTER_KEY', '');
  const user = userEvent.setup();
  render(<App />);
  const dialog = await screen.findByRole('dialog', { name: 'Settings' });
  expect(within(dialog).getByText(/an OpenRouter key or an OpenAI project key/i)).toBeInTheDocument();
  await user.type(within(dialog).getByLabelText(/^API key$/i), 'sk-or-abc');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(getSettings().apiKey).toBe('sk-or-abc');
});

it('shows the wordmark and cost, and redirects unknown routes home', async () => {
  saveSettings({ apiKey: 'sk-or-test' });
  window.location.hash = '#/nowhere';
  render(<App />);
  expect(await screen.findByText('PhotoGENic')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /spent \$0\.00/i })).toBeInTheDocument();
  await waitFor(() => expect(window.location.hash).toBe('#/'));
});

it('opens settings when the open-settings event fires', async () => {
  saveSettings({ apiKey: 'sk-or-test' });
  render(<App />);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  act(() => openSettings());
  expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
});

it('returns to the summary with a notice when regenerating fails', async () => {
  saveSettings({ apiKey: 'sk-or-test' });
  vi.mocked(synthesize).mockRejectedValue(new Error('boom'));
  await saveSession(synthesizedState());
  window.location.hash = '#/summary';
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: /regenerate/i }));
  expect(await screen.findByText(/Regenerating didn't work \(boom\)/)).toBeInTheDocument();
  await waitFor(() => expect(window.location.hash).toBe('#/summary'));
});

it('redirects #/shoot onward when no style is saved', async () => {
  window.location.hash = '#/shoot';
  render(<App />);
  await waitFor(() => expect(window.location.hash).not.toBe('#/shoot'));
});

it('Back to Home on the Saved page lands on the home screen, not the photo picker', async () => {
  saveSettings({ apiKey: 'sk-or-test' });
  const { buildProfile } = await import('./lib/profile');
  const { synthesisFixture } = await import('./test/fixtures');
  const profile = buildProfile({ name: 'Golden hills', about: null, synthesis: synthesisFixture, selectedThemeIds: ['rule-of-thirds'], selectedGenres: [] });
  await saveSession({ ...synthesizedState(), profile });
  window.location.hash = '#/saved';
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: 'Back to Home' }));
  expect(await screen.findByRole('heading', { name: 'Find the style you keep saving.' })).toBeInTheDocument();
  // Give any redirect a chance to fire before checking where we ended up.
  await new Promise((r) => setTimeout(r, 50));
  expect(window.location.hash).toBe('#/');
});
