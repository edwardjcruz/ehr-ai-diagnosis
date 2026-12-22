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
        <span className="brand-mark">h</span>
        <span>havenchart</span>
      </span>
      <h1>Your health records, in one place.</h1>
      <p className="subhead">
        See a synthetic patient’s labs, visits and medications, and ask questions that get answers linked to the
        records.
      </p>
      <div className="welcome-actions">
        <button className="primary" onClick={() => open.start()} disabled={open.busy}>
          Explore the demo <span aria-hidden="true">→</span>
        </button>
        <button className="secondary" onClick={onConnect}>
          Connect a sandbox EHR
        </button>
      </div>
      {open.error && <Notice>{open.error.message}</Notice>}
      <ul className="welcome-facts">
        <li>
          <span className="record-icon teal" aria-hidden="true">⌁</span>
          <b>FHIR R4 records</b>
          <p>Labs, visits, medications and documents from more than one organization.</p>
        </li>
        <li>
          <span className="record-icon blue" aria-hidden="true">⌑</span>
          <b>SMART on FHIR</b>
          <p>Connect a public sandbox with read-only access, and disconnect at any time.</p>
        </li>
        <li>
          <span className="record-icon purple" aria-hidden="true">✦</span>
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
      <span className="footer-divider">·</span>
      <span>Designed &amp; built by Eddie Cruz</span>
    </footer>
  );
}
