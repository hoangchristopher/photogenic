import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { buildProfile } from '../lib/profile';
import { listStyles, rememberStyle } from '../lib/styles';
import { initialState } from '../state/session';
import { analyzedState, synthesisFixture, synthesizedState } from '../test/fixtures';
import { renderWithSession } from '../test/utils';
import { resumeRoute, Welcome } from './Welcome';

const savedStyle = (name: string, id: string, day = 1) =>
  buildProfile({ name, id, now: new Date(Date.UTC(2026, 11, day)), about: { gear: { kind: 'phone', lenses: [] }, concepts: {} as never, skipped: false }, synthesis: synthesisFixture, selectedThemeIds: ['rule-of-thirds'], selectedGenres: [] });

describe('resumeRoute', () => {
  it('picks the furthest step reached', () => {
    expect(resumeRoute(initialState)).toBeNull();
    expect(resumeRoute({ ...initialState, about: { gear: null, concepts: {} as never, skipped: true } })).toBe('/select');
    expect(resumeRoute(analyzedState())).toBe('/analyzing');
    expect(resumeRoute(synthesizedState())).toBe('/summary');
    // A saved style is finished: it lives under Your styles, not behind Continue.
    expect(resumeRoute({ ...synthesizedState(), profile: savedStyle('Golden hills', 'a') })).toBeNull();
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

  it('offers to clear a style in progress, not "Start over", and asks first', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { state } = renderWithSession(<Welcome />, analyzedState());
    expect(screen.queryByRole('button', { name: /start over/i })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Clear Progress' }));
    expect(confirm).toHaveBeenCalledWith('Clear the style you’re building? Its photos and analysis will be deleted.');
    expect(state().photos.length).toBeGreaterThan(0);
    confirm.mockReturnValue(true);
    await userEvent.click(screen.getByRole('button', { name: 'Clear Progress' }));
    expect(state().photos).toEqual([]);
    expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /continue where you left off/i })).toBeNull();
    expect(window.location.hash).not.toBe('#/about');
    confirm.mockRestore();
  });

  it('treats a saved style as finished: only Start, with the style under Your styles', async () => {
    const profile = savedStyle('Golden hills', 'a');
    renderWithSession(<Welcome />, { ...synthesizedState(), profile });
    expect(screen.queryByRole('button', { name: /continue where you left off/i })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear Progress' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument();
    // A style saved before the list existed is added to it, so it isn't lost.
    expect(screen.getByRole('button', { name: 'Shoot with Golden hills' })).toBeInTheDocument();
    expect(listStyles().map((p) => p.id)).toEqual(['a']);
  });
});

describe('Your styles', () => {
  const style = savedStyle;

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
