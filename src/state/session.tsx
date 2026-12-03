import { createContext, useContext, useEffect, useReducer, useRef, useState, type Dispatch, type ReactNode, type RefObject } from 'react';
import type { ApiErrorKind } from '../lib/openrouter';
import { loadSession, saveSession } from '../lib/store';
import type { StyleProfile } from '../shared/style-profile';
import type { AboutAnswers, CallMeta, Marker, PhotoAnalysis, PhotoRecord, Synthesis } from '../types';

export type PhotoStatus =
  | { state: 'idle' }
  | { state: 'pending' }
  | { state: 'done'; analysis: PhotoAnalysis; meta: CallMeta }
  | { state: 'error'; message: string; kind?: ApiErrorKind };

export type SynthesisStatus =
  | { status: 'idle' }
  | { status: 'pending'; requestId?: string; previous?: DoneSynthesis }
  | { status: 'done'; data: Synthesis; meta: CallMeta; discarded: number; notice?: string }
  | { status: 'error'; message: string; raw?: string; kind?: ApiErrorKind };

export type DoneSynthesis = Extract<SynthesisStatus, { status: 'done' }>;

export type AnnotationStatus =
  | { status: 'pending' }
  | { status: 'done'; markers: Marker[]; meta: CallMeta; discarded: number }
  | { status: 'error'; message: string; kind?: ApiErrorKind };

export interface SessionState {
  about: AboutAnswers | null;
  goal: string;
  photos: PhotoRecord[];
  excluded: string[];
  analyses: Record<string, PhotoStatus>;
  synthesis: SynthesisStatus;
  regenerated: boolean;
  annotations: Record<string, AnnotationStatus>;
  selectedThemeIds: string[];
  selectedGenres: string[];
  profileName: string;
  profile: StyleProfile | null;
}

export const initialState: SessionState = {
  about: null,
  goal: '',
  photos: [],
  excluded: [],
  analyses: {},
  synthesis: { status: 'idle' },
  regenerated: false,
  annotations: {},
  selectedThemeIds: [],
  selectedGenres: [],
  profileName: '',
  profile: null,
};

export type Action =
  | { type: 'hydrate'; state: SessionState }
  | { type: 'reset' }
  | { type: 'setAbout'; about: AboutAnswers }
  | { type: 'setGoal'; goal: string }
  | { type: 'resetSynthesis' }
  | { type: 'setPhotos'; photos: PhotoRecord[] }
  | { type: 'photoPending'; id: string }
  | { type: 'photoAnalyzed'; id: string; analysis: PhotoAnalysis; meta: CallMeta }
  | { type: 'photoFailed'; id: string; message: string; kind?: ApiErrorKind }
  | { type: 'excludePhoto'; id: string }
  | { type: 'synthesisPending'; requestId: string }
  | { type: 'synthesized'; requestId: string; data: Synthesis; meta: CallMeta; discarded: number }
  | { type: 'synthesisFailed'; requestId: string; message: string; raw?: string; kind?: ApiErrorKind }
  | { type: 'markRegenerated' }
  | { type: 'annotationPending'; id: string }
  | { type: 'annotated'; id: string; synthesis: Synthesis; markers: Marker[]; meta: CallMeta; discarded: number }
  | { type: 'annotationFailed'; id: string; synthesis: Synthesis; message: string; kind?: ApiErrorKind }
  | { type: 'toggleTheme'; id: string }
  | { type: 'toggleGenre'; genre: string }
  | { type: 'setProfileName'; name: string }
  | { type: 'confirmed'; profile: StyleProfile };

export function rehydrate(saved: SessionState): SessionState {
  const analyses: Record<string, PhotoStatus> = {};
  for (const [id, s] of Object.entries(saved.analyses ?? {})) analyses[id] = s.state === 'pending' ? { state: 'idle' } : s;
  const annotations: Record<string, AnnotationStatus> = {};
  for (const [id, a] of Object.entries(saved.annotations ?? {})) if (a.status !== 'pending') annotations[id] = a;
  const savedSynthesis = saved.synthesis;
  const synthesis: SynthesisStatus =
    savedSynthesis?.status === 'pending' ? savedSynthesis.previous ?? { status: 'idle' } : savedSynthesis ?? { status: 'idle' };
  return { ...initialState, ...saved, analyses, annotations, synthesis };
}

