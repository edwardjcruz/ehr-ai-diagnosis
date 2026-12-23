import { ArrowRight, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useAction, useLoad } from '../hooks';

export function ConnectDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState('');
  const providers = useLoad(api.providers, 'providers');
  const connect = useAction(async (provider: string) => {
    const { url } = await api.authorize(provider);
    window.location.assign(url);
  });

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const matches = (providers.data ?? []).filter((provider) =>
    provider.name.toLowerCase().includes(search.trim().toLowerCase()),
  );

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="connect-title">
      <form method="dialog">
        <button className="dialog-close" aria-label="Close">
          <X />
        </button>
        <p className="eyebrow">SANDBOX CONNECTION</p>
        <h2 id="connect-title">Connect a sandbox EHR</h2>
        <p className="dialog-copy">
          You’ll go to the sandbox, sign in as a test user, choose a synthetic patient and approve read-only access.
          Never enter real health information.
        </p>
        <label htmlFor="provider-search">Provider</label>
        <div className="search">
          <Search />
          <input
            id="provider-search"
            placeholder="Search providers"
            autoComplete="off"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
          />
        </div>
        <div className="provider-options">
          {matches.map((provider) => (
            <button
              key={provider.key}
              type="button"
              className="provider-choice"
              disabled={!provider.available || connect.busy}
              onClick={() => connect.start(provider.key)}
            >
              <span className={`provider-logo ${provider.available ? 'green' : 'navy'}`} aria-hidden="true">
                {provider.name.slice(0, 2).toUpperCase()}
              </span>
              <span>
                <b>{provider.name}</b>
                <small>{provider.available ? provider.description : 'Not available in this demo'}</small>
              </span>
              {provider.available && <ArrowRight />}
            </button>
          ))}
          {providers.data && matches.length === 0 && <p className="dialog-copy">No provider matches that name.</p>}
        </div>
        {(connect.error ?? providers.error) && (
          <p className="notice" role="alert">
            {(connect.error ?? providers.error)?.message}
          </p>
        )}
        <p className="consent">You’ll review what is shared before connecting.</p>
      </form>
    </dialog>
  );
}
