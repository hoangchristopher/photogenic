// src/screens/Shoot.test.tsx
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/openrouter';
import { buildProfile } from '../lib/profile';
import { coachPhoto, hashFile, PhotoOpenError } from '../shoot/coach';
import { readGuidance } from '../shoot/guidance';
import type { SessionState } from '../state/session';
import { synthesisFixture, synthesizedState } from '../test/fixtures';
import { renderWithSession } from '../test/utils';
import type { AboutAnswers } from '../types';
import { defaultConcepts } from '../lib/level';
import { resetCoachedForTests, Shoot } from './Shoot';

vi.mock('../shoot/coach', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../shoot/coach')>()),
  coachPhoto: vi.fn(),
  hashFile: vi.fn(),
}));

const meta = { model: 'google/gemini-3.1-flash-lite', ms: 900, cost: 0.0012 };
const left = () => ({ guidance: readGuidance({ direction: 'left', reason: 'Clear the tree from behind her head.' }), meta });

function withProfile(about: AboutAnswers | null = null): SessionState {
  const profile = buildProfile({ name: 'Golden hills', about, synthesis: synthesisFixture, selectedThemeIds: ['rule-of-thirds'], selectedGenres: [] });
  return { ...synthesizedState(), about, profile };
}
const phone: AboutAnswers = { gear: { kind: 'phone', lenses: [] }, concepts: defaultConcepts(), skipped: false };
const camera: AboutAnswers = { gear: { kind: 'camera', lenses: [] }, concepts: defaultConcepts(), skipped: false };
const photo = (name = 'a.jpg') => new File(['bytes-' + name], name, { type: 'image/jpeg' });

beforeEach(() => {
  vi.resetAllMocks();
  resetCoachedForTests();
  vi.mocked(hashFile).mockImplementation(async (f) => (f as File).name);
  URL.createObjectURL = vi.fn(() => 'blob:shot');
  URL.revokeObjectURL = vi.fn();
  window.location.hash = '#/shoot';
});

it('coaches a new shot automatically and labels the suggestion as AI', async () => {
  vi.mocked(coachPhoto).mockResolvedValue(left());
  renderWithSession(<Shoot />, withProfile());
  expect(screen.getByText('Take your first shot.')).toBeInTheDocument();
  expect(screen.getByText(/Coaching toward/)).toHaveTextContent('Coaching toward Golden hills.');
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
  expect(await screen.findByRole('heading', { name: 'Move a little left.' })).toBeInTheDocument();
  expect(screen.getByText('Clear the tree from behind her head.')).toBeInTheDocument();
  expect(screen.getByText('AI-generated')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Spent/ })).toBeInTheDocument();
  expect(coachPhoto).toHaveBeenCalledTimes(1);
});

it('never pays twice for the same photo', async () => {
  vi.mocked(coachPhoto).mockResolvedValue(left());
  renderWithSession(<Shoot />, withProfile());
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo('same.jpg'));
  await screen.findByRole('heading', { name: 'Move a little left.' });
  await userEvent.upload(screen.getByLabelText('Next Shot'), photo('same.jpg'));
  await screen.findByRole('heading', { name: 'Move a little left.' });
  expect(coachPhoto).toHaveBeenCalledTimes(1);
});

it('does not retry a timeout by itself, and Try again warns about cost', async () => {
  vi.mocked(coachPhoto).mockRejectedValue(new ApiError('The AI took too long to answer (over 45 seconds).', 'timeout'));
  renderWithSession(<Shoot />, withProfile());
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
  expect(await screen.findByRole('heading', { name: 'Couldn’t confirm the suggestion.' })).toBeInTheDocument();
  expect(coachPhoto).toHaveBeenCalledTimes(1);
  await userEvent.upload(screen.getByLabelText('Next Shot'), photo());
  expect(await screen.findByRole('button', { name: 'Try again (may cost another request)' })).toBeInTheDocument();
  expect(coachPhoto).toHaveBeenCalledTimes(1);
  vi.mocked(coachPhoto).mockResolvedValue(left());
  await userEvent.click(screen.getByRole('button', { name: 'Try again (may cost another request)' }));
  await screen.findByRole('heading', { name: 'Move a little left.' });
  expect(coachPhoto).toHaveBeenCalledTimes(2);
});

