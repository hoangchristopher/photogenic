import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { chatJSON, getCostLog, resetCostLog } from '../lib/openrouter';
import { buildProfile } from '../lib/profile';
import { saveSettings } from '../lib/settings';
import { synthesisFixture, synthesizedState } from '../test/fixtures';
import { renderWithSession } from '../test/utils';
import { Saved } from './Saved';

const withProfile = (goal?: string) => {
  const profile = buildProfile({ name: 'Golden hills', about: null, synthesis: synthesisFixture, selectedThemeIds: ['rule-of-thirds'], selectedGenres: [], goal });
  return { ...synthesizedState(), profile };
};

it('shows the style and goes to the coach', async () => {
  window.location.hash = '#/saved';
  renderWithSession(<Saved />, withProfile());
  expect(screen.getByText('Golden hills')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Start shooting →' }));
  expect(window.location.hash).toBe('#/shoot');
});

it('no longer offers a QR code, link, or .json', () => {
  renderWithSession(<Saved />, withProfile());
  expect(screen.queryByRole('img', { name: /QR/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Copy link/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /\.json/i })).not.toBeInTheDocument();
});

it('shows the goal in the profile card when the profile has one', () => {
  renderWithSession(<Saved />, withProfile('Portraits at dusk'));
  expect(screen.getByText('Your goal: “Portraits at dusk”')).toBeInTheDocument();
});

it('Back to Home clears the cost log so the next run starts at zero', async () => {
  resetCostLog();
  saveSettings({ apiKey: 'sk-or-test' });
  const body = { model: 'm', choices: [{ message: { content: '{}' } }], usage: { cost: 0.001 } };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, statusText: 'ok', json: async () => body } as unknown as Response));
  await chatJSON({ op: 'x', system: 's', user: 'u' }, (raw) => raw);
  expect(getCostLog()).toHaveLength(1);
  renderWithSession(<Saved />, withProfile());
  await userEvent.click(screen.getByRole('button', { name: 'Back to Home' }));
  expect(getCostLog()).toHaveLength(0);
  expect(window.location.hash).toBe('#/');
});

it('Back returns to /confirm', async () => {
  window.location.hash = '#/here';
  renderWithSession(<Saved />, withProfile());
  await userEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(window.location.hash).toBe('#/confirm');
});
