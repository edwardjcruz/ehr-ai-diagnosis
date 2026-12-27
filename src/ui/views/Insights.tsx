import { ArrowUp, Info } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api, type Answer, type ApiError } from '../api';
import { AiAnswer } from '../components/AiAnswer';
import { Flag } from '../components/Flag';
import { ErrorState, Loading } from '../components/States';
import { useAction, useLoad } from '../hooks';
import { reviewHeadline } from './Overview';

const EXAMPLES = [
  'What changed in my latest lab results?',
  'What did my heart monitor show?',
  'What is my blood type?',
];

type AnswerAction = { busy: boolean; error: ApiError | null; data: Answer | null };

function Ask({ enabled }: { enabled: boolean }) {
  const [question, setQuestion] = useState('');
  const [asked, setAsked] = useState('');
  const answer = useAction(api.ask);

  function submit(text: string) {
    if (!text.trim() || answer.busy) return;
    setQuestion(text);
    setAsked(text.trim());
    void answer.start(text);
  }

  return (
    <section className="panel ask">
      <h2>Ask about your records</h2>
      <p className="panel-copy">Answers use only this patient’s records.</p>
      <form
        className="ask-input"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          submit(question);
        }}
      >
        <input
          aria-label="Ask about your records"
          placeholder="Ask a question about your records…"
          maxLength={500}
          value={question}
          disabled={!enabled}
          onChange={(event) => setQuestion(event.target.value)}
        />
        <button aria-label="Send question" disabled={!enabled || answer.busy || !question.trim()}>
          <ArrowUp />
        </button>
      </form>
      <div className="examples">
        {EXAMPLES.map((example) => (
          <button key={example} onClick={() => submit(example)} disabled={!enabled || answer.busy}>
            {example}
          </button>
        ))}
      </div>
      {!enabled && <p className="notice">AI answers aren’t set up on this copy of the demo. Everything else works.</p>}
      {asked && (answer.busy || answer.data || answer.error) && <p className="asked">{asked}</p>}
      <AiAnswer busy={answer.busy} error={answer.error} answer={answer.data} request={asked} />
    </section>
  );
}

/** The answer to a card's button. It gets the full width, so a long one doesn't stretch the cards. */
function CardAnswer({ title, action }: { title: string; action: AnswerAction }) {
  const { busy, error, data } = action;
  if (!busy && !error && !data) return null;
  return (
    <section className="panel insight-answer" aria-label={title} ref={showOnScreen}>
      <h2>{title}</h2>
      <AiAnswer busy={busy} error={error} answer={data} request={title} />
    </section>
  );
}

const showOnScreen = (element: HTMLElement | null) => element?.scrollIntoView?.({ block: 'nearest' });

export function Insights({ aiEnabled }: { aiEnabled: boolean }) {
  const { data, error, reload } = useLoad(api.overview, 'overview');
  const summary = useAction(() => api.labSummary());
  const questions = useAction(api.visitQuestions);
  const hasLabs = data && data.lab_review.checked + data.lab_review.without_range > 0;

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">AI INSIGHTS · BETA</p>
          <h1>Make sense of your records</h1>
          <p className="subhead">Plain-language context based only on the connected records.</p>
        </div>
      </div>
      <div className="ai-notice">
        <Info />
        <p>
          Havenchart helps you prepare for conversations with your clinician. It doesn’t diagnose, treat or replace
          medical advice. For urgent symptoms, call 911 or your local emergency number.
        </p>
      </div>
      {error && <ErrorState error={error} onRetry={reload} />}
      {!error && !data && <Loading />}
      {data && (
        <div className="insight-grid">
          <article className="panel insight-card featured">
            <p className="eyebrow">LAB REVIEW</p>
            <h2>{reviewHeadline(data.lab_review)}</h2>
            {data.lab_review.outside_range.length > 0 && (
              <ul className="flagged">
                {data.lab_review.outside_range.map((result) => (
                  <li key={result.id}>
                    <a className="row-link" href={`#records/${result.id}`}>
                      {result.title}
                    </a>
                    <span>
                      <b>{result.value_text}</b> {result.unit}
                    </span>
                    <Flag flag={result.flag} />
                  </li>
                ))}
              </ul>
            )}
            <p>
              {data.lab_review.outside_range.length > 0
                ? 'Results like these can have many causes and are worth reviewing with your care team.'
                : 'This compares each result with the range the lab sent. It can’t rule out a health problem.'}
            </p>
            {aiEnabled && hasLabs && (
              <button className="primary small" onClick={() => summary.start()} disabled={summary.busy}>
                Explain my lab results
              </button>
            )}
          </article>
          <CardAnswer title="Your lab results in plain language" action={summary} />
          <article className="panel insight-card">
            <p className="eyebrow">PREPARE FOR YOUR VISIT</p>
            <h2>Questions to bring to your next visit</h2>
            <p>AI can draft a short list from your recent results and visit notes.</p>
            {aiEnabled && (
              <button className="primary small" onClick={() => questions.start()} disabled={questions.busy}>
                Draft my questions
              </button>
            )}
          </article>
          <CardAnswer title="Questions for your next visit" action={questions} />
        </div>
      )}
      <Ask enabled={aiEnabled} />
    </>
  );
}
