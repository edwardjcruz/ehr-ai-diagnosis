import { useCallback, useEffect, useState } from 'react';
import { api, type Session } from './api';
import { AboutDialog } from './components/AboutDialog';
import { ConnectDialog } from './components/ConnectDialog';
import { ErrorState, Loading } from './components/States';
import { initials } from './format';
import { useLoad, useRoute, type Route } from './hooks';
import { Connections } from './views/Connections';
import { Insights } from './views/Insights';
import { Overview } from './views/Overview';
import { RecordPage } from './views/RecordPage';
import { Records } from './views/Records';
import { Footer, Welcome } from './views/Welcome';

const NAV = [
  { view: 'overview', label: 'Overview', icon: '⌂' },
  { view: 'records', label: 'Health records', icon: '▤' },
  { view: 'connections', label: 'Connections', icon: '⌁' },
  { view: 'insights', label: 'AI insights', icon: '✦' },
] as const;

const CONNECTION_RESULTS: Record<string, string> = {
  connected: 'Connected. You are now viewing the sandbox patient you chose.',
  declined: 'You declined access, so nothing was imported.',
  expired: 'That connection attempt expired. Please start again.',
  failed: 'The sandbox connection failed, so nothing was imported. Please try again.',
};

/** Read the result that the sign-in redirect left in the address, then clear it. */
function takeConnectionResult(): string {
  const result = new URLSearchParams(window.location.search).get('connection');
  if (!result) return '';
  window.history.replaceState(null, '', window.location.pathname + window.location.hash);
  return CONNECTION_RESULTS[result] ?? '';
}

export function DemoBanner() {
  return (
    <div className="demo-banner" role="note">
      Demo: synthetic data, not for medical use
    </div>
  );
}

function Profile({ session, onSwitch, onLeave }: { session: Session; onSwitch: (key: string) => void; onLeave: () => void }) {
  const [open, setOpen] = useState(false);
  const patient = session.patient!;
  const close = () => setOpen(false);
  return (
    <div className="profile-area" onKeyDown={(event) => event.key === 'Escape' && close()}>
      {open && (
        <div className="profile-menu">
          <p>Sample patients</p>
          {session.demo_patients.map((demo) => (
            <button
              key={demo.key}
              aria-pressed={demo.key === patient.demo_key}
              onClick={() => {
                close();
                onSwitch(demo.key);
              }}
            >
              {demo.name}
              {demo.key === patient.demo_key && <span aria-hidden="true"> ✓</span>}
            </button>
          ))}
          <hr />
          <button onClick={onLeave}>Leave the demo</button>
        </div>
      )}
      <button className="profile" aria-expanded={open} aria-label="Switch patient" onClick={() => setOpen(!open)}>
        <span className="avatar" aria-hidden="true">
          {initials(patient.full_name)}
        </span>
        <span>
          <strong>{patient.full_name}</strong>
          <small>{patient.demo_key ? 'Synthetic patient' : 'Sandbox patient'}</small>
        </span>
        <b aria-hidden="true">⌄</b>
      </button>
    </div>
  );
}

interface ShellProps {
  session: Session;
  route: Route;
  onConnect: () => void;
  onAbout: () => void;
  onSwitch: (key: string) => void;
  onLeave: () => void;
  onDisconnected: () => Promise<void>;
}

function Shell({ session, route, onConnect, onAbout, onSwitch, onLeave, onDisconnected }: ShellProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => setMenuOpen(false), [route.view, route.recordId]);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: KeyboardEvent) => event.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menuOpen]);

  const patient = session.patient!;
  return (
    <div className="app-shell">
      <aside id="sidebar" className={menuOpen ? 'sidebar open' : 'sidebar'}>
        <a className="brand" href="#overview" aria-label="Havenchart home">
          <span className="brand-mark">h</span>
          <span>havenchart</span>
        </a>
        <nav aria-label="Main navigation">
          {NAV.map((item) => (
            <a
              key={item.view}
              className={item.view === route.view ? 'nav-link active' : 'nav-link'}
              aria-current={item.view === route.view ? 'page' : undefined}
              aria-label={item.label}
              href={`#${item.view}`}
              onClick={() => setMenuOpen(false)}
            >
              <span aria-hidden="true">{item.icon}</span>
              <span className="nav-label">{item.label}</span>
              {item.view === 'insights' && <i>Beta</i>}
            </a>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button className="nav-link" onClick={onAbout} aria-label="About this demo">
            <span aria-hidden="true">?</span>
            <span className="nav-label">About this demo</span>
          </button>
          <Profile session={session} onSwitch={onSwitch} onLeave={onLeave} />
        </div>
      </aside>
      {menuOpen && <div className="menu-backdrop" onClick={() => setMenuOpen(false)} />}

      <main>
        <header className="topbar">
          <button
            className="menu-button"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            aria-controls="sidebar"
            onClick={() => setMenuOpen(!menuOpen)}
          >
            ☰
          </button>
          <div className="secure-note">
            Viewing <b>{patient.full_name}</b>, a synthetic {patient.demo_key ? '' : 'sandbox '}patient
          </div>
        </header>
        {route.view === 'overview' && <Overview onConnect={onConnect} />}
        {route.view === 'records' && !route.recordId && <Records onConnect={onConnect} />}
        {route.view === 'records' && route.recordId && (
          <RecordPage key={route.recordId} id={route.recordId} aiEnabled={session.ai_enabled} />
        )}
        {route.view === 'connections' && <Connections onConnect={onConnect} onDisconnected={onDisconnected} />}
        {route.view === 'insights' && <Insights aiEnabled={session.ai_enabled} />}
        <Footer />
      </main>
    </div>
  );
}

export function App() {
  const route = useRoute();
  const loaded = useLoad(api.session, 'session');
  const [changed, setChanged] = useState<Session | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [about, setAbout] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    const result = takeConnectionResult();
    if (result) setMessage(result);
  }, []);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 6000);
    return () => window.clearTimeout(timer);
  }, [message]);

  const session = changed ?? loaded.data;

  const openDemo = useCallback(async (key?: string) => {
    const next = await api.openDemo(key);
    window.location.hash = 'overview';
    setChanged(next);
  }, []);

  async function change(action: () => Promise<void>) {
    try {
      await action();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Something went wrong. Please try again.');
    }
  }

  const leave = () =>
    change(async () => {
      await api.leave();
      setChanged(await api.session());
    });

  async function disconnected() {
    setChanged(await api.session());
    setMessage('Disconnected. The tokens and imported records were deleted.');
  }

  return (
    <>
      <DemoBanner />
      {loaded.error && !session && (
        <main className="welcome">
          <ErrorState error={loaded.error} onRetry={loaded.reload} />
        </main>
      )}
      {!loaded.error && !session && (
        <main className="welcome">
          <Loading label="Opening Havenchart" />
        </main>
      )}
      {session && !session.patient && <Welcome onOpen={() => openDemo()} onConnect={() => setConnecting(true)} />}
      {session?.patient && (
        <Shell
          // A new patient starts with fresh screens, so two people's data never mix.
          key={session.patient.demo_key ?? session.patient.full_name}
          session={session}
          route={route}
          onConnect={() => setConnecting(true)}
          onAbout={() => setAbout(true)}
          onSwitch={(key) => change(() => openDemo(key))}
          onLeave={leave}
          onDisconnected={disconnected}
        />
      )}
      {connecting && <ConnectDialog onClose={() => setConnecting(false)} />}
      {about && <AboutDialog onClose={() => setAbout(false)} />}
      <div className={message ? 'toast show' : 'toast'} role="status">
        {message}
      </div>
    </>
  );
}
