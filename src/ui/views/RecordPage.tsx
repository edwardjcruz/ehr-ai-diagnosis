import { ArrowLeft, ArrowRight } from 'lucide-react';
import { api, type RecordDetail } from '../api';
import { AiAnswer } from '../components/AiAnswer';
import { Flag } from '../components/Flag';
import { ErrorState, Loading } from '../components/States';
import { TrendChart } from '../components/TrendChart';
import { averageBasis, categoryStyle, formatDate, formatTime } from '../format';
import { useAction, useLoad } from '../hooks';

function Results({ record }: { record: RecordDetail }) {
  return (
    <section className="panel">
      <h2>Results</h2>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Test</th>
              <th>Result</th>
              <th>Reference range</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {record.results.map((result) => (
              <tr key={result.id}>
                <td>
                  <a className="row-link" href={`#records/${result.id}`}>
                    {result.title}
                  </a>
                </td>
                <td>
                  <b>{result.value_text || 'No value'}</b> {result.unit}
                </td>
                <td>{result.range_text || 'Not provided'}</td>
                <td>{result.flag ? <Flag flag={result.flag} /> : 'Not flagged'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function History({ record }: { record: RecordDetail }) {
  const trend = record.trend;
  if (!trend || trend.points.length === 0) return null;
  return (
    <section className="panel">
      <h2>{trend.points.length > 1 ? 'Trend' : 'Only one result so far'}</h2>
      {trend.points.length > 1 && <TrendChart trend={trend} title={record.title} />}
      {trend.average && (
        <p className="average">
          <strong>
            <i aria-hidden="true" />
            Your average: {trend.average.value_text} {trend.unit}
          </strong>
          <span>
            Calculated by Havenchart from {averageBasis(trend.average)}. It isn’t part of the lab’s report, and the
            reference range applies to single results.
          </span>
        </p>
      )}
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Result</th>
              <th>Reference range</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {[...trend.points].reverse().map((point) => (
              <tr key={point.id} className={point.id === record.id ? 'current' : undefined}>
                <td>
                  {point.id === record.id ? (
                    formatDate(point.date)
                  ) : (
                    <a className="row-link" href={`#records/${point.id}`}>
                      {formatDate(point.date)}
                    </a>
                  )}
                </td>
                <td>
                  <b>{point.value_text}</b> {trend.unit}
                </td>
                <td>{point.range_text || 'Not provided'}</td>
                <td>{point.flag ? <Flag flag={point.flag} /> : 'Not flagged'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Explanation({ record }: { record: RecordDetail }) {
  const summary = useAction(() => api.labSummary(record.id));
  return (
    <section className="panel">
      <h2>In plain language</h2>
      <p className="panel-copy">
        AI can explain this panel and compare it with earlier results. It doesn’t diagnose or give treatment advice.
      </p>
      <button className="primary small" onClick={() => summary.start()} disabled={summary.busy}>
        Explain these results
      </button>
      <AiAnswer
        busy={summary.busy}
        error={summary.error}
        answer={summary.data}
        request={`Explain these results: ${record.title}`}
      />
    </section>
  );
}

export function RecordPage({ id, aiEnabled }: { id: string; aiEnabled: boolean }) {
  const { data: record, error, reload } = useLoad(() => api.record(id), id);
  const back = (
    <a className="back-link" href="#records">
      <ArrowLeft /> All records
    </a>
  );
  if (error) {
    return (
      <>
        {back}
        <ErrorState error={error} onRetry={error.status === 404 ? undefined : reload} />
      </>
    );
  }
  if (!record) return <Loading label="Loading this record" />;

  const start = (record.fhir as { start?: string }).start ?? null;
  const time = record.category === 'appointment' ? formatTime(start) : '';
  const facts = [
    { label: 'Date', value: [record.date ? formatDate(record.date) : 'No date', time].filter(Boolean).join(', ') },
    { label: 'Source', value: record.source },
    ...(record.status ? [{ label: 'Status', value: record.status }] : []),
    ...record.details.map((item) => (item.label === 'Ended' ? { ...item, value: formatDate(item.value) } : item)),
  ];
  return (
    <>
      {back}
      <div className="page-heading record-heading">
        <div>
          <p className="eyebrow">{categoryStyle(record.category).label.toUpperCase()}</p>
          <h1>{record.title}</h1>
          {record.value_text && (
            <p className="record-value">
              <strong>{record.value_text}</strong> {record.unit} <Flag flag={record.flag} />
            </p>
          )}
        </div>
      </div>
      <div className="record-sections">
        <section className="panel">
          <dl className="facts">
            {facts.map((fact) => (
              <div key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>
        </section>
        {record.text && (
          <section className="panel">
            <h2>Document</h2>
            <p className="document-text">{record.text}</p>
          </section>
        )}
        {record.type === 'DocumentReference' && !record.text && (
          <section className="panel">
            <p className="panel-copy">The provider listed this document but didn’t include its text.</p>
          </section>
        )}
        {record.results.length > 0 && <Results record={record} />}
        {record.results.length > 0 && aiEnabled && <Explanation record={record} />}
        <History record={record} />
        <details className="panel fhir">
          <summary>FHIR resource ({record.type})</summary>
          <a className="link-button" href={`#how/records/${record.id}`}>
            See how the app reads it <ArrowRight />
          </a>
          <pre>{JSON.stringify(record.fhir, null, 2)}</pre>
        </details>
      </div>
    </>
  );
}
