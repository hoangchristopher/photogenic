import { useEffect, useState, type ReactNode } from 'react';
import { Redirect } from './components/Redirect';
import { SettingsSheet } from './components/SettingsSheet';
import { TopBar } from './components/TopBar';
import { OPEN_SETTINGS_EVENT } from './lib/events';
import { hasKey } from './lib/openrouter';
import { useHashRoute } from './lib/router';
import { About } from './screens/About';
import { Analyzing } from './screens/Analyzing';
import { Confirm } from './screens/Confirm';
import { Finish } from './screens/Finish';
import { Inspect } from './screens/Inspect';
import { Saved } from './screens/Saved';
import { Shoot } from './screens/Shoot';
import { Select } from './screens/Select';
import { Summary } from './screens/Summary';
import { Welcome } from './screens/Welcome';
import { SessionProvider, useSession, type SessionState } from './state/session';

export default function App() {
  return (
    <SessionProvider>
      <Shell />
    </SessionProvider>
  );
}

function screenFor(segments: string[], s: SessionState): ReactNode {
  const [head, arg] = segments;
  switch (head) {
    case undefined:
      return <Welcome />;
    case 'about':
      return <About />;
    case 'select':
      return <Select />;
    case 'analyzing':
      return s.photos.length ? <Analyzing /> : <Redirect to="/select" />;
    case 'summary':
      return s.synthesis.status === 'done' ? <Summary /> : <Redirect to={s.photos.length ? '/analyzing' : '/select'} />;
    case 'inspect':
      return s.synthesis.status === 'done' ? <Inspect index={Number(arg) || 0} /> : <Redirect to="/summary" />;
    case 'confirm':
      return s.synthesis.status === 'done' ? <Confirm /> : <Redirect to="/summary" />;
    case 'saved':
      return s.profile ? <Saved /> : <Redirect to="/confirm" />;
    case 'shoot':
      return arg === 'quick' ? <Shoot key="quick" quick /> : s.profile ? <Shoot key="style" /> : <Redirect to="/confirm" />;
    case 'finish':
      return <Finish quick={arg === 'quick'} />;
    default:
      return <Redirect to="/" />;
  }
}

function Shell() {
  const { segments, path } = useHashRoute();
  const { state, ready, persistent } = useSession();
  const [settings, setSettings] = useState<null | 'manual' | 'nokey'>(() => (hasKey() ? null : 'nokey'));

  useEffect(() => {
    const open = () => setSettings('manual');
    window.addEventListener(OPEN_SETTINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, open);
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [path]);

  const fullScreen = segments[0] === 'shoot';
  return (
    <div className="min-h-dvh bg-bg text-ink">
      {!fullScreen && <TopBar onSettings={() => setSettings('manual')} />}
      {!persistent && (
        <p className="bg-warn-soft px-4 py-2 text-center text-xs">This browser isn't saving progress. Keep this tab open until you're done.</p>
      )}
      {fullScreen ? (
        ready ? screenFor(segments, state) : <p className="text-center text-muted">Loading…</p>
      ) : (
        <main className="mx-auto max-w-xl px-4 pb-28 pt-6">
          {ready ? screenFor(segments, state) : <p className="text-center text-muted">Loading…</p>}
        </main>
      )}
      {settings && <SettingsSheet reason={settings} onClose={() => setSettings(null)} />}
    </div>
  );
}
