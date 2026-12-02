import { render, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { describe, expect, it } from 'vitest';
import { defaultConcepts } from '../lib/level';
import { loadSession } from '../lib/store';
import { analyzedState, makePhoto, metaFixture, synthesisFixture, synthesizedState } from '../test/fixtures';
import { initialState, rehydrate, sessionReducer, SessionProvider, useSession, type SessionState } from './session';

describe('sessionReducer', () => {
  it('setPhotos keeps About answers but resets everything downstream', () => {
    const start: SessionState = { ...synthesizedState(), about: { gear: null, concepts: defaultConcepts(), skipped: true } };
    const next = sessionReducer(start, { type: 'setPhotos', photos: [makePhoto('p9')] });
    expect(next.about).toEqual(start.about);
    expect(next.photos.map((p) => p.id)).toEqual(['p9']);
    expect(next.analyses).toEqual({});
    expect(next.synthesis).toEqual({ status: 'idle' });
    expect(next.selectedThemeIds).toEqual([]);
    expect(next.selectedGenres).toEqual([]);
  });

  it('setGoal stores the trimmed goal, capped at 200 chars', () => {
    expect(sessionReducer(initialState, { type: 'setGoal', goal: '  portraits  ' }).goal).toBe('portraits');
    expect(sessionReducer(initialState, { type: 'setGoal', goal: 'a'.repeat(250) }).goal).toHaveLength(200);
  });

  it('setGoal collapses newlines and extra whitespace', () => {
    expect(sessionReducer(initialState, { type: 'setGoal', goal: 'a\n\nb\t  c' }).goal).toBe('a b c');
  });

  it('setPhotos keeps the goal', () => {
    const next = sessionReducer({ ...synthesizedState(), goal: 'street' }, { type: 'setPhotos', photos: [makePhoto('p9')] });
    expect(next.goal).toBe('street');
  });

  it('resetSynthesis keeps photos, analyses, about, goal and name but clears the summary', () => {
    const start: SessionState = {
      ...synthesizedState(),
      goal: 'street',
      profileName: 'Mine',
      about: { gear: null, concepts: defaultConcepts(), skipped: true },
      regenerated: true,
      annotations: { p1: { status: 'error', message: 'x' } },
    };
    const next = sessionReducer(start, { type: 'resetSynthesis' });
    expect(next.photos).toEqual(start.photos);
    expect(next.analyses).toEqual(start.analyses);
    expect(next.about).toEqual(start.about);
    expect(next.goal).toBe('street');
    expect(next.profileName).toBe('Mine');
    expect(next.synthesis).toEqual({ status: 'idle' });
    expect(next.annotations).toEqual({});
    expect(next.selectedThemeIds).toEqual([]);
    expect(next.selectedGenres).toEqual([]);
    expect(next.profile).toBeNull();
    expect(next.regenerated).toBe(false);
  });

  it('setPhotos keeps active and done analyses of surviving photos and drops the rest', () => {
    const start: SessionState = {
      ...synthesizedState(),
      profileName: 'My style',
      analyses: {
        ...synthesizedState().analyses,
        p3: { state: 'error', message: 'x' },
        p4: { state: 'pending' },
      },
    };
    const next = sessionReducer(start, { type: 'setPhotos', photos: [makePhoto('p1'), makePhoto('p3'), makePhoto('p4'), makePhoto('p5')] });
    expect(Object.keys(next.analyses)).toEqual(['p1', 'p4']);
    expect(next.analyses.p1?.state).toBe('done');
    expect(next.synthesis).toEqual({ status: 'idle' });
    expect(next.selectedThemeIds).toEqual([]);
    expect(next.excluded).toEqual([]);
    expect(next.profileName).toBe('My style');
  });

  it('synthesized selects every theme and clears annotations and profile', () => {
    const start = { ...analyzedState(), annotations: { p1: { status: 'error' as const, message: 'x' } } };
    const pending = sessionReducer(start, { type: 'synthesisPending', requestId: 'current' });
    const next = sessionReducer(pending, { type: 'synthesized', requestId: 'current', data: synthesisFixture, meta: metaFixture, discarded: 2 });
    expect(next.selectedThemeIds).toEqual(['rule-of-thirds', 'deep-focus']);
    expect(next.selectedGenres).toEqual(['landscape']);
    expect(next.annotations).toEqual({});
    expect(next.synthesis).toMatchObject({ status: 'done', discarded: 2 });
  });

  it('toggleTheme adds and removes ids', () => {
    let s = synthesizedState();
    s = sessionReducer(s, { type: 'toggleTheme', id: 'deep-focus' });
    expect(s.selectedThemeIds).toEqual(['rule-of-thirds']);
    s = sessionReducer(s, { type: 'toggleTheme', id: 'deep-focus' });
    expect(s.selectedThemeIds).toEqual(['rule-of-thirds', 'deep-focus']);
  });

  it('toggleGenre toggles in synthesis order and clears the profile', () => {
    const two = { ...synthesisFixture, genreSettings: [...synthesisFixture.genreSettings, { genre: 'night', source: 'estimate' as const }] };
    const pending = sessionReducer(analyzedState(), { type: 'synthesisPending', requestId: 'current' });
    let s: SessionState = sessionReducer(pending, { type: 'synthesized', requestId: 'current', data: two, meta: metaFixture, discarded: 0 });
    expect(s.selectedGenres).toEqual(['landscape', 'night']);
    s = { ...s, profile: { id: 'x' } as SessionState['profile'] };
    s = sessionReducer(s, { type: 'toggleGenre', genre: 'landscape' });
    expect(s.selectedGenres).toEqual(['night']);
    expect(s.profile).toBeNull();
    s = sessionReducer(s, { type: 'toggleGenre', genre: 'landscape' });
    expect(s.selectedGenres).toEqual(['landscape', 'night']);
  });

  it('tracks photo analysis status', () => {
    let s = { ...initialState, photos: [makePhoto('p1')] };
    s = sessionReducer(s, { type: 'photoPending', id: 'p1' });
    expect(s.analyses.p1).toEqual({ state: 'pending' });
    s = sessionReducer(s, { type: 'photoFailed', id: 'p1', message: 'boom' });
    expect(s.analyses.p1).toEqual({ state: 'error', message: 'boom' });
    s = sessionReducer(s, { type: 'excludePhoto', id: 'p1' });
    expect(s.excluded).toEqual(['p1']);
  });

  it('ignores annotation results from a previous synthesis', () => {
    const start = synthesizedState();
    const stale = sessionReducer(start, { type: 'annotated', id: 'p1', synthesis: { ...synthesisFixture }, markers: [], meta: metaFixture, discarded: 0 });
    expect(stale).toBe(start);
  });

  it('stores annotation results for the current synthesis', () => {
    const start = synthesizedState();
    const data = start.synthesis.status === 'done' ? start.synthesis.data : synthesisFixture;
    const next = sessionReducer(start, { type: 'annotated', id: 'p1', synthesis: data, markers: [], meta: metaFixture, discarded: 0 });
    expect(next.annotations.p1).toMatchObject({ status: 'done', markers: [] });
  });

  it('a failed regenerate restores the previous summary with a notice', () => {
    const start = synthesizedState();
    const prev = start.synthesis.status === 'done' ? start.synthesis.data : synthesisFixture;
    let s = sessionReducer({ ...start, regenerated: true }, { type: 'synthesisPending', requestId: 'current' });
    expect(s.synthesis.status).toBe('pending');
    s = sessionReducer(s, { type: 'synthesisFailed', requestId: 'current', message: 'boom' });
    expect(s.synthesis.status).toBe('done');
    if (s.synthesis.status !== 'done') throw new Error('unreachable');
    expect(s.synthesis.data).toBe(prev);
    expect(s.synthesis.notice).toBe("Regenerating didn't work (boom). Showing your previous summary.");
    expect(s.regenerated).toBe(false);
  });

  it('a failed first synthesis is still an error', () => {
    let s = sessionReducer(analyzedState(), { type: 'synthesisPending', requestId: 'current' });
    s = sessionReducer(s, { type: 'synthesisFailed', requestId: 'current', message: 'boom' });
    expect(s.synthesis).toMatchObject({ status: 'error', message: 'boom' });
  });

  it('reset returns the initial state', () => {
    expect(sessionReducer(synthesizedState(), { type: 'reset' })).toEqual(initialState);
  });
});

describe('rehydrate', () => {
  it('turns interrupted work back into idle work', () => {
    const saved: SessionState = {
      ...analyzedState(),
      analyses: { p1: { state: 'pending' }, p2: analyzedState().analyses.p2 },
      synthesis: { status: 'pending' },
      annotations: { p1: { status: 'pending' } },
    };
    const s = rehydrate(saved);
    expect(s.analyses.p1).toEqual({ state: 'idle' });
    expect(s.analyses.p2.state).toBe('done');
    expect(s.synthesis).toEqual({ status: 'idle' });
    expect(s.annotations).toEqual({});
  });

  it('restores the previous summary from an interrupted regenerate', () => {
    const done = synthesizedState().synthesis;
    if (done.status !== 'done') throw new Error('unreachable');
    const s = rehydrate({ ...synthesizedState(), synthesis: { status: 'pending', previous: done } });
    expect(s.synthesis).toEqual(done);
  });
});

describe('SessionProvider', () => {
  it('persists state to IndexedDB after changes', async () => {
    function Adder() {
      const { dispatch, ready } = useSession();
      useEffect(() => {
        if (ready) dispatch({ type: 'setProfileName', name: 'Saved name' });
      }, [ready, dispatch]);
      return null;
    }
    render(<SessionProvider><Adder /></SessionProvider>);
    await waitFor(async () => {
      const saved = await loadSession<SessionState>();
      expect(saved?.profileName).toBe('Saved name');
    }, { timeout: 2000 });
  });
});

it('ignores late results and errors after a different set of photos starts processing', () => {
  const old = sessionReducer(analyzedState(), { type: 'synthesisPending', requestId: 'old' });
  const changed = sessionReducer(old, { type: 'setPhotos', photos: [makePhoto('new1'), makePhoto('new2')] });
  const current = sessionReducer(changed, { type: 'synthesisPending', requestId: 'new' });
  expect(sessionReducer(current, { type: 'synthesized', requestId: 'old', data: synthesisFixture, meta: metaFixture, discarded: 0 })).toBe(current);
  expect(sessionReducer(current, { type: 'synthesisFailed', requestId: 'old', message: 'late error' })).toBe(current);
  expect(sessionReducer(current, { type: 'photoFailed', id: 'p1', message: 'late error' })).toBe(current);
});
