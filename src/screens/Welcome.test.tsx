import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { buildProfile } from '../lib/profile';
import { listStyles, rememberStyle } from '../lib/styles';
import { initialState } from '../state/session';
import { analyzedState, synthesisFixture, synthesizedState } from '../test/fixtures';
import { renderWithSession } from '../test/utils';
import { resumeRoute, Welcome } from './Welcome';

describe('resumeRoute', () => {
  it('picks the furthest step reached', () => {
    expect(resumeRoute(initialState)).toBeNull();
    expect(resumeRoute({ ...initialState, about: { gear: null, concepts: {} as never, skipped: true } })).toBe('/select');
    expect(resumeRoute(analyzedState())).toBe('/analyzing');
    expect(resumeRoute(synthesizedState())).toBe('/summary');
  });
});

describe('Welcome', () => {
  it('starts a new session at About you', async () => {
    renderWithSession(<Welcome />);
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(window.location.hash).toBe('#/about');
  });

  it('offers to continue an existing session', async () => {
    renderWithSession(<Welcome />, analyzedState());
    await userEvent.click(screen.getByRole('button', { name: /continue where you left off/i }));
    expect(window.location.hash).toBe('#/analyzing');
  });
});

describe('Your styles', () => {
  const style = (name: string, id: string, day: number) =>
    buildProfile({ name, id, now: new Date(Date.UTC(2026, 11, day)), about: { gear: { kind: 'phone', lenses: [] }, concepts: {} as never, skipped: false }, synthesis: synthesisFixture, selectedThemeIds: ['rule-of-thirds'], selectedGenres: [] });

  it('is hidden until a style is saved', () => {
    renderWithSession(<Welcome />);
    expect(screen.queryByRole('heading', { name: 'Your styles' })).toBeNull();
  });

  it('lists saved styles, newest first, and shoots with the one picked', async () => {
    rememberStyle(style('Golden hills', 'a', 1));
    rememberStyle(style('Night city', 'b', 2));
    const { state } = renderWithSession(<Welcome />);
    const list = screen.getByRole('list', { name: 'Your styles' });
    expect(within(list).getAllByRole('heading').map((h) => h.textContent)).toEqual(['Night city', 'Golden hills']);
    expect(within(list).getAllByText('Rule of thirds')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Shoot with Golden hills' }));
    expect(state().profile?.id).toBe('a');
    expect(window.location.hash).toBe('#/shoot');
  });

  it('removes a style from the list', async () => {
    rememberStyle(style('Golden hills', 'a', 1));
    rememberStyle(style('Night city', 'b', 2));
    renderWithSession(<Welcome />);
    await userEvent.click(screen.getByRole('button', { name: 'Remove Night city' }));
    expect(screen.queryByText('Night city')).toBeNull();
    expect(listStyles().map((p) => p.id)).toEqual(['a']);
  });
});
