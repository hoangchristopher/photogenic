import { expect, it } from 'vitest';
import { synthesisFixture } from '../test/fixtures';
import { buildProfile } from './profile';
import { forgetStyle, listStyles, rememberStyle } from './styles';

const style = (name: string, id: string, now = new Date('2026-12-01T10:00:00Z')) =>
  buildProfile({ name, id, now, about: null, synthesis: synthesisFixture, selectedThemeIds: ['rule-of-thirds'], selectedGenres: [] });

it('starts empty', () => {
  expect(listStyles()).toEqual([]);
});

it('remembers saved styles, newest first, once per style', () => {
  rememberStyle(style('Golden hills', 'a', new Date('2026-12-01T10:00:00Z')));
  rememberStyle(style('Night city', 'b', new Date('2026-12-02T10:00:00Z')));
  rememberStyle(style('Golden hills, warmer', 'a', new Date('2026-12-03T10:00:00Z')));
  expect(listStyles().map((p) => p.name)).toEqual(['Golden hills, warmer', 'Night city']);
});

it('forgets a style', () => {
  rememberStyle(style('Golden hills', 'a'));
  rememberStyle(style('Night city', 'b'));
  forgetStyle('a');
  expect(listStyles().map((p) => p.id)).toEqual(['b']);
});

it('keeps at most 20 styles', () => {
  for (let i = 0; i < 25; i++) rememberStyle(style(`Style ${i}`, `s${i}`, new Date(Date.UTC(2026, 11, 1, 0, i))));
  const kept = listStyles();
  expect(kept).toHaveLength(20);
  expect(kept[0]!.name).toBe('Style 24');
});

it('survives corrupted storage', () => {
  localStorage.setItem('photogenic.styles.v1', '{not json');
  expect(listStyles()).toEqual([]);
  rememberStyle(style('Golden hills', 'a'));
  expect(listStyles()).toHaveLength(1);
});
