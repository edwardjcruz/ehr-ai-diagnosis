import { ArrowRight, Files, ShieldCheck, Sparkles } from 'lucide-react';
import { Brand } from '../components/Brand';
import { useAction } from '../hooks';
import { Notice } from '../components/Notice';

interface Props {
  onOpen: () => Promise<void>;
  onConnect: () => void;
}

export function Welcome({ onOpen, onConnect }: Props) {
  const open = useAction(onOpen);
  return (
    <main className="welcome">
      <span className="brand">
        <Brand />
      </span>
      <h1>Your health records, in one place.</h1>
      <p className="subhead">
        See a synthetic patient’s labs, visits and medications, and ask questions that get answers linked to the
        records.
      </p>
      <div className="welcome-actions">
        <button className="primary" onClick={() => open.start()} disabled={open.busy}>
          Explore the demo <ArrowRight />
        </button>
        <button className="secondary" onClick={onConnect}>
          Connect a sandbox EHR
        </button>
      </div>
      {open.error && <Notice>{open.error.message}</Notice>}
      <ul className="welcome-facts">
        <li>
          <span className="icon teal">
            <Files />
          </span>
          <b>FHIR R4 records</b>
          <p>Labs, visits, medications and documents from more than one organization.</p>
        </li>
        <li>
          <span className="icon blue">
            <ShieldCheck />
          </span>
          <b>SMART on FHIR</b>
          <p>Connect a public sandbox with read-only access, and disconnect at any time.</p>
        </li>
        <li>
          <span className="icon purple">
            <Sparkles />
          </span>
          <b>Cited AI answers</b>
          <p>Each statement links to its source. If the record has no answer, the app says so.</p>
        </li>
      </ul>
      <Footer />
    </main>
  );
}

export function Footer() {
  return (
    <footer className="site-footer">
      <span>Havenchart portfolio demo</span>
      <span aria-hidden="true">·</span>
      <span>Designed &amp; built by Eddie Cruz</span>
    </footer>
  );
}
