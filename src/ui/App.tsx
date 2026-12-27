import { Check, ChevronsUpDown, CircleHelp, FileText, House, Menu, Plug, Sparkles, Workflow, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnswerTrace, type TracedAnswer } from './answerTrace';
import { api, type Session } from './api';
import { AboutDialog } from './components/AboutDialog';
import { Brand } from './components/Brand';
import { ConnectDialog } from './components/ConnectDialog';
import { ErrorState, Loading } from './components/States';
import { DemoBanner } from './DemoBanner';
import { initials } from './format';
import { useLoad, useRoute, type Route } from './hooks';
import { Connections } from './views/Connections';
import { HowItWorks } from './views/HowItWorks';
import { Insights } from './views/Insights';
import { Overview } from './views/Overview';
import { RecordPage } from './views/RecordPage';
import { Records } from './views/Records';
import { Footer, Welcome } from './views/Welcome';

const NAV = [
  { view: 'overview', label: 'Overview', icon: House },
  { view: 'records', label: 'Health records', icon: FileText },
  { view: 'connections', label: 'Connections', icon: Plug },
  { view: 'insights', label: 'AI insights', icon: Sparkles },
  { view: 'how', label: 'How this works', icon: Workflow },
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

function Profile({
  session,
  onSwitch,
  onLeave,
}: {
  session: Session;
  onSwitch: (key: string) => void;
  onLeave: () => void;
}) {
  const [open, setOpen] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const patient = session.patient!;
  const close = () => setOpen(false);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!area.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  return (
    <div className="profile-area" ref={area} onKeyDown={(event) => event.key === 'Escape' && close()}>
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
              {demo.key === patient.demo_key && <Check />}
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
        <ChevronsUpDown />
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
  const [traced, setTraced] = useState<TracedAnswer | null>(null);

  useEffect(() => setMenuOpen(false), [route.view, route.recordId]);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: KeyboardEvent) => event.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menuOpen]);

  const title = NAV.find((item) => item.view === route.view)?.label;
  useEffect(() => {
    document.title = `${title} | Havenchart`;
  }, [title]);

  const patient = session.patient!;
  return (
    <div className="app-shell">
      <aside id="sidebar" className={menuOpen ? 'sidebar open' : 'sidebar'}>
        <a className="brand" href="#overview" aria-label="Havenchart home">
          <Brand />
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
              <item.icon />
              <span className="nav-label">{item.label}</span>
              {item.view === 'insights' && <i>Beta</i>}
            </a>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button className="nav-link" onClick={onAbout} aria-label="About this demo">
            <CircleHelp />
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
            {menuOpen ? <X /> : <Menu />}
          </button>
          <div className="viewing">
            Viewing <b>{patient.full_name}</b>, a synthetic {patient.demo_key ? '' : 'sandbox '}patient
          </div>
        </header>
        <AnswerTrace value={setTraced}>
          {route.view === 'overview' && <Overview onConnect={onConnect} />}
          {route.view === 'records' && !route.recordId && <Records onConnect={onConnect} />}
          {route.view === 'records' && route.recordId && (
            <RecordPage key={route.recordId} id={route.recordId} aiEnabled={session.ai_enabled} />
          )}
          {route.view === 'connections' && <Connections onConnect={onConnect} onDisconnected={onDisconnected} />}
          {route.view === 'insights' && <Insights aiEnabled={session.ai_enabled} />}
          {route.view === 'how' && (
            <HowItWorks
              section={route.section}
              recordId={route.recordId}
              aiEnabled={session.ai_enabled}
              traced={traced}
              onConnect={onConnect}
            />
          )}
        </AnswerTrace>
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
