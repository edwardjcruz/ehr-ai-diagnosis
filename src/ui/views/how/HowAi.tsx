import { useEffect, useRef } from 'react';
import type { TracedAnswer } from '../../answerTrace';
import { api, type Answer } from '../../api';
import { AiAnswer } from '../../components/AiAnswer';
import { useAction } from '../../hooks';

const EXAMPLE = 'What changed in my latest lab results?';

const DROPPED: Record<Answer['dropped'][number], string> = {
  empty: 'it was empty',
  source: 'it didn’t name a real source',
  number: 'it had a number that its sources don’t contain',
};

const count = (number: number, noun: string) => `${number} ${noun}${number === 1 ? '' : 's'}`;

export function HowAi({ aiEnabled, traced }: { aiEnabled: boolean; traced: TracedAnswer | null }) {
  const example = useAction(() => api.ask(EXAMPLE));
  const shown = example.data ? { request: EXAMPLE, answer: example.data } : traced;
  return (
    <div className="record-sections">
      <section className="panel">
        <h2>Which records the AI used</h2>
        <p className="panel-copy">
          The server numbers the patient’s records and sends them to Claude with the question. Claude must name the
          records behind each statement, and the server checks them before you see the answer. The checks catch made-up
          sources and numbers. They can’t prove that the wording is right.
        </p>
        {!shown && aiEnabled && (
          <button className="primary small" onClick={() => example.start()} disabled={example.busy}>
            Try it: “{EXAMPLE}”
          </button>
        )}
        {!shown && <AiAnswer busy={example.busy} error={example.error} answer={null} />}
        {!aiEnabled && (
          <p className="notice">AI answers aren’t set up on this copy of the demo, so there is no answer to show.</p>
        )}
      </section>
      {shown && <Trace request={shown.request} answer={shown.answer} />}
    </div>
  );
}

function Trace({ request, answer }: TracedAnswer) {
  const citedIds = new Set(answer.statements.flatMap((statement) => statement.sources.map((source) => source.id)));
  const cited = answer.sent.filter((record) => citedIds.has(record.id));
  const written = answer.statements.length + answer.dropped.length;
  return (
    <>
      <section className="panel">
        <p className="eyebrow">THE REQUEST</p>
        <h2>{request}</h2>
        <dl className="facts trace-facts">
          <div>
            <dt>Records sent</dt>
            <dd>
              {answer.records_used} of {answer.records_total}
            </dd>
          </div>
          <div>
            <dt>Model</dt>
            <dd className="model-name">{answer.model}</dd>
          </div>
          <div>
            <dt>Statements written</dt>
            <dd>{written}</dd>
          </div>
          <div>
            <dt>Dropped by the checks</dt>
            <dd>{answer.dropped.length}</dd>
          </div>
          <div>
            <dt>Records cited</dt>
            <dd>{cited.length}</dd>
          </div>
        </dl>
        {[...new Set(answer.dropped)].map((reason) => (
          <p className="notice" key={reason}>
            The server dropped {count(answer.dropped.filter((item) => item === reason).length, 'statement')} because{' '}
            {DROPPED[reason]}.
          </p>
        ))}
      </section>
      <section className="panel">
        <h2>The answer and its sources</h2>
        <AiAnswer busy={false} error={null} answer={answer} />
      </section>
      <section className="panel">
        <h2>What Claude read</h2>
        <p className="panel-copy">
          Each record is one short line. {cited.length > 0 && 'The cited ones are highlighted. '}Select a number to open
          the record.
        </p>
        <Sent answer={answer} citedIds={citedIds} />
      </section>
    </>
  );
}

function Sent({ answer, citedIds }: { answer: Answer; citedIds: Set<string> }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The list is long, so start at the first cited record and its heading.
    const first = box.current?.querySelector<HTMLElement>('.cited');
    if (first) box.current!.scrollTop = first.offsetTop - 60;
  }, [answer]);
  return (
    <div ref={box} className="code sent" tabIndex={0} role="region" aria-label="Records sent to Claude">
      {answer.sent.map((record, index) => (
        <div key={record.reference}>
          {record.heading !== answer.sent[index - 1]?.heading && <p>{record.heading}</p>}
          <div className={citedIds.has(record.id) ? 'cited' : undefined}>
            <a href={`#records/${record.id}`}>[{record.reference}]</a> {record.line}
          </div>
        </div>
      ))}
    </div>
  );
}