it('offers Open settings for key errors', async () => {
  vi.mocked(coachPhoto).mockRejectedValue(new ApiError('OpenRouter rejected the key (bad). Check it in ⚙ Settings.', 'auth'));
  const opened = vi.fn();
  window.addEventListener('photogenic:open-settings', opened);
  renderWithSession(<Shoot />, withProfile());
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
  await userEvent.click(await screen.findByRole('button', { name: 'Open settings' }));
  expect(opened).toHaveBeenCalled();
  window.removeEventListener('photogenic:open-settings', opened);
});

it('explains an unreadable photo without any cost', async () => {
  vi.mocked(coachPhoto).mockRejectedValue(new PhotoOpenError());
  renderWithSession(<Shoot />, withProfile());
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
  expect(await screen.findByText('This photo couldn’t be opened. Try another.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Try again/ })).not.toBeInTheDocument();
});

it('waits for Get Guidance when Coach After Every Shot is off', async () => {
  localStorage.setItem('photogenic-shoot-auto', 'off');
  vi.mocked(coachPhoto).mockResolvedValue(left());
  renderWithSession(<Shoot />, withProfile());
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
  expect(await screen.findByRole('heading', { name: 'Shot added.' })).toBeInTheDocument();
  expect(coachPhoto).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Get Guidance' }));
  await screen.findByRole('heading', { name: 'Move a little left.' });
});

it('labels the photo button by gear, and opens the camera for phones', () => {
  const { unmount } = renderWithSession(<Shoot />, withProfile(phone));
  expect(screen.getByLabelText('Take Photo')).toHaveAttribute('capture', 'environment');
  unmount();
  renderWithSession(<Shoot />, withProfile(camera));
  expect(screen.getByLabelText('Import Photo')).not.toHaveAttribute('capture');
});

it('switches between Map and Easy and remembers the choice', async () => {
  vi.mocked(coachPhoto).mockResolvedValue(left());
  renderWithSession(<Shoot />, withProfile());
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
  await screen.findByRole('img', { name: /^Top view: Move a little left\./ });
  await userEvent.click(screen.getByRole('button', { name: 'Easy' }));
  expect(screen.getByRole('img', { name: 'Move a little left.' })).toBeInTheDocument();
  expect(localStorage.getItem('photogenic-shoot-view')).toBe('easy');
});

it('Back returns to Saved', async () => {
  renderWithSession(<Shoot />, withProfile());
  await userEvent.click(screen.getByRole('button', { name: 'Back' }));
  await waitFor(() => expect(window.location.hash).toBe('#/saved'));
});

it('a double pick while the photo is being read sends one request', async () => {
  vi.mocked(coachPhoto).mockResolvedValue(left());
  let release: (id: string) => void = () => {};
  vi.mocked(hashFile).mockImplementation(() => new Promise<string>((r) => { release = r; }));
  renderWithSession(<Shoot />, withProfile());
  const input = screen.getByLabelText('Add Photo');
  await userEvent.upload(input, photo('same.jpg'));
  await userEvent.upload(input, photo('same.jpg'));
  release('same.jpg');
  await screen.findByRole('heading', { name: 'Move a little left.' });
  expect(coachPhoto).toHaveBeenCalledTimes(1);
});

it('shows a problem when the photo cannot be read at all', async () => {
  vi.mocked(hashFile).mockRejectedValue(new Error('disk gone'));
  renderWithSession(<Shoot />, withProfile());
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
  expect(await screen.findByText('Couldn’t get a suggestion.')).toBeInTheDocument();
  expect(screen.getByText(/disk gone/)).toBeInTheDocument();
  expect(coachPhoto).not.toHaveBeenCalled();
});

it('after a key error, Get Guidance coaches the current photo', async () => {
  vi.mocked(coachPhoto).mockRejectedValue(new ApiError('OpenRouter rejected the key (bad). Check it in ⚙ Settings.', 'auth'));
  renderWithSession(<Shoot />, withProfile());
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
  const again = await screen.findByRole('button', { name: 'Get Guidance' });
  vi.mocked(coachPhoto).mockResolvedValue(left());
  await userEvent.click(again);
  expect(await screen.findByRole('heading', { name: 'Move a little left.' })).toBeInTheDocument();
  expect(coachPhoto).toHaveBeenCalledTimes(2);
});

it('a server error is a definite failure with a plain Try again', async () => {
  vi.mocked(coachPhoto).mockRejectedValue(new ApiError('OpenRouter had a problem (500).', 'server'));
  renderWithSession(<Shoot />, withProfile());
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo('s.jpg'));
  expect(await screen.findByRole('heading', { name: 'The coach couldn’t answer.' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /may cost another request/ })).not.toBeInTheDocument();
  vi.mocked(coachPhoto).mockResolvedValue(left());
  await userEvent.upload(screen.getByLabelText('Next Shot'), photo('s.jpg'));
  await screen.findByRole('heading', { name: 'Move a little left.' });
  expect(coachPhoto).toHaveBeenCalledTimes(2);
});

it('remembers coached photos after leaving and returning to Shoot', async () => {
  vi.mocked(coachPhoto).mockResolvedValue(left());
  const session = withProfile(); // the same saved style, as when going Back and Start shooting again
  const first = renderWithSession(<Shoot />, session);
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo('m.jpg'));
  await screen.findByRole('heading', { name: 'Move a little left.' });
  first.unmount();
  renderWithSession(<Shoot />, session);
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo('m.jpg'));
  await screen.findByRole('heading', { name: 'Move a little left.' });
  expect(coachPhoto).toHaveBeenCalledTimes(1);
});

