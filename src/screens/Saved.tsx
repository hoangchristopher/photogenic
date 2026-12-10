import { BackButton } from '../components/BackButton';
import { money } from '../lib/format';
import { resetCostLog, sessionTotal } from '../lib/openrouter';
import { navigate } from '../lib/router';
import { useSession } from '../state/session';

export function Saved() {
  const { state, dispatch } = useSession();
  const profile = state.profile;
  if (!profile) return null;

  return (
    <div className="space-y-6 text-center">
      <BackButton to="/confirm" />
      <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-accent text-3xl text-accent-ink" aria-hidden="true">✓</div>
      <header className="space-y-2">
        <p className="eyebrow">Saved</p>
        <h1 className="display">Ready to assist your photoshoot.</h1>
        <p className="lead">Turn your phone sideways when you start: the coach suggests one move after every shot.</p>
      </header>

      <section className="card text-left">
        <p className="text-lg font-bold">{profile.name}</p>
        <p className="hint">Level: {profile.user.level} · {profile.themes.length} theme{profile.themes.length > 1 ? 's' : ''}</p>
        {profile.goal && <p className="mt-1 text-sm text-muted">Your goal: “{profile.goal}”</p>}
        <ul className="mt-2 list-inside list-disc text-sm">
          {profile.themes.map((t) => <li key={t.id}>{t.name}</li>)}
        </ul>
      </section>

      <div className="flex flex-col gap-3">
        <button type="button" className="btn-primary" onClick={() => navigate('/shoot')}>Start shooting →</button>
        <button
          type="button"
          className="text-sm font-semibold text-accent-ink underline"
          onClick={() => {
            dispatch({ type: 'reset' });
            resetCostLog();
            navigate('/');
          }}
        >
          Back to Home
        </button>
      </div>
      <p className="hint">{sessionTotal() === null ? 'The provider did not report the full session cost.' : `AI calls for this session cost ${money(sessionTotal())}.`}</p>
    </div>
  );
}
