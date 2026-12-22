import { useState, type FormEvent } from 'react';
import { api } from '../api';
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

function Ask() {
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
    <section className="ask-card ask-stack">
      <div className="ask-row">
        <div>
          <span className="ask-star" aria-hidden="true">
            ✦
          </span>
          <h2>Ask about your records</h2>
          <p>Answers use only this patient’s records.</p>
        </div>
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
            onChange={(event) => setQuestion(event.target.value)}
          />
          <button aria-label="Send question" disabled={answer.busy || !question.trim()}>
            ↑
          </button>
        </form>
      </div>
      <div className="examples">
        {EXAMPLES.map((example) => (
          <button key={example} onClick={() => submit(example)} disabled={answer.busy}>
            {example}
          </button>
        ))}
      </div>
      {asked && (answer.busy || answer.data || answer.error) && <p className="asked">{asked}</p>}
      <AiAnswer busy={answer.busy} error={answer.error} answer={answer.data} />
    </section>
  );
}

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
        <span aria-hidden="true">✦</span>
        <p>
          Havenchart helps you prepare for conversations with your clinician. It doesn’t diagnose, treat or replace
          medical advice. For urgent symptoms, call 911 or your local emergency number.
        </p>
      </div>
      {!aiEnabled && (
        <p className="notice">AI answers aren’t set up on this copy of the demo. Everything else works.</p>
      )}
      {error && <ErrorState error={error} onRetry={reload} />}
      {!error && !data && <Loading />}
      {data && (
        <div className="insight-grid">
          <article className="insight-card featured">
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
            <AiAnswer busy={summary.busy} error={summary.error} answer={summary.data} />
          </article>
          <article className="insight-card">
            <span className="record-icon yellow" aria-hidden="true">
              ☼
            </span>
            <p className="eyebrow">PREPARE FOR YOUR VISIT</p>
            <h2>Questions to bring to your next visit</h2>
            <p>AI can draft a short list from your recent results and visit notes.</p>
            {aiEnabled && (
              <button className="primary small" onClick={() => questions.start()} disabled={questions.busy}>
                Draft my questions
              </button>
            )}
            <AiAnswer busy={questions.busy} error={questions.error} answer={questions.data} />
          </article>
        </div>
      )}
      <Ask />
    </>
  );
}
