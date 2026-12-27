import type { TracedAnswer } from '../answerTrace';
import type { Section } from '../hooks';
import { HowAi } from './how/HowAi';
import { HowRecords } from './how/HowRecords';
import { HowSignIn } from './how/HowSignIn';

const TABS: { section: Section; label: string }[] = [
  { section: 'records', label: 'FHIR records' },
  { section: 'sign-in', label: 'Sandbox sign-in' },
  { section: 'ai', label: 'AI answers' },
];

interface Props {
  section: Section;
  recordId: string | null;
  aiEnabled: boolean;
  traced: TracedAnswer | null;
  onConnect: () => void;
}

export function HowItWorks({ section, recordId, aiEnabled, traced, onConnect }: Props) {
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">BEHIND THE SCREENS</p>
          <h1>How this works</h1>
          <p className="subhead">Follow a record, a sign-in and an AI answer through the app.</p>
        </div>
      </div>
      <nav className="record-tabs" aria-label="How this works">
        {TABS.map((tab) => (
          <a
            key={tab.section}
            className={tab.section === section ? 'selected' : undefined}
            aria-current={tab.section === section ? 'page' : undefined}
            href={`#how/${tab.section}`}
          >
            {tab.label}
          </a>
        ))}
      </nav>
      {section === 'records' && <HowRecords recordId={recordId} />}
      {section === 'sign-in' && <HowSignIn onConnect={onConnect} />}
      {section === 'ai' && <HowAi aiEnabled={aiEnabled} traced={traced} />}
    </>
  );
}