it('coaches the same photo again after the style changes', async () => {
  vi.mocked(coachPhoto).mockResolvedValue(left());
  const first = renderWithSession(<Shoot />, withProfile());
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo('m.jpg'));
  await screen.findByRole('heading', { name: 'Move a little left.' });
  first.unmount();
  renderWithSession(<Shoot />, withProfile()); // a re-confirmed style gets a new id
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo('m.jpg'));
  await screen.findByRole('heading', { name: 'Move a little left.' });
  expect(coachPhoto).toHaveBeenCalledTimes(2);
});

it('keeps the previous photo visible when the next one cannot be read', async () => {
  vi.mocked(coachPhoto).mockResolvedValue(left());
  renderWithSession(<Shoot />, withProfile());
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo('p.jpg'));
  await screen.findByRole('heading', { name: 'Move a little left.' });
  vi.mocked(hashFile).mockRejectedValue(new Error('disk gone'));
  await userEvent.upload(screen.getByLabelText('Next Shot'), photo('q.jpg'));
  expect(await screen.findByText('Couldn’t get a suggestion.')).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'Your last shot' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Try again/ })).not.toBeInTheDocument();
});

it('keeps the stage inside the sized body cell (a size container collapses to 0 px without one)', () => {
  const { container } = renderWithSession(<Shoot />, withProfile());
  expect(container.querySelector('.shoot > .shoot-body > .stage')).not.toBeNull();
});

