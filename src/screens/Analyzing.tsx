import { BackButton } from '../components/BackButton';
import { useEffect, useState } from 'react';
import { CameraFill } from '../components/CameraFill';
import { ErrorPanel } from '../components/ErrorPanel';
import { openSettings } from '../lib/events';
import { redirect, navigate } from '../lib/router';
import { usablePhotos, usePipeline } from '../state/pipeline';
import { useSession, type PhotoStatus } from '../state/session';

export function Analyzing() {
  const { state, dispatch } = useSession();
  const { analyzeAll, analyzeOne, runSynthesis } = usePipeline();
  const photos = usablePhotos(state);
  const statusOf = (id: string): PhotoStatus => state.analyses[id] ?? { state: 'idle' };
  const counts = { idle: 0, pending: 0, done: 0, error: 0 };
  photos.forEach((p) => {
    counts[statusOf(p.id).state]++;
  });
  const settled = counts.idle === 0 && counts.pending === 0;
  const processed = counts.done + counts.error;
  const synthesis = state.synthesis;
  const failed = photos.filter((p) => statusOf(p.id).state === 'error');
  const errors = failed.map((p) => state.analyses[p.id]).filter((s) => s?.state === 'error');
  const settingsError = errors.find((s) => s.kind === 'auth' || s.kind === 'nokey' || s.kind === 'model');
  const title = settingsError?.kind === 'model'
    ? 'The selected model is unavailable'
    : settingsError ? "Your API key isn't working" : 'Some photos could not be analyzed';
  const retry = (photo?: typeof photos[number]) => {
    if (synthesis.status === 'error') dispatch({ type: 'resetSynthesis' });
    if (photo) void analyzeOne(photo);
    else void analyzeAll('error');
  };

  useEffect(() => {
    if (photos.length >= 2 && counts.idle > 0) void analyzeAll();
  }, [photos.length, counts.idle, analyzeAll]);

  useEffect(() => {
    if (settled && counts.error === 0 && counts.done >= 2 && synthesis.status === 'idle') void runSynthesis();
  }, [settled, counts.done, counts.error, synthesis.status, runSynthesis]);

  useEffect(() => {
    if (synthesis.status === 'done') redirect('/summary');
  }, [synthesis.status]);

  const pending = synthesis.status === 'pending';
  const [exiting, setExiting] = useState(false);
  const [showCamera, setShowCamera] = useState(pending);
  useEffect(() => {
    if (!pending) {
      setExiting(false);
      setShowCamera(false);
      return;
    }
    if (showCamera) return;
    setExiting(true);
    const t = setTimeout(() => {
      setExiting(false);
      setShowCamera(true);
    }, 300);
    return () => clearTimeout(t);
  }, [pending]); // eslint-disable-line react-hooks/exhaustive-deps

  const phase = !settled ? 'Processing the photos…' : synthesis.status === 'pending' ? 'Finding common themes…' : null;
  const working = !settled || synthesis.status === 'pending';

  return (
    <div className="space-y-6">
      <BackButton to="/select" />
      <header className="space-y-2">
        <p className="eyebrow">Style summary</p>
        <h1 className="display">{settled && !pending && counts.error > 0 ? 'Review photo analysis' : 'Looking at the photos you picked…'}</h1>
      </header>

      <div
        role="status"
        aria-label={pending ? 'Finding common themes' : `Processed ${processed} of ${photos.length} photos`}
        className="flex flex-col items-center gap-3 py-6"
      >
        {showCamera ? (
          <div className="pg-slide-in grid h-40 w-40 place-items-center">
            <CameraFill />
          </div>
        ) : (
          <div className={`relative grid h-40 w-40 place-items-center ${exiting ? 'pg-slide-out' : ''}`}>
            <svg viewBox="0 0 100 100" className={`absolute inset-0 h-full w-full ${working ? 'animate-spin' : ''}`} aria-hidden="true">
              <circle cx="50" cy="50" r="44" fill="none" strokeWidth="8" className="stroke-line" />
              <circle cx="50" cy="50" r="44" fill="none" strokeWidth="8" strokeLinecap="round" strokeDasharray="70 207" className="stroke-accent-ink" />
            </svg>
            <span className="text-3xl font-bold" aria-hidden="true">{processed}/{photos.length}</span>
          </div>
        )}
        {counts.error > 0 && <p className="text-sm text-muted">{counts.done} analyzed · {counts.error} failed</p>}
        {phase && <p className="text-sm text-muted">{phase}</p>}
      </div>

      {settled && !pending && photos.length >= 2 && failed.length > 0 && (
        <>
          <ErrorPanel
            title={title}
            message={settingsError?.message ?? 'Your photos are still selected. Retry the failed photos to include them in the summary.'}
          >
            {settingsError && <button type="button" className="btn-secondary" onClick={openSettings}>Open settings</button>}
            <button type="button" className="btn-primary" onClick={() => retry()}>Retry all failed photos ({failed.length})</button>
            {counts.done >= 2 && synthesis.status === 'idle' && (
              <button type="button" className="btn-secondary" onClick={() => void runSynthesis()}>
                Continue with {counts.done} analyzed photos
              </button>
            )}
          </ErrorPanel>
          <ul className="card space-y-3">
            {failed.map((p) => {
              const status = statusOf(p.id);
              if (status.state !== 'error') return null;
              return (
                <li key={p.id} className="flex items-start gap-3 text-sm">
                  <img src={p.thumb} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
                  <div className="min-w-0 flex-1">
                    <p className="break-words">Failed: {status.message}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" className="chip" onClick={() => retry(p)}>Retry</button>
                      <button type="button" className="chip" onClick={() => dispatch({ type: 'excludePhoto', id: p.id })}>Exclude</button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {photos.length < 2 && (
        <ErrorPanel title="Not enough photos selected" message="Select at least 2 photos to find shared themes.">
          <button type="button" className="btn-secondary" onClick={() => navigate('/select')}>Pick photos</button>
        </ErrorPanel>
      )}

      {settled && photos.length >= 2 && synthesis.status === 'error' && <ErrorPanel message={synthesis.message} raw={synthesis.raw} kind={synthesis.kind} onRetry={() => void runSynthesis()} />}
    </div>
  );
}
