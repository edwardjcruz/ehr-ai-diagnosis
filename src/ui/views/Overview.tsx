import type { ReactNode } from 'react';
import { api, type LabReview, type Vital } from '../api';
import { ErrorState, Loading } from '../components/States';
import {
  categoryStyle,
  formatDate,
  formatRecentDate,
  formatTime,
  greeting,
  initials,
  isOutsideRange,
  today,
} from '../format';
import { useLoad } from '../hooks';

function VitalCard({ vital, label, icon, tone }: { vital: Vital | null; label: string; icon: ReactNode; tone: string }) {
  const highest = Math.max(...(vital?.history ?? [0]));
  const lowest = Math.min(...(vital?.history ?? [0]));
  const height = (value: number) => 40 + (highest === lowest ? 30 : ((value - lowest) / (highest - lowest)) * 60);
  const [first, second] = vital?.value_text.split('/') ?? [];
  return (
    <article className="stat-card">
      <div className="stat-label">
        <span className={`icon ${tone}`} aria-hidden="true">
          {icon}
        </span>
        {label}
      </div>
      {vital ? (
        <>
          <strong>
            {first}
            <span>{second ? `/${second}` : ` ${vital.unit}`}</span>
          </strong>
          <p>{changeText(vital)}</p>
          <div className={tone === 'peach' ? 'spark orange' : 'spark'} aria-hidden="true">
            {vital.history.map((value, index) => (
              <i key={index} style={{ height: `${height(value)}%` }} />
            ))}
          </div>
          <a className="link-button" href={`#records/${vital.id}`}>
            View trend →
          </a>
        </>
      ) : (
        <p className="stat-empty">No readings in this record.</p>
      )}
    </article>
  );
}

function changeText(vital: Vital): string {
  if (vital.change === null) return `Recorded ${formatDate(vital.date)}`;
  if (vital.change === 0) return 'Same as the previous reading';
  const size = Math.abs(vital.change);
  const part = vital.value_text.includes('/') ? 'Systolic is' : 'It is';
  return `${part} ${size} ${vital.change < 0 ? 'lower' : 'higher'} than the previous reading`;
}

export function reviewHeadline(review: LabReview): string {
  const count = review.outside_range.length;
  if (count === 1) return 'One recent lab result is outside its reference range.';
  if (count > 1) return `${count} recent lab results are outside their reference range.`;
  if (review.checked > 0) return 'No recent lab result is flagged as outside its range.';
  if (review.without_range > 0) return 'These lab results came without reference ranges.';
  return 'There are no lab results in this record.';
}

export function Overview({ onConnect }: { onConnect: () => void }) {
  const { data, error, reload } = useLoad(api.overview, 'overview');
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Loading />;

  const { next_appointment: appointment, lab_review: review } = data;
  const time = formatTime(appointment?.start ?? null);
  return (
    <>
      <div className="hero-row">
        <div>
          <p className="eyebrow">{today().toUpperCase()}</p>
          <h1>
            {greeting()}, {data.patient.given_name.split(' ')[0]}.
          </h1>
          <p className="subhead">Here’s a clear view of your records today.</p>
        </div>
        <button className="primary" onClick={onConnect}>
          Connect a provider <span aria-hidden="true">→</span>
        </button>
      </div>

      <div className="attention-card">
        <div className="attention-icon" aria-hidden="true">
          ✦
        </div>
        <div>
          <p className="eyebrow">LAB REVIEW</p>
          <h2>{reviewHeadline(review)}</h2>
          {review.outside_range.length > 0 && <p>Your care team can tell you what they mean for you.</p>}
        </div>
        <a className="text-button" href="#insights">
          View insights →
        </a>
      </div>

      <div className="stat-grid">
        <VitalCard vital={data.blood_pressure} label="Blood pressure" icon="♡" tone="lavender" />
        <VitalCard vital={data.heart_rate} label="Heart rate" icon="◌" tone="peach" />
        <article className="stat-card">
          <div className="stat-label">
            <span className="icon yellow" aria-hidden="true">
              ☼
            </span>
            Next appointment
          </div>
          {appointment ? (
            <>
              <strong className="appointment">{formatDate(appointment.date, { year: false })}</strong>
              <p>
                {appointment.title}
                {time && ` · ${time}`}
              </p>
              <a className="link-button" href={`#records/${appointment.id}`}>
                View details →
              </a>
            </>
          ) : (
            <p className="stat-empty">No upcoming appointment in this record.</p>
          )}
        </article>
      </div>

      <div className="content-grid">
        <section className="panel timeline-panel">
          <div className="panel-title">
            <div>
              <p className="eyebrow">HEALTH TIMELINE</p>
              <h2>Recent activity</h2>
            </div>
            <a className="link-button" href="#records">
              View all →
            </a>
          </div>
          <div className="timeline">
            {data.recent.length === 0 && <p className="stat-empty">Nothing here yet.</p>}
            {data.recent.map((record) => {
              const style = categoryStyle(record.category);
              return (
                <article key={record.id}>
                  <span className={`timeline-dot ${style.color}`} aria-hidden="true">
                    {style.icon}
                  </span>
                  <div>
                    <a className="row-link" href={`#records/${record.id}`}>
                      <b>{record.title}</b>
                    </a>
                    <p>
                      {style.label} · {record.source}
                      {isOutsideRange(record) && (
                        <>
                          {' '}
                          · <span className="tag">To review</span>
                        </>
                      )}
                    </p>
                  </div>
                  <time dateTime={record.date}>{formatRecentDate(record.date)}</time>
                </article>
              );
            })}
          </div>
        </section>
        <section className="panel providers-panel">
          <div className="panel-title">
            <div>
              <p className="eyebrow">YOUR CARE TEAM</p>
              <h2>Connected providers</h2>
            </div>
            <a className="link-button" href="#connections">
              Manage →
            </a>
          </div>
          {data.connections.map((connection, index) => (
            <div className="provider" key={connection.id}>
              <span className={`provider-logo ${index % 2 ? 'navy' : 'green'}`} aria-hidden="true">
                {initials(connection.name)}
              </span>
              <div>
                <b>{connection.name}</b>
                <p>
                  {connection.specialty} · {connection.is_demo ? 'Sample data' : 'Sandbox'}
                </p>
              </div>
              <span className="check" aria-hidden="true">
                ✓
              </span>
            </div>
          ))}
          <button className="add-provider" onClick={onConnect}>
            <span aria-hidden="true">+</span> Add another provider
          </button>
        </section>
      </div>
    </>
  );
}
