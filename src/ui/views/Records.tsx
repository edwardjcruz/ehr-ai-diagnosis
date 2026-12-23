import { ArrowRight, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, type RecordItem } from '../api';
import { CategoryIcon } from '../components/CategoryIcon';
import { Flag } from '../components/Flag';
import { Empty, ErrorState, Loading } from '../components/States';
import { formatDate } from '../format';
import { useLoad } from '../hooks';

const TABS = [
  { category: '', label: 'All records' },
  { category: 'lab', label: 'Labs' },
  { category: 'visit', label: 'Visits' },
  { category: 'medication', label: 'Medications' },
  { category: 'document', label: 'Documents' },
];

export function RecordRow({ record }: { record: RecordItem }) {
  return (
    <div className="record-row">
      <CategoryIcon category={record.category} />
      <div>
        <b>{record.title}</b>
        <p>
          {record.source} · {record.date ? formatDate(record.date) : 'No date'}
          {record.category === 'medication' && record.status && (
            <>
              {' · '}
              <span className="capitalized">{record.status}</span>
            </>
          )}
        </p>
      </div>
      <Flag flag={record.flag} />
      <a className="row-action" href={`#records/${record.id}`} aria-label={`View ${record.title}`}>
        <ChevronRight />
      </a>
    </div>
  );
}

function RecordList({ category }: { category: string }) {
  const [page, setPage] = useState(1);
  const [earlier, setEarlier] = useState<RecordItem[]>([]);
  const { data, error, reload } = useLoad(() => api.records(category, page), `${category}:${page}`);
  const [latest, setLatest] = useState<RecordItem[]>([]);

  useEffect(() => {
    if (data) setLatest(data.results);
  }, [data]);

  function showMore() {
    setEarlier([...earlier, ...latest]);
    setLatest([]);
    setPage(page + 1);
  }

  const records = [...earlier, ...(data ? data.results : latest)];
  if (error && records.length === 0) return <ErrorState error={error} onRetry={reload} />;
  if (!data && records.length === 0) return <Loading />;
  if (records.length === 0) {
    return (
      <Empty title="Nothing here">
        <p>This patient’s record has no items of this type.</p>
      </Empty>
    );
  }
  return (
    <>
      <section className="panel record-list" aria-busy={!data}>
        {records.map((record) => (
          <RecordRow key={record.id} record={record} />
        ))}
      </section>
      {error && <ErrorState error={error} onRetry={reload} />}
      {data?.has_more && (
        <button className="show-more" onClick={showMore}>
          Show more ({data.count - records.length} left)
        </button>
      )}
    </>
  );
}

export function Records({ onConnect }: { onConnect: () => void }) {
  const [category, setCategory] = useState('');
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">YOUR RECORDS</p>
          <h1>Health records</h1>
          <p className="subhead">A unified, read-only view of the connected records.</p>
        </div>
        <button className="primary" onClick={onConnect}>
          Connect a provider <ArrowRight />
        </button>
      </div>
      <div className="record-tabs" role="group" aria-label="Filter records">
        {TABS.map((tab) => (
          <button
            key={tab.category}
            className={tab.category === category ? 'selected' : undefined}
            aria-pressed={tab.category === category}
            onClick={() => setCategory(tab.category)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <RecordList key={category} category={category} />
    </>
  );
}
