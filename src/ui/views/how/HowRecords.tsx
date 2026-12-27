import { useState } from 'react';
import { api, type RecordDetail } from '../../api';
import { FhirJson } from '../../components/FhirJson';
import { Empty, ErrorState, Loading } from '../../components/States';
import { isOutsideRange } from '../../format';
import { useLoad } from '../../hooks';

const EXAMPLES = [
  { category: 'lab', label: 'Lab result' },
  { category: 'medication', label: 'Medication' },
  { category: 'visit', label: 'Visit' },
  { category: 'document', label: 'Document' },
];

/** The newest record of a category. For a lab panel, one of its results, because they hold the values. */
async function loadExample(category: string): Promise<RecordDetail | 'none'> {
  const { results } = await api.records(category, 1);
  if (!results[0]) return 'none';
  const record = await api.record(results[0].id);
  const result = record.results.find(isOutsideRange) ?? record.results[0];
  return result ? api.record(result.id) : record;
}

export function HowRecords({ recordId }: { recordId: string | null }) {
  const [category, setCategory] = useState('lab');
  const { data, error, reload } = useLoad<RecordDetail | 'none'>(
    () => (recordId ? api.record(recordId) : loadExample(category)),
    recordId ?? category,
  );
  return (
    <div className="record-sections">
      <section className="panel">
        <h2>From a FHIR resource to the screen</h2>
        <p className="panel-copy">
          A provider sends each record as a FHIR R4 resource. The app stores it as it arrived, and reads the fields
          below for its lists, trends and flags.{' '}
          {recordId ? 'This is the record you opened.' : 'Pick a kind of record.'}
        </p>
        {recordId ? (
          <a className="link-button how-switch" href="#how/records">
            Show other examples
          </a>
        ) : (
          <div className="examples">
            {EXAMPLES.map((example) => (
              <button
                key={example.category}
                aria-pressed={example.category === category}
                onClick={() => setCategory(example.category)}
              >
                {example.label}
              </button>
            ))}
          </div>
        )}
      </section>
      {error && <ErrorState error={error} onRetry={error.status === 404 ? undefined : reload} />}
      {!error && !data && <Loading label="Loading an example" />}
      {data === 'none' && <Empty title="This patient has no records of that kind" />}
      {data && data !== 'none' && <Mapping record={data} />}
    </div>
  );
}

function Mapping({ record }: { record: RecordDetail }) {
  return (
    <div className="how-columns">
      <section className="panel">
        <h2>
          <a className="row-link" href={`#records/${record.id}`}>
            {record.title}
          </a>
        </h2>
        <p className="panel-copy">What the app shows, and where it found it.</p>
        <dl className="field-sources">
          {record.fields.map((field) => (
            <div key={field.label}>
              <dt>{field.label}</dt>
              <dd>
                <b>{field.shown}</b>
                {field.path && <code>{field.path}</code>}
                {field.raw && field.raw !== field.shown && <small>In the resource: {field.raw}</small>}
                {field.note && <small>{field.note}</small>}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="panel">
        <h2>{record.type}</h2>
        <p className="panel-copy">The resource from {record.source}. The values the app read are highlighted.</p>
        <FhirJson resource={record.fhir} paths={record.fields.map((field) => field.path)} />
      </section>
    </div>
  );
}
