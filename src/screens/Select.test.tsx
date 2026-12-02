import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { readExif } from '../lib/exif';
import { prepareImage } from '../lib/images';
import { analyzedState, makePhoto, synthesizedState } from '../test/fixtures';
import { renderWithSession } from '../test/utils';
import { Select } from './Select';

vi.mock('../lib/images', () => ({ prepareImage: vi.fn() }));
vi.mock('../lib/exif', () => ({ readExif: vi.fn() }));

beforeEach(() => {
  vi.mocked(prepareImage).mockImplementation(async (file) => ({
    full: `data:full-${(file as File).name}`,
    thumb: `data:thumb-${(file as File).name}`,
    width: 1024,
    height: 768,
  }));
  vi.mocked(readExif).mockImplementation(async (file) => ((file as File).name === 'a.jpg' ? { aperture: 'f/2.8' } : null));
});

const file = (name: string) => new File(['x'], name, { type: 'image/jpeg' });

it('adds photos, selects them, and needs at least two to analyze', async () => {
  const user = userEvent.setup();
  const { state } = renderWithSession(<Select />);
  const analyze = screen.getByRole('button', { name: 'Analyze' });
  expect(analyze).toBeDisabled();

  await user.upload(screen.getByLabelText(/add photos/i), [file('a.jpg'), file('b.jpg'), file('c.jpg')]);
  expect(await screen.findByRole('button', { name: 'Deselect a.jpg' })).toBeInTheDocument();
  expect(screen.queryByText('Settings')).not.toBeInTheDocument(); // no EXIF badge

  await user.click(screen.getByRole('button', { name: 'Deselect c.jpg' }));
  expect(screen.getByRole('button', { name: 'Select c.jpg' })).toBeInTheDocument();
  await user.click(analyze);

  expect(state().photos.map((p) => p.name)).toEqual(['a.jpg', 'b.jpg']);
  expect(state().photos[0].exif).toEqual({ aperture: 'f/2.8' });
  expect(window.location.hash).toBe('#/analyzing');
});

it('reports files that cannot be opened', async () => {
  vi.mocked(prepareImage).mockRejectedValueOnce(new Error('bad'));
  renderWithSession(<Select />);
  await userEvent.upload(screen.getByLabelText(/add photos/i), [file('broken.heic')]);
  expect(await screen.findByRole('alert')).toHaveTextContent("1 file couldn't be opened");
});

it('does not warn on the first run', async () => {
  const user = userEvent.setup();
  renderWithSession(<Select />);
  await user.upload(screen.getByLabelText(/add photos/i), [file('a.jpg'), file('b.jpg')]);
  await user.click(await screen.findByRole('button', { name: 'Analyze' }));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});

it('warns when adding a photo after analyses exist; Cancel keeps state', async () => {
  const user = userEvent.setup();
  window.location.hash = '#/select';
  const { state } = renderWithSession(<Select />, analyzedState());
  await user.upload(screen.getByLabelText(/add photos/i), [file('c.jpg')]);
  await user.click(await screen.findByRole('button', { name: 'Analyze' }));
  expect(screen.getByRole('alertdialog')).toHaveTextContent('New photos will have to be processed and common themes must be re-identified.');
  expect(screen.getByRole('alertdialog')).toHaveTextContent('1 new photo(s) to process.');
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(state().photos.map((p) => p.id)).toEqual(['p1', 'p2']);
  expect(window.location.hash).toBe('#/select');
});

it('Continue dispatches and keeps earlier done analyses', async () => {
  const user = userEvent.setup();
  const { state } = renderWithSession(<Select />, analyzedState());
  await user.upload(screen.getByLabelText(/add photos/i), [file('c.jpg')]);
  await user.click(await screen.findByRole('button', { name: 'Analyze' }));
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  expect(state().photos).toHaveLength(3);
  expect(state().analyses.p1?.state).toBe('done');
  expect(Object.keys(state().analyses)).toHaveLength(2);
  expect(window.location.hash).toBe('#/analyzing');
});

it('warns about re-identifying themes when only removing photos', async () => {
  const user = userEvent.setup();
  const start = analyzedState();
  start.photos = [...start.photos, makePhoto('p3')];
  start.analyses.p3 = start.analyses.p1;
  renderWithSession(<Select />, start);
  await user.click(screen.getByRole('button', { name: 'Deselect p3.jpg' }));
  await user.click(screen.getByRole('button', { name: 'Analyze' }));
  expect(screen.getByRole('alertdialog')).toHaveTextContent('Common themes must be re-identified for your new selection.');
});

