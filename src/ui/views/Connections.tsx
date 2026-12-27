import { ArrowRight, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { api, type Connection } from '../api';
import { Notice } from '../components/Notice';
import { ErrorState, Loading } from '../components/States';
import { initials } from '../format';
import { useAction, useLoad } from '../hooks';

interface Props {
  onConnect: () => void;
  onDisconnected: () => Promise<void>;
}

function when(timestamp: string) {
  return new Date(timestamp).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function SandboxActions({
  connection,
  onSynced,
  onDisconnected,
}: {
  connection: Connection;
  onSynced: () => void;
  onDisconnected: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const sync = useAction(async () => {
    await api.sync(connection.id);
    onSynced();
  });
  const disconnect = useAction(async () => {
    await api.disconnect(connection.id);
    await onDisconnected();
  });
  const error = sync.error ?? disconnect.error;
  return (
    <div className="connection-actions">
      {confirming ? (
        <>
          <span>Delete the tokens and imported records?</span>
          <button onClick={() => disconnect.start()} disabled={disconnect.busy}>
            {disconnect.busy ? 'Disconnecting…' : 'Yes, disconnect'}
          </button>
          <button onClick={() => setConfirming(false)}>Keep it</button>
        </>
      ) : (
        <>
          <button onClick={() => sync.start()} disabled={sync.busy}>
            {sync.busy ? 'Syncing…' : 'Sync now'}
          </button>
          <button onClick={() => setConfirming(true)}>Disconnect</button>
        </>
      )}
      {error && <Notice>{error.message}</Notice>}
    </div>
  );
}

export function Connections({ onConnect, onDisconnected }: Props) {
  const { data, error, reload } = useLoad(api.connections, 'connections');
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">DATA CONNECTIONS</p>
          <h1>Your providers</h1>
          <p className="subhead">See where these records come from, and connect a sandbox.</p>
        </div>
        <button className="primary" onClick={onConnect}>
          Connect a provider <ArrowRight />
        </button>
      </div>
      <section className="panel permission-panel">
        <ShieldCheck />
        <div>
          <h2>Read-only access</h2>
          <p>
            Havenchart asks sandboxes for read access only. Disconnecting deletes the access tokens and the records you
            imported. Use synthetic patients only.
          </p>
          <a className="link-button" href="#how/sign-in">
            See the sign-in steps <ArrowRight />
          </a>
        </div>
      </section>
      {error && <ErrorState error={error} onRetry={reload} />}
      {!error && !data && <Loading label="Loading your providers" />}
      {data && (
        <section className="panel connection-list">
          {data.map((connection, index) => (
            <div className="connection" key={connection.id}>
              <span className={`provider-logo ${index % 2 ? 'navy' : 'green'}`} aria-hidden="true">
                {initials(connection.name)}
              </span>
              <div>
                <b>{connection.name}</b>
                <p>
                  {connection.specialty}
                  {!connection.is_demo && ` · Synced ${when(connection.last_synced_at)}`}
                </p>
              </div>
              {connection.is_demo ? (
                <span className="tag tag-normal">Sample data</span>
              ) : (
                <>
                  <span className="tag tag-normal">Connected</span>
                  <SandboxActions connection={connection} onSynced={reload} onDisconnected={onDisconnected} />
                </>
              )}
            </div>
          ))}
        </section>
      )}
    </>
  );
}
