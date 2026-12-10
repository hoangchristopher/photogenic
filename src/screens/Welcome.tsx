import { useState } from 'react';
import { resetCostLog } from '../lib/openrouter';
import { forgetStyle, listStyles, rememberStyle } from '../lib/styles';
import type { StyleProfile } from '../shared/style-profile';
import { navigate } from '../lib/router';
import { useSession, type SessionState } from '../state/session';

/** Where an unfinished style picks up. A saved style is finished: it is listed under Your styles instead. */
export function resumeRoute(s: SessionState): string | null {
  if (s.profile) return null;
  if (s.synthesis.status === 'done') return '/summary';
  if (s.photos.length) return '/analyzing';
  if (s.about) return '/select';
  return null;
}

const STEPS = [
  'Tell us a little about how you shoot (optional).',
  'Pick photos you keep saving.',
  'See the themes they share, marked on each photo.',
  'Keep the themes you want and send them to your shoot.',
];

export function Welcome() {
  const { state, dispatch } = useSession();
  const resume = resumeRoute(state);
  const [styles, setStyles] = useState(() => {
    // A style saved before the list existed (or kept only in this session) joins the list, so it isn't lost.
    if (state.profile && !listStyles().some((p) => p.id === state.profile?.id)) rememberStyle(state.profile);
    return listStyles();
  });
  const shootWith = (profile: StyleProfile) => {
    dispatch({ type: 'confirmed', profile });
    navigate('/shoot');
  };
  const remove = (id: string) => {
    forgetStyle(id);
    setStyles(listStyles());
  };
  const start = () => {
    dispatch({ type: 'reset' });
    resetCostLog();
    navigate('/about');
  };
  const clearProgress = () => {
    if (!window.confirm('Clear the style you’re building? Its photos and analysis will be deleted.')) return;
    dispatch({ type: 'reset' });
    resetCostLog();
  };
  return (
    <div className="space-y-6">
      <p className="eyebrow">Before your shoot</p>
      <h1 className="display">Find the style you keep saving.</h1>
      <p className="lead">
        Pick photos you admire. PhotoGENic points out what they have in common, shows you where it appears, and turns the parts you choose into advice for your next shoot.
      </p>
      <p className="hint">You can browse before uploading. Analysis sends a smaller copy of your selected photos to your configured AI provider.</p>
      <ol className="space-y-2">
        {STEPS.map((s, i) => (
          <li key={s} className="flex gap-3 text-sm">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent text-xs font-bold text-accent-ink">{i + 1}</span>
            <span>{s}</span>
          </li>
        ))}
      </ol>
      <div className="flex flex-col gap-3">
        {resume ? (
          <>
            <button type="button" className="btn-primary" onClick={() => navigate(resume)}>
              Continue where you left off
            </button>
            <button type="button" className="btn-secondary" onClick={clearProgress}>Clear Progress</button>
          </>
        ) : (
          <button type="button" className="btn-primary" onClick={start}>Start</button>
        )}
        <button type="button" className="btn-secondary" onClick={() => navigate('/shoot/quick')}>Get feedback on one shot</button>
      </div>
      {styles.length > 0 && (
        <section className="space-y-3" aria-labelledby="your-styles">
          <h2 id="your-styles" className="text-lg font-bold">Your styles</h2>
          <p className="hint">Styles you saved in this browser. Shoot with one again without picking photos.</p>
          <ul className="space-y-3" aria-label="Your styles">
            {styles.map((p) => (
              <li key={p.id} className="card space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="font-bold">{p.name}</h3>
                    <p className="hint">Saved {new Date(p.createdAt).toLocaleDateString()} · {p.themes.length} theme{p.themes.length === 1 ? '' : 's'}</p>
                  </div>
                  <button type="button" className="shrink-0 text-sm font-semibold text-muted underline" aria-label={`Remove ${p.name}`} onClick={() => remove(p.id)}>Remove</button>
                </div>
                <ul className="flex flex-wrap gap-1 text-xs">
                  {p.themes.map((t) => <li key={t.id} className="rounded-full bg-accent px-2 py-0.5 text-accent-ink">{t.name}</li>)}
                </ul>
                <button type="button" className="btn-primary w-full" aria-label={`Shoot with ${p.name}`} onClick={() => shootWith(p)}>Shoot with this style</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
