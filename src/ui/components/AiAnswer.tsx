import { useContext } from 'react';
import { AnswerTrace } from '../answerTrace';
import type { Answer, ApiError, Notice } from '../api';
import { formatDate } from '../format';

function Notices({ notices }: { notices: Notice[] }) {
  return notices.map((notice) => (
    <p key={notice.kind} className={`notice notice-${notice.kind}`}>
      {notice.text}
    </p>
  ));
}

interface Props {
  busy: boolean;
  error: ApiError | null;
  answer: Answer | null;
  /** What the visitor asked for. With it, the answer links to how it was made. */
  request?: string;
}

/** An AI answer. Every statement links to the records it came from. */
export function AiAnswer({ busy, error, answer, request }: Props) {
  const trace = useContext(AnswerTrace);
  return (
    <div className="answer" aria-live="polite">
      {busy && (
        <p className="answer-busy">
          <span className="spinner" aria-hidden="true" />
          Reading the records. This can take up to a minute.
        </p>
      )}
      {!busy && error && (
        <>
          <Notices notices={error.notices} />
          <p className="notice">{error.message}</p>
        </>
      )}
      {!busy && answer && (
        <>
          <Notices notices={answer.notices.filter((notice) => notice.kind === 'emergency')} />
          {answer.statements.length > 0 && (
            <ul className="statements">
              {answer.statements.map((statement, index) => (
                <li key={index}>
                  <p>{statement.text}</p>
                  {statement.sources.length > 0 && (
                    <div className="sources">
                      <span>Source:</span>
                      {statement.sources.map((source) => (
                        <a key={source.id} href={`#records/${source.id}`}>
                          {source.title}
                          {source.date && `, ${formatDate(source.date)}`}
                        </a>
                      ))}
                    </div>
                  )}
                  {statement.averages.map((average) => (
                    <div className="sources" key={`${average.title} ${average.unit}`}>
                      <span>
                        {average.title} average, calculated by Havenchart from {average.results.length} results:
                      </span>
                      {average.results.map((result) => (
                        <a key={result.id} href={`#records/${result.id}`}>
                          {formatDate(result.date)}
                        </a>
                      ))}
                    </div>
                  ))}
                </li>
              ))}
            </ul>
          )}
          <Notices notices={answer.notices.filter((notice) => notice.kind !== 'emergency')} />
          <p className="answer-note">
            Written by AI from{' '}
            {answer.records_used < answer.records_total
              ? `${answer.records_used} of ${answer.records_total} records`
              : `${answer.records_total} records`}
            . Check the linked sources.{' '}
            {request && (
              <a href="#how/ai" onClick={() => trace({ request, answer })}>
                See how this answer was made
              </a>
            )}
          </p>
        </>
      )}
    </div>
  );
}