export function sessionReducer(state: SessionState, action: Action): SessionState {
  switch (action.type) {
    case 'hydrate':
      return rehydrate(action.state);
    case 'reset':
      return initialState;
    case 'setAbout':
      return { ...state, about: action.about, profile: null };
    case 'setGoal':
      return { ...state, goal: action.goal.replace(/\s+/g, ' ').trim().slice(0, 200) };
    case 'resetSynthesis':
      return {
        ...state,
        synthesis: { status: 'idle' },
        annotations: {},
        selectedThemeIds: [],
        selectedGenres: [],
        profile: null,
        regenerated: false,
      };
    case 'setPhotos': {
      const analyses: Record<string, PhotoStatus> = {};
      for (const photo of action.photos) {
        const known = state.analyses[photo.id];
        if (known?.state === 'done' || known?.state === 'pending') analyses[photo.id] = known;
      }
      return { ...initialState, about: state.about, goal: state.goal, profileName: state.profileName, photos: action.photos, analyses };
    }
    case 'photoPending':
      if (!state.photos.some((p) => p.id === action.id)) return state;
      return { ...state, analyses: { ...state.analyses, [action.id]: { state: 'pending' } } };
    case 'photoAnalyzed':
      if (!state.photos.some((p) => p.id === action.id)) return state;
      return { ...state, analyses: { ...state.analyses, [action.id]: { state: 'done', analysis: action.analysis, meta: action.meta } } };
    case 'photoFailed':
      if (!state.photos.some((p) => p.id === action.id)) return state;
      return { ...state, analyses: { ...state.analyses, [action.id]: { state: 'error', message: action.message, kind: action.kind } } };
    case 'excludePhoto':
      return state.excluded.includes(action.id) ? state : { ...state, excluded: [...state.excluded, action.id] };
    case 'synthesisPending':
      if (state.synthesis.status === 'pending') return state;
      if (state.synthesis.status === 'done') {
        const { notice: _notice, ...previous } = state.synthesis;
        return { ...state, synthesis: { status: 'pending', requestId: action.requestId, previous } };
      }
      return { ...state, synthesis: { status: 'pending', requestId: action.requestId } };
    case 'synthesized':
      if (state.synthesis.status !== 'pending' || state.synthesis.requestId !== action.requestId) return state;
      return {
        ...state,
        synthesis: { status: 'done', data: action.data, meta: action.meta, discarded: action.discarded },
        selectedThemeIds: action.data.themes.map((t) => t.id),
        selectedGenres: action.data.genreSettings.map((g) => g.genre),
        annotations: {},
        profile: null,
      };
    case 'synthesisFailed':
      if (state.synthesis.status !== 'pending' || state.synthesis.requestId !== action.requestId) return state;
      if (state.synthesis.status === 'pending' && state.synthesis.previous) {
        return {
          ...state,
          regenerated: false,
          synthesis: {
            ...state.synthesis.previous,
            notice: `Regenerating didn't work (${action.message}). Showing your previous summary.`,
          },
        };
      }
      return { ...state, synthesis: { status: 'error', message: action.message, raw: action.raw, kind: action.kind } };
    case 'markRegenerated':
      return { ...state, regenerated: true };
    case 'annotationPending':
      return { ...state, annotations: { ...state.annotations, [action.id]: { status: 'pending' } } };
    case 'annotated':
      if (state.synthesis.status !== 'done' || state.synthesis.data !== action.synthesis) return state;
      return {
        ...state,
        annotations: { ...state.annotations, [action.id]: { status: 'done', markers: action.markers, meta: action.meta, discarded: action.discarded } },
      };
    case 'annotationFailed':
      if (state.synthesis.status !== 'done' || state.synthesis.data !== action.synthesis) return state;
      return { ...state, annotations: { ...state.annotations, [action.id]: { status: 'error', message: action.message, kind: action.kind } } };
    case 'toggleTheme': {
      const on = state.selectedThemeIds.includes(action.id);
      const order = state.synthesis.status === 'done' ? state.synthesis.data.themes.map((t) => t.id) : [];
      const next = on ? state.selectedThemeIds.filter((id) => id !== action.id) : [...state.selectedThemeIds, action.id];
      next.sort((a, b) => order.indexOf(a) - order.indexOf(b));
      return { ...state, selectedThemeIds: next, profile: null };
    }
    case 'toggleGenre': {
      const on = state.selectedGenres.includes(action.genre);
      const order = state.synthesis.status === 'done' ? state.synthesis.data.genreSettings.map((g) => g.genre) : [];
      const next = on ? state.selectedGenres.filter((g) => g !== action.genre) : [...state.selectedGenres, action.genre];
      next.sort((a, b) => order.indexOf(a) - order.indexOf(b));
      return { ...state, selectedGenres: next, profile: null };
    }
    case 'setProfileName':
      return { ...state, profileName: action.name };
    case 'confirmed':
      return { ...state, profile: action.profile };
  }
}

interface SessionContext {
  currentState: RefObject<SessionState>;
  state: SessionState;
  dispatch: Dispatch<Action>;
  ready: boolean;
  persistent: boolean;
}

const Ctx = createContext<SessionContext | null>(null);

export function SessionProvider({ children, initial }: { children: ReactNode; initial?: SessionState }) {
  const [state, dispatch] = useReducer(sessionReducer, initial ?? initialState);
  const currentState = useRef(state);
  currentState.current = state;
  const [ready, setReady] = useState(Boolean(initial));
  const [persistent, setPersistent] = useState(true);

  useEffect(() => {
    if (initial) return;
    let alive = true;
    void loadSession<SessionState>().then((saved) => {
      if (!alive) return;
      if (saved) dispatch({ type: 'hydrate', state: saved });
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, [initial]);

  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => {
      void saveSession(state).then(setPersistent);
    }, 300);
    return () => clearTimeout(timer);
  }, [state, ready]);

  return <Ctx.Provider value={{ state, currentState, dispatch, ready, persistent }}>{children}</Ctx.Provider>;
}

export function useSession(): SessionContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useSession must be used inside <SessionProvider>');
  return ctx;
}