it('does not warn when the selection only changes order', async () => {
  const user = userEvent.setup();
  window.location.hash = '#/select';
  const { state } = renderWithSession(<Select />, analyzedState());
  await user.click(screen.getByRole('button', { name: 'Deselect p1.jpg' }));
  await user.click(screen.getByRole('button', { name: 'Select p1.jpg' }));
  await user.click(screen.getByRole('button', { name: 'Analyze' }));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(state().photos.map((p) => p.id)).toEqual(['p1', 'p2']);
  expect(window.location.hash).toBe('#/analyzing');
});

it('closes the warning when the selection changes', async () => {
  const user = userEvent.setup();
  renderWithSession(<Select />, analyzedState());
  await user.upload(screen.getByLabelText(/add photos/i), [file('c.jpg')]);
  await user.click(await screen.findByRole('button', { name: 'Analyze' }));
  expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Deselect c.jpg' }));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});

it('shows a live counter and saves the goal on Analyze', async () => {
  const user = userEvent.setup();
  const { state } = renderWithSession(<Select />);
  expect(screen.getByText('0/200')).toBeInTheDocument();
  await user.type(screen.getByLabelText(/what do you want to shoot/i), '  Portraits at dusk ');
  expect(screen.getByText('20/200')).toBeInTheDocument();
  await user.upload(screen.getByLabelText(/add photos/i), [file('a.jpg'), file('b.jpg')]);
  await user.click(await screen.findByRole('button', { name: 'Analyze' }));
  expect(state().goal).toBe('Portraits at dusk');
  expect(state().photos).toHaveLength(2);
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(window.location.hash).toBe('#/analyzing');
});

it('shows the saved goal in the field', () => {
  renderWithSession(<Select />, { ...analyzedState(), goal: 'Street at night' });
  expect(screen.getByLabelText(/what do you want to shoot/i)).toHaveValue('Street at night');
});

it('warns about the goal when only the goal changed; Continue keeps analyses and resets synthesis', async () => {
  const user = userEvent.setup();
  window.location.hash = '#/select';
  const { state } = renderWithSession(<Select />, { ...synthesizedState(), goal: 'old' });
  await user.clear(screen.getByLabelText(/what do you want to shoot/i));
  await user.type(screen.getByLabelText(/what do you want to shoot/i), 'new goal');
  await user.click(screen.getByRole('button', { name: 'Analyze' }));
  expect(screen.getByRole('alertdialog')).toHaveTextContent('Common themes must be re-identified for your new goal.');
  expect(state().goal).toBe('old');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  expect(state().goal).toBe('new goal');
  expect(state().analyses.p1?.state).toBe('done');
  expect(state().synthesis).toEqual({ status: 'idle' });
  expect(state().selectedThemeIds).toEqual([]);
  expect(window.location.hash).toBe('#/analyzing');
});

it('Back returns to /about', async () => {
  window.location.hash = '#/here';
  renderWithSession(<Select />);
  await userEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(window.location.hash).toBe('#/about');
});

it('keeps an excluded photo visible but unselected after returning to selection', () => {
  const state = { ...analyzedState(), excluded: ['p2'] };
  renderWithSession(<Select />, state);
  expect(screen.getByRole('button', { name: `Select ${state.photos[1].name}` })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByRole('button', { name: 'Analyze' })).toBeDisabled();
});

it('replaces a board only after valid new photos are chosen', async () => {
  const { state } = renderWithSession(<Select />, analyzedState());
  const replace = screen.getByLabelText('Replace photos');
  vi.mocked(prepareImage).mockRejectedValueOnce(new Error('bad file'));
  await userEvent.upload(replace, file('broken.jpg'));
  expect(await screen.findByRole('button', { name: 'Deselect p1.jpg' })).toBeInTheDocument();
  await userEvent.upload(replace, [file('green.jpg'), file('yellow.jpg')]);
  expect(screen.queryByRole('button', { name: 'Deselect p1.jpg' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Analyze' }));
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(state().photos.map((p) => p.name)).toEqual(['green.jpg', 'yellow.jpg']);
  expect(state().analyses).toEqual({});
});