describe('your look', () => {
  // One profile for the whole block: theme switches are remembered per style (profile id).
  const profile = buildProfile({ name: 'Golden hills', about: null, synthesis: synthesisFixture, selectedThemeIds: ['rule-of-thirds', 'deep-focus'], selectedGenres: [] });
  const both = (): SessionState => ({ ...synthesizedState(), profile });
  const checked = (direction: string, thirds: boolean, focus: boolean) => ({
    guidance: readGuidance({ direction, reason: 'Clear the tree from behind her head.', checks: { focus: 'ok', exposure: 'ok', themes: [{ id: 'rule-of-thirds', showing: thirds }, { id: 'deep-focus', showing: focus }] } }),
    meta,
  });

  it('says the shot has your look, lists what shows, and keeps the move optional', async () => {
    vi.mocked(coachPhoto).mockResolvedValue(checked('left', true, true));
    renderWithSession(<Shoot />, both());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    expect(await screen.findByRole('heading', { name: 'This one has your look.' })).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Your look in this shot' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['✓ Rule of thirds showing', '✓ Deep focus showing']);
    expect(screen.getByText(/Want to try one more\?/)).toHaveTextContent('Want to try one more? Move a little left. Clear the tree from behind her head.');
    expect(screen.getByText('AI-generated')).toBeInTheDocument();
  });

  it('shows the move first, without a fail tone, when the look isn’t there yet', async () => {
    vi.mocked(coachPhoto).mockResolvedValue(checked('left', true, false));
    renderWithSession(<Shoot />, both());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    expect(await screen.findByRole('heading', { name: 'Move a little left.' })).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Your look in this shot' })).getAllByRole('listitem').map((li) => li.textContent))
      .toEqual(['✓ Rule of thirds showing', '· Deep focus not showing yet']);
    expect(screen.queryByText(/fail|wrong|incorrect/i)).not.toBeInTheDocument();
  });

  it('lets the user overrule the coach with "I like this one"', async () => {
    vi.mocked(coachPhoto).mockResolvedValue(checked('left', false, false));
    renderWithSession(<Shoot />, both());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    await userEvent.click(await screen.findByRole('button', { name: 'I like this one' }));
    expect(screen.getByRole('heading', { name: 'Your call, and it counts.' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I like this one' })).not.toBeInTheDocument();
    expect(screen.getByText(/Want to try one more\?/)).toBeInTheDocument();
  });

  it('explains once that the coach compares with the chosen style, not a right photo', async () => {
    vi.mocked(coachPhoto).mockResolvedValue(checked('left', true, true));
    renderWithSession(<Shoot />, both());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo('one.jpg'));
    expect(await screen.findByText(/not to a .right. photo/)).toBeInTheDocument();
    await userEvent.upload(screen.getByLabelText('Next Shot'), photo('two.jpg'));
    await screen.findByRole('heading', { name: 'This one has your look.' });
    expect(screen.queryByText(/not to a .right. photo/)).not.toBeInTheDocument();
  });

  it('coaches and checks only the themes left on in settings, and remembers the choice', async () => {
    vi.mocked(coachPhoto).mockResolvedValue(checked('left', true, false));
    const { unmount } = renderWithSession(<Shoot />, both());
    await userEvent.click(screen.getByRole('button', { name: 'Shoot settings' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Deep focus' }));
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    await screen.findByRole('heading', { name: 'This one has your look.' });
    expect(vi.mocked(coachPhoto).mock.calls[0][2].themes.map((t) => t.id)).toEqual(['rule-of-thirds']);
    expect(within(screen.getByRole('list', { name: 'Your look in this shot' })).getAllByRole('listitem')).toHaveLength(1);
    unmount();
    renderWithSession(<Shoot />, both());
    await userEvent.click(screen.getByRole('button', { name: 'Shoot settings' }));
    expect(screen.getByRole('checkbox', { name: 'Deep focus' })).not.toBeChecked();
  });

  it('works as before when the coach sends no checks', async () => {
    vi.mocked(coachPhoto).mockResolvedValue(left());
    renderWithSession(<Shoot />, both());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    expect(await screen.findByRole('heading', { name: 'Move a little left.' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Your look in this shot' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'I like this one' })).toBeInTheDocument();
  });
});

it('hides the old shot and its advice while opening the next file', async () => {
  vi.mocked(coachPhoto).mockResolvedValue(left());
  renderWithSession(<Shoot />, withProfile());
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo('first.jpg'));
  await screen.findByRole('heading', { name: 'Move a little left.' });
  let finishRead!: (hash: string) => void;
  vi.mocked(hashFile).mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
  const second = photo('second.jpg');
  await userEvent.upload(screen.getByLabelText('Next Shot'), second);
  expect(screen.getByText('second.jpg')).toBeInTheDocument();
  expect(screen.queryByRole('img', { name: 'Your last shot' })).not.toBeInTheDocument();
  expect(screen.queryByText('Move a little left.')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Last Shot' })).toBeDisabled();
  finishRead('second');
  await screen.findByRole('heading', { name: 'Move a little left.' });
  expect(vi.mocked(coachPhoto).mock.calls[1][0]).toBe(second);
});
