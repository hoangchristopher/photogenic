import { resetCostLog } from '../lib/openrouter';
import { navigate } from '../lib/router';
import { useSession, type SessionState } from '../state/session';

export function resumeRoute(s: SessionState): string | null {
  if (s.profile) return '/saved';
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
  const start = () => {
    dispatch({ type: 'reset' });
    resetCostLog();
    navigate('/about');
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
        {resume && (
          <button type="button" className="btn-primary" onClick={() => navigate(resume)}>
            Continue where you left off
          </button>
        )}
        <button type="button" className={resume ? 'btn-secondary' : 'btn-primary'} onClick={start}>
          {resume ? 'Start over' : 'Start'}
        </button>
        <button type="button" className="btn-secondary" onClick={() => navigate('/shoot/quick')}>Get feedback on one shot</button>
      </div>
    </div>
  );
}
