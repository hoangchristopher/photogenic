// src/screens/Shoot.test.tsx
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/openrouter';
import { buildProfile } from '../lib/profile';
import { coachPhoto, hashFile, PhotoOpenError } from '../shoot/coach';
import { readGuidance } from '../shoot/guidance';
import { clearKeepers, forgetKeepersInMemoryForTests } from '../shoot/keepers';
import { measuredSettings, measureShot, type Measured } from '../shoot/measure';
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
// The browser here can't decode photos; the tests say what the phone measured instead.
vi.mock('../shoot/measure', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../shoot/measure')>()),
  measureShot: vi.fn(),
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

beforeEach(async () => {
  vi.resetAllMocks();
  resetCoachedForTests();
  await clearKeepers();
  vi.mocked(hashFile).mockImplementation(async (f) => (f as File).name);
  vi.mocked(measureShot).mockResolvedValue({ measured: null, settings: {} });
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

it('keeps the photo on screen with the move drawn on it, and the map behind Show Map', async () => {
  vi.mocked(coachPhoto).mockResolvedValue(left());
  renderWithSession(<Shoot />, withProfile());
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
  await screen.findByRole('heading', { name: 'Move a little left.' });
  expect(screen.getByRole('img', { name: 'Your last shot' })).toBeInTheDocument();
  expect(within(screen.getByRole('list', { name: 'Your move' })).getByRole('listitem')).toHaveTextContent('Chevrons on the left edge');
  expect(document.querySelector('.marks .chevrons.is-left')).not.toBeNull();
  expect(screen.queryByRole('img', { name: /^Top view/ })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Show Map' }));
  expect(screen.getByRole('img', { name: /^Top view: Move a little left\./ })).toBeInTheDocument();
  // The photo stays while the map is open.
  expect(screen.getByRole('img', { name: 'Your last shot' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Hide Map' }));
  expect(screen.queryByRole('img', { name: /^Top view/ })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Move a little left.' })).toBeInTheDocument();
});

it('Hide Marks shows the photo clean, and Show Marks brings the marks back', async () => {
  vi.mocked(coachPhoto).mockResolvedValue(left());
  renderWithSession(<Shoot />, withProfile());
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
  await screen.findByRole('heading', { name: 'Move a little left.' });
  await userEvent.click(screen.getByRole('button', { name: 'Hide Marks' }));
  expect(document.querySelector('.marks')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Show Marks' }));
  expect(document.querySelector('.marks .chevrons')).not.toBeNull();
});

it('offers no map for moving closer: the move is straight ahead', async () => {
  vi.mocked(coachPhoto).mockResolvedValue({ guidance: readGuidance({ direction: 'closer', reason: 'Fill the frame with her.' }), meta });
  renderWithSession(<Shoot />, withProfile());
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
  await screen.findByRole('heading', { name: 'Move a little closer.' });
  expect(document.querySelectorAll('.marks .corner.is-closer')).toHaveLength(4);
  expect(screen.queryByRole('button', { name: 'Show Map' })).not.toBeInTheDocument();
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
      .toEqual(['✓ Rule of thirds showing', 'Not yet: Deep focus']);
    expect(screen.queryByText(/fail|wrong|incorrect/i)).not.toBeInTheDocument();
  });

  it('lets the user overrule the coach with "I Like This One"', async () => {
    vi.mocked(coachPhoto).mockResolvedValue(checked('left', false, false));
    renderWithSession(<Shoot />, both());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    await userEvent.click(await screen.findByRole('button', { name: 'I Like This One' }));
    expect(screen.getByRole('heading', { name: 'Your call, and it counts.' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I Like This One' })).not.toBeInTheDocument();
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

  it('calls a shot that works your look even if the coach is strict about one theme', async () => {
    const strict = {
      guidance: readGuidance({ direction: 'left', reason: 'Center her on the road.', move: { distance_m: 0.5 },
        checks: { works: true, focus: 'ok', exposure: 'ok', level: 'ok', themes: [{ id: 'rule-of-thirds', showing: false }, { id: 'deep-focus', showing: true }] } }),
      meta,
    };
    vi.mocked(coachPhoto).mockResolvedValue(strict);
    renderWithSession(<Shoot />, both());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    expect(await screen.findByRole('heading', { name: 'This one has your look.' })).toBeInTheDocument();
    expect(screen.getByText(/Want to try one more\?/)).toHaveTextContent('Want to try one more? Move a little left. Center her on the road.');
  });

  it('works as before when the coach sends no checks', async () => {
    vi.mocked(coachPhoto).mockResolvedValue(left());
    renderWithSession(<Shoot />, both());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    expect(await screen.findByRole('heading', { name: 'Move a little left.' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Your look in this shot' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'I Like This One' })).toBeInTheDocument();
  });
});

describe('level', () => {
  const tilted = (direction: string) => ({
    guidance: readGuidance({
      direction, reason: 'The sea leans down to the right.',
      checks: { focus: 'ok', exposure: 'ok', level: 'tilted', horizon: { low_side: 'right', angle_deg: 2 }, themes: [{ id: 'rule-of-thirds', showing: true }] },
    }),
    meta,
  });

  it('asks to level the camera, with the turn drawn on the photo and the lean labeled as the coach’s guess', async () => {
    vi.mocked(coachPhoto).mockResolvedValue(tilted('hold'));
    renderWithSession(<Shoot />, withProfile());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    expect(await screen.findByRole('heading', { name: 'Level the camera.' })).toBeInTheDocument();
    expect(screen.getByText('The sea leans down to the right.')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'The coach’s estimate' })).getAllByRole('listitem').map((li) => li.textContent))
      .toEqual(['Guess: leans ≈ 2°', 'Turn clockwise ≈ 2°']);
    expect(document.querySelector('.marks .turn:not(.is-ccw)')).not.toBeNull();
    expect(screen.getByText('AI-generated')).toBeInTheDocument();
    expect(screen.queryByText('This one has your look.')).not.toBeInTheDocument();
    expect(screen.queryByText('Not quite level. On purpose?')).not.toBeInTheDocument();
    // A turn on the spot: nothing outside the frame to map.
    expect(screen.queryByRole('button', { name: 'Show Map' })).not.toBeInTheDocument();
  });

  it('levels first when the coach named a move anyway, and leaves out the move and subject tip', async () => {
    vi.mocked(coachPhoto).mockResolvedValue({
      guidance: readGuidance({
        direction: 'left', reason: 'Moving left will straighten the stairs.', move: { distance_m: 0.8 },
        subject: { say: 'Please stand in the middle of the path.' },
        checks: { focus: 'ok', exposure: 'ok', level: 'tilted', horizon: { low_side: 'left', angle_deg: 3 }, themes: [] },
      }),
      meta,
    });
    renderWithSession(<Shoot />, withProfile());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    expect(await screen.findByRole('heading', { name: 'Level the camera.' })).toBeInTheDocument();
    expect(screen.getByText('Turn the camera counterclockwise ≈ 3°.')).toBeInTheDocument();
    expect(screen.queryByText('Moving left will straighten the stairs.')).not.toBeInTheDocument();
    expect(screen.queryByText(/middle of the path/)).not.toBeInTheDocument();
  });
});

describe('measured on the phone', () => {
  const measured = (over: Partial<Measured> = {}): Measured => ({
    width: 6000, height: 4000, personFound: true, head: { x: 2800, y: 900, w: 300, h: 300 },
    sharpness: { sharpest: { score: 0.25, x: 0.8, y: 0.8 }, subject: 0.3 }, tilt: null, crop: [], distance: null, ...over,
  });
  const measure = (m: Measured) => vi.mocked(measureShot).mockResolvedValue({ measured: m, settings: measuredSettings(m) });
  const missedFocus = measured({ sharpness: { sharpest: { score: 0.25, x: 0.8, y: 0.8 }, subject: 0.65 } });
  const atKnees = measured({ crop: [{ joint: 'knees', edge: 'bottom', at: { x: 0.5, y: 1 }, span: [0.42, 0.58] }] });
  const posts = [{ x1: 0.29, y1: 0.27, x2: 0.27, y2: 0.69, length: 430 }, { x1: 0.83, y1: 0.31, x2: 0.8, y2: 0.81, length: 510 }];
  const tilted = (degrees: number) => ({ degrees, sd: 0.2, lines: posts });
  const works = (direction = 'hold', level: 'ok' | 'tilted' = 'ok') => ({
    guidance: readGuidance({
      direction, reason: 'Clear the tree from behind her head.', subject: { say: 'Look toward the light.' },
      checks: { works: true, focus: 'ok', exposure: 'ok', level, ...(level === 'tilted' ? { horizon: { low_side: 'left', angle_deg: 3 } } : {}), themes: [{ id: 'rule-of-thirds', showing: true }] },
    }),
    meta,
  });

  it('puts a missed focus ahead of the coach, even when the coach liked the shot, and marks it on the photo', async () => {
    measure(missedFocus);
    vi.mocked(coachPhoto).mockResolvedValue(works('left'));
    renderWithSession(<Shoot />, withProfile());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    expect(await screen.findByRole('heading', { name: 'Refocus on the face.' })).toBeInTheDocument();
    expect(screen.getByText('Focus landed on the lower right, not the face. Put the focus point on their eyes.')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Measured on this shot' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Face: soft', 'Sharpest spot']);
    expect(document.querySelector('.marks .face.is-alert')).not.toBeNull();
    // Measured, not the coach's opinion, and it comes alone: the style checks wait for the next shot.
    expect(screen.getByText('Measured')).toBeInTheDocument();
    expect(screen.queryByText('AI-generated')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Your look in this shot' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Look toward the light/)).not.toBeInTheDocument();
    // The coach is told, as evidence.
    expect(vi.mocked(coachPhoto).mock.calls[0][1]['Measured focus (full size)']).toBe('the face is clearly softer than the lower right, so focus missed the person');
  });

  it('says when a frame edge cuts the person at a joint, ahead of the coach’s move', async () => {
    measure(atKnees);
    vi.mocked(coachPhoto).mockResolvedValue(left());
    renderWithSession(<Shoot />, withProfile());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    expect(await screen.findByRole('heading', { name: 'Step back.' })).toBeInTheDocument();
    expect(screen.getByText('The bottom edge cuts them at the knees. Stop when their feet are in, with a little floor under them.')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Measured on this shot' })).getByRole('listitem')).toHaveTextContent('Cuts at the knees');
    // A bracket only where the edge crosses them, not a line along the whole edge.
    const bracket = document.querySelector<HTMLElement>('.marks .bracket.is-bottom')!;
    expect(bracket.style.left).toBe('42%');
    expect(bracket.style.width).toBe('16%');
    // Beside the words, a drawing of where the edge should land.
    expect(screen.getByRole('img', { name: 'Drawing of a whole person: the red line at the knees is where the edge is now; the dashed line a little below the feet is where to stop.' })).toBeInTheDocument();
  });

  it('says to step back from a face shot from too close, with the eye spacing it was measured from drawn on the photo', async () => {
    measure(measured({ distance: { meters: 0.45, eyes: [{ x: 2850, y: 1000 }, { x: 3150, y: 1000 }], from: 'pupils' }, crop: [{ joint: 'knees', edge: 'bottom', at: { x: 0.5, y: 1 }, span: [0.42, 0.58] }] }));
    vi.mocked(coachPhoto).mockResolvedValue(works('closer'));
    renderWithSession(<Shoot />, withProfile());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    expect(await screen.findByRole('heading', { name: 'Step back.' })).toBeInTheDocument();
    expect(screen.getByText(/Their face was about 45 cm from the camera, close enough to make the nose look bigger\./)).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Measured on this shot' })).getAllByRole('listitem').map((li) => li.textContent))
      .toEqual(['Face ≈ 45 cm from the camera', 'Ruler: the eye spacing it was measured from', 'Step back to ≈ 1.5 m']);
    expect(document.querySelector('.marks .ruler')).not.toBeNull();
    expect(screen.getByText('Measured')).toBeInTheDocument();
    expect(vi.mocked(coachPhoto).mock.calls[0][1]['Measured face distance']).toMatch(/^the face was ≈ 45 cm from the camera/);
    // The camera settings are read first, so the measurement can use the focal length.
    expect(vi.mocked(measureShot).mock.calls[0]).toHaveLength(2);
  });

  it('levels a tilted frame before fixing the crop', async () => {
    measure(atKnees);
    vi.mocked(coachPhoto).mockResolvedValue(works('hold', 'tilted'));
    renderWithSession(<Shoot />, withProfile());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    expect(await screen.findByRole('heading', { name: 'Level the camera.' })).toBeInTheDocument();
  });

  it('measures a tilted frame the coach called level, and draws the leaning edges on the photo', async () => {
    measure(measured({ tilt: tilted(2.4) }));
    vi.mocked(coachPhoto).mockResolvedValue(works('left'));
    renderWithSession(<Shoot />, withProfile());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    expect(await screen.findByRole('heading', { name: 'Level the camera.' })).toBeInTheDocument();
    expect(screen.getByText('Upright edges in your shot lean ≈ 2°. Turn the camera clockwise ≈ 2°.')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Measured on this shot' })).getAllByRole('listitem').map((li) => li.textContent))
      .toEqual(['Your edges lean ≈ 2°', 'Dashed lines: upright', 'Turn clockwise ≈ 2°']);
    expect(document.querySelectorAll('.lines .leaning')).toHaveLength(2);
    expect(document.querySelector('.marks .turn:not(.is-ccw)')).not.toBeNull();
    expect(vi.mocked(coachPhoto).mock.calls[0][1]['Measured level']).toBe('tilted: upright edges lean ≈ 2°, the horizon sits low on the right');
    await userEvent.click(screen.getByRole('button', { name: 'Shot details' }));
    expect(screen.getByText('Level, measured from straight edges: tilted: upright edges lean ≈ 2°, the horizon sits low on the right')).toBeInTheDocument();
  });

  it('overrules a coach that calls a measured-level frame tilted', async () => {
    measure({ ...atKnees, tilt: tilted(0.3) });
    vi.mocked(coachPhoto).mockResolvedValue(works('hold', 'tilted'));
    renderWithSession(<Shoot />, withProfile());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    expect(await screen.findByRole('heading', { name: 'Step back.' })).toBeInTheDocument();
  });

  it('keeps a liked shot calm and offers the measured fix as optional', async () => {
    measure(atKnees);
    vi.mocked(coachPhoto).mockResolvedValue(works());
    renderWithSession(<Shoot />, withProfile());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    await userEvent.click(await screen.findByRole('button', { name: 'I Like This One' }));
    expect(screen.getByRole('heading', { name: 'Your call, and it counts.' })).toBeInTheDocument();
    expect(screen.getByText(/Want to try one more\?/)).toHaveTextContent('Want to try one more? Step back. The bottom edge cuts them at the knees.');
  });

  it('shows a good shot as the photo with what passed marked, instead of a move diagram', async () => {
    measure(measured({ tilt: { degrees: 0.4, sd: 0.2, lines: posts } }));
    vi.mocked(coachPhoto).mockResolvedValue(works('left'));
    renderWithSession(<Shoot />, withProfile());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    expect(await screen.findByRole('heading', { name: 'This one has your look.' })).toBeInTheDocument();
    const key = screen.getByRole('list', { name: 'Measured on this shot' });
    expect(within(key).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Face: sharp', 'Level', 'No joint cut']);
    expect(document.querySelectorAll('.face.is-pass, .lines .straight')).toHaveLength(3);
    // The coach's optional move stays a line of text: no move drawn on a good shot, and no map.
    expect(screen.getByText(/Want to try one more\?/)).toHaveTextContent('Want to try one more? Move a little left.');
    expect(document.querySelector('.marks .chevrons')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show Map' })).not.toBeInTheDocument();
  });

  it('marks only what passed on a liked shot, not the measured problem', async () => {
    measure(atKnees);
    vi.mocked(coachPhoto).mockResolvedValue(works());
    renderWithSession(<Shoot />, withProfile());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    await userEvent.click(await screen.findByRole('button', { name: 'I Like This One' }));
    expect(within(screen.getByRole('list', { name: 'Measured on this shot' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Face: sharp']);
    expect(screen.queryByText('Cuts at the knees')).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /Drawing of a whole person/ })).not.toBeInTheDocument();
  });

  it('shows just the photo for a good shot nothing could be measured on', async () => {
    vi.mocked(coachPhoto).mockResolvedValue(works());
    renderWithSession(<Shoot />, withProfile());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    expect(await screen.findByRole('heading', { name: 'This one has your look.' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Your last shot' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Measured on this shot' })).not.toBeInTheDocument();
    // Nothing is marked, so there is nothing to hide.
    expect(screen.queryByRole('button', { name: 'Hide Marks' })).not.toBeInTheDocument();
  });

  it('calls the shot your look when the coach liked it and nothing measured says otherwise', async () => {
    measure(measured());
    vi.mocked(coachPhoto).mockResolvedValue(works());
    renderWithSession(<Shoot />, withProfile());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo());
    expect(await screen.findByRole('heading', { name: 'This one has your look.' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Shot details' }));
    expect(screen.getByText('Focus, checked at full size: the face is sharp')).toBeInTheDocument();
    expect(screen.getByText('Framing: no frame edge cuts the person at a joint')).toBeInTheDocument();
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
  expect(screen.getByRole('button', { name: 'Shot details' })).toBeDisabled();
  finishRead('second');
  await screen.findByRole('heading', { name: 'Move a little left.' });
  expect(vi.mocked(coachPhoto).mock.calls[1][0]).toBe(second);
});

it('opens quick coaching without a saved profile and returns home', async () => {
  window.location.hash = '#/shoot/quick';
  renderWithSession(<Shoot quick />, synthesizedState());
  expect(screen.getByText(/Coaching toward/)).toHaveTextContent('Clear subject and framing');
  await userEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(window.location.hash).toBe('#/');
});

it('compares distinct shots with their filenames and liked state without another call', async () => {
  vi.mocked(coachPhoto).mockResolvedValue(left());
  renderWithSession(<Shoot />, withProfile());
  await userEvent.upload(screen.getByLabelText('Add Photo'), photo('first.jpg'));
  await userEvent.click(await screen.findByRole('button', { name: 'I Like This One' }));
  await userEvent.upload(screen.getByLabelText('Next Shot'), photo('first.jpg'));
  await userEvent.click(screen.getByRole('button', { name: 'Shot details' }));
  expect(screen.queryByRole('button', { name: 'Compare last two shots' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Done' }));
  await userEvent.upload(screen.getByLabelText('Next Shot'), photo('second.jpg'));
  await screen.findByRole('heading', { name: 'Move a little left.' });
  await userEvent.click(screen.getByRole('button', { name: 'Shot details' }));
  await userEvent.click(screen.getByRole('button', { name: 'Compare last two shots' }));
  expect(screen.getByText('Previous · first.jpg · Liked')).toBeInTheDocument();
  expect(screen.getByText('Current · second.jpg')).toBeInTheDocument();
  expect(coachPhoto).toHaveBeenCalledTimes(2);
});

describe('finishing the shoot', () => {
  const nav = navigator as Navigator & { share?: unknown; canShare?: unknown };
  const canShare = (share: ReturnType<typeof vi.fn>) => Object.assign(nav, { share, canShare: () => true });
  afterEach(() => {
    delete nav.share;
    delete nav.canShare;
    vi.restoreAllMocks();
  });

  async function likeShots(...names: string[]) {
    vi.mocked(coachPhoto).mockResolvedValue(left());
    const view = renderWithSession(<Shoot />, withProfile());
    for (const [i, name] of names.entries()) {
      await userEvent.upload(screen.getByLabelText(i ? 'Next Shot' : 'Add Photo'), photo(name));
      await screen.findByRole('heading', { name: 'Move a little left.' });
      await userEvent.click(screen.getByRole('button', { name: 'I Like This One' }));
    }
    return view;
  }
  const openReview = async (count: number) => {
    await userEvent.click(await screen.findByRole('button', { name: `Finish Shoot, ${count} liked` }));
    return screen.getByRole('dialog', { name: 'Finish Shoot' });
  };

  it('shows no Finish Shoot button until a shot is liked', async () => {
    vi.mocked(coachPhoto).mockResolvedValue(left());
    renderWithSession(<Shoot />, withProfile());
    await userEvent.upload(screen.getByLabelText('Add Photo'), photo('one.jpg'));
    await screen.findByRole('heading', { name: 'Move a little left.' });
    expect(screen.queryByRole('button', { name: /Finish Shoot/ })).toBeNull();
  });

  it('opens with every liked shot checked and saves only the ones left checked', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    canShare(share);
    await likeShots('one.jpg', 'two.jpg', 'three.jpg');
    const review = await openReview(3);
    const boxes = within(review).getAllByRole('checkbox');
    expect(boxes.map((b) => [b.getAttribute('aria-label'), (b as HTMLInputElement).checked])).toEqual([
      ['Keep one.jpg', true], ['Keep two.jpg', true], ['Keep three.jpg', true],
    ]);
    await userEvent.click(within(review).getByRole('checkbox', { name: 'Keep two.jpg' }));
    await userEvent.click(within(review).getByRole('button', { name: 'Save 2 Photos' }));
    expect((share.mock.calls[0]![0] as { files: File[] }).files.map((f) => f.name)).toEqual(['one.jpg', 'three.jpg']);
    expect(await within(review).findByText('Saved 2 photos.')).toBeInTheDocument();
    expect(coachPhoto).toHaveBeenCalledTimes(3);
  });

  it('cannot save with every photo unchecked', async () => {
    await likeShots('one.jpg');
    const review = await openReview(1);
    await userEvent.click(within(review).getByRole('checkbox', { name: 'Keep one.jpg' }));
    expect(within(review).getByRole('button', { name: 'Save 0 Photos' })).toBeDisabled();
  });

  it('keeps everything when the share sheet is closed without saving', async () => {
    canShare(vi.fn().mockRejectedValue(new DOMException('closed', 'AbortError')));
    await likeShots('one.jpg');
    const review = await openReview(1);
    await userEvent.click(within(review).getByRole('button', { name: 'Save 1 Photo' }));
    expect(within(review).queryByRole('alert')).toBeNull();
    expect(within(review).getByRole('checkbox', { name: 'Keep one.jpg' })).toBeChecked();
  });

  it('says so when the share sheet cannot open', async () => {
    canShare(vi.fn().mockRejectedValue(new DOMException('too much', 'NotAllowedError')));
    await likeShots('one.jpg');
    const review = await openReview(1);
    await userEvent.click(within(review).getByRole('button', { name: 'Save 1 Photo' }));
    expect(await within(review).findByRole('alert')).toHaveTextContent('Couldn’t open the share sheet.');
  });

  it('asks before clearing photos that were never saved', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await likeShots('one.jpg', 'two.jpg');
    const review = await openReview(2);
    await userEvent.click(within(review).getByRole('button', { name: 'Done, Clear This Shoot' }));
    expect(confirm).toHaveBeenCalledWith('Clear 2 liked photos without saving them?');
    expect(screen.getByRole('dialog', { name: 'Finish Shoot' })).toBeInTheDocument();
    confirm.mockReturnValue(true);
    await userEvent.click(within(review).getByRole('button', { name: 'Done, Clear This Shoot' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Finish Shoot/ })).toBeNull());
    expect(screen.getByRole('button', { name: 'I Like This One' })).toBeInTheDocument();
  });

  it('clears without asking once the photos are saved', async () => {
    canShare(vi.fn().mockResolvedValue(undefined));
    const confirm = vi.spyOn(window, 'confirm');
    await likeShots('one.jpg');
    const review = await openReview(1);
    await userEvent.click(within(review).getByRole('button', { name: 'Save 1 Photo' }));
    await within(review).findByText('Saved 1 photo.');
    await userEvent.click(within(review).getByRole('button', { name: 'Done, Clear This Shoot' }));
    expect(confirm).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('button', { name: /Finish Shoot/ })).toBeNull());
  });

  it('downloads the photos on a browser that cannot share them', async () => {
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    await likeShots('one.jpg', 'two.jpg');
    const review = await openReview(2);
    await userEvent.click(within(review).getByRole('button', { name: 'Save 2 Photos' }));
    expect(names).toEqual(['one.jpg', 'two.jpg']);
    expect(await within(review).findByText('Downloaded 2 photos.')).toBeInTheDocument();
  });

  it('remembers liked shots after a reload', async () => {
    const { unmount } = await likeShots('one.jpg');
    await screen.findByRole('button', { name: 'Finish Shoot, 1 liked' });
    unmount();
    resetCoachedForTests();
    forgetKeepersInMemoryForTests();
    renderWithSession(<Shoot />, withProfile());
    expect(await screen.findByRole('button', { name: 'Finish Shoot, 1 liked' })).toBeInTheDocument();
  });
});
