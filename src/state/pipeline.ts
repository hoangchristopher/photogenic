import { useCallback, useRef } from 'react';
import { analyzePhoto } from '../ai/analyzePhoto';
import { annotate } from '../ai/annotate';
import { synthesize } from '../ai/synthesize';
import { ApiError, errorMessage } from '../lib/openrouter';
import type { PhotoAnalysis, PhotoRecord } from '../types';
import { useSession, type SessionState } from './session';

const errorKind = (err: unknown) => (err instanceof ApiError ? err.kind : undefined);

export const ANALYZE_CONCURRENCY = 4;

export async function runLimited<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export function usablePhotos(s: SessionState): PhotoRecord[] {
  return s.photos.filter((p) => !s.excluded.includes(p.id));
}

async function guarded(set: Set<string>, key: string, fn: () => Promise<void>) {
  if (set.has(key)) return;
  set.add(key);
  try {
    await fn();
  } finally {
    set.delete(key);
  }
}

/** Orchestrates every AI call. Guards make repeated calls (StrictMode, re-renders) safe. */
export function usePipeline() {
  const { currentState: ref, dispatch } = useSession();
  const inflight = useRef(new Set<string>());
  const queued = useRef(new Set<string>());

  const analyzeOne = useCallback(
    (photo: PhotoRecord) =>
      guarded(inflight.current, `analyze:${photo.id}`, async () => {
        dispatch({ type: 'photoPending', id: photo.id });
        try {
          const r = await analyzePhoto(photo, ref.current.about?.gear ?? null);
          dispatch({ type: 'photoAnalyzed', id: photo.id, analysis: r.data, meta: r.meta });
        } catch (err) {
          dispatch({ type: 'photoFailed', id: photo.id, message: errorMessage(err), kind: errorKind(err) });
        }
      }),
    [dispatch],
  );

  const analyzeAll = useCallback(async (status: 'idle' | 'error' = 'idle') => {
    const s = ref.current;
    const todo = usablePhotos(s).filter((p) => {
      const current = s.analyses[p.id]?.state ?? 'idle';
      return current === status && !queued.current.has(p.id) && !inflight.current.has(`analyze:${p.id}`);
    });
    todo.forEach((p) => {
      queued.current.add(p.id);
      dispatch({ type: 'photoPending', id: p.id });
    });
    await runLimited(todo, ANALYZE_CONCURRENCY, async (p) => {
      try {
        if (usablePhotos(ref.current).some((photo) => photo.id === p.id)) await analyzeOne(p);
      } finally {
        queued.current.delete(p.id);
      }
    });
  }, [dispatch, analyzeOne]);

  const runSynthesis = useCallback(
    () =>
      guarded(inflight.current, 'synthesize', async () => {
        if (ref.current.synthesis.status === 'pending') return;
        const s = ref.current;
        const photos = usablePhotos(s).filter((p) => s.analyses[p.id]?.state === 'done');
        if (photos.length < 2) return;
        const analyses: Record<string, PhotoAnalysis> = {};
        for (const p of photos) {
          const a = s.analyses[p.id];
          if (a?.state === 'done') analyses[p.id] = a.analysis;
        }
        const requestId = crypto.randomUUID();
        dispatch({ type: 'synthesisPending', requestId });
        try {
          const r = await synthesize(photos, analyses, s.about, s.goal);
          dispatch({ type: 'synthesized', requestId, data: r.data, meta: r.meta, discarded: r.discarded });
        } catch (err) {
          dispatch({ type: 'synthesisFailed', requestId, message: errorMessage(err), raw: err instanceof ApiError ? err.raw : undefined, kind: errorKind(err) });
        }
      }),
    [dispatch],
  );

  const ensureAnnotation = useCallback(
    (photoId: string) =>
      guarded(inflight.current, `annotate:${photoId}`, async () => {
        const s = ref.current;
        if (s.synthesis.status !== 'done') return;
        const existing = s.annotations[photoId];
        if (existing && existing.status !== 'error') return;
        const photo = s.photos.find((p) => p.id === photoId);
        if (!photo) return;
        const synthesis = s.synthesis.data;
        dispatch({ type: 'annotationPending', id: photoId });
        try {
          const r = await annotate(photo, s.synthesis.data.themes, s.about);
          dispatch({ type: 'annotated', id: photoId, synthesis, markers: r.data, meta: r.meta, discarded: r.discarded });
        } catch (err) {
          dispatch({ type: 'annotationFailed', id: photoId, synthesis, message: errorMessage(err), kind: errorKind(err) });
        }
      }),
    [dispatch],
  );

  return { analyzeAll, analyzeOne, runSynthesis, ensureAnnotation };
}
