import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { synthesisFixture, synthesizedState } from '../test/fixtures';
import { renderWithSession } from '../test/utils';
import { listStyles } from '../lib/styles';
import { Confirm } from './Confirm';

it('builds a profile from the checked themes and the chosen name', async () => {
  const user = userEvent.setup();
  const { state } = renderWithSession(<Confirm />, synthesizedState());
  await user.click(screen.getByRole('checkbox', { name: /deep focus/i }));
  await user.type(screen.getByLabelText(/name this style/i), 'Golden hills');
  await user.click(screen.getByRole('button', { name: 'Confirm' }));
  const profile = state().profile!;
  expect(profile.name).toBe('Golden hills');
  expect(profile.themes.map((t) => t.id)).toEqual(['rule-of-thirds']);
  expect(window.location.hash).toBe('#/saved');
});

it('requires at least one theme', async () => {
  const user = userEvent.setup();
  renderWithSession(<Confirm />, synthesizedState());
  await user.click(screen.getByRole('checkbox', { name: /rule of thirds/i }));
  await user.click(screen.getByRole('checkbox', { name: /deep focus/i }));
  expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('Pick at least one theme');
});

it('sends only the checked camera setting suggestions', async () => {
  const user = userEvent.setup();
  const { state } = renderWithSession(<Confirm />, synthesizedState());
  const box = screen.getByRole('checkbox', { name: /landscape/i });
  expect(box).toBeChecked();
  expect(screen.getByText('Checked suggestions are given to the coach as starting settings.')).toBeInTheDocument();
  await user.click(box);
  expect(box).not.toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Confirm' }));
  expect(state().profile!.genreSettings).toEqual([]);
});

it('keeps checked genres in the built profile', async () => {
  const user = userEvent.setup();
  const { state } = renderWithSession(<Confirm />, synthesizedState());
  await user.click(screen.getByRole('button', { name: 'Confirm' }));
  expect(state().profile!.genreSettings.map((g) => g.genre)).toEqual(['landscape']);
});

it('hides the suggestions section when there are no genre settings', () => {
  const start = synthesizedState();
  if (start.synthesis.status === 'done') start.synthesis = { ...start.synthesis, data: { ...synthesisFixture, genreSettings: [] } };
  renderWithSession(<Confirm />, start);
  expect(screen.queryByText('Camera setting suggestions')).not.toBeInTheDocument();
});

it('Back returns to /summary', async () => {
  window.location.hash = '#/here';
  renderWithSession(<Confirm />, synthesizedState());
  await userEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(window.location.hash).toBe('#/summary');
});

it('adds the confirmed style to the styles kept in this browser', async () => {
  const user = userEvent.setup();
  const { state } = renderWithSession(<Confirm />, synthesizedState());
  await user.type(screen.getByLabelText(/name this style/i), 'Golden hills');
  await user.click(screen.getByRole('button', { name: 'Confirm' }));
  expect(listStyles()).toEqual([state().profile]);
});
