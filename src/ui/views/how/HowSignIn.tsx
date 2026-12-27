import type { ReactNode } from 'react';
import { api, type SignIn } from '../../api';
import { ErrorState, Loading } from '../../components/States';
import { useLoad } from '../../hooks';

const lines = (values: Record<string, string>) =>
  Object.entries(values)
    .map(([name, value]) => `${name}=${value}`)
    .join('\n');

function Step({ where, title, code, children }: { where: string; title: string; code?: string; children: ReactNode }) {
  return (
    <li>
      <span className="tag tag-normal">{where}</span>
      <h3>{title}</h3>
      <p>{children}</p>
      {code && (
        <pre className="code" tabIndex={0} aria-label={`Request: ${title}`}>
          {code}
        </pre>
      )}
    </li>
  );
}

function Steps({ signIn }: { signIn: SignIn }) {
  return (
    <ol className="steps">
      <Step
        where="Server"
        title="Find the sandbox’s sign-in addresses"
        code={`GET ${signIn.base_url}/.well-known/smart-configuration`}
      >
        The app stops here if the addresses aren’t HTTPS, or if the sandbox doesn’t support PKCE with SHA-256.
      </Step>
      <Step
        where="Browser"
        title="Go to the sandbox with a request for read access"
        code={`GET [authorization_endpoint]\n${lines(signIn.authorize)}`}
      >
        The server makes a random state and a secret verifier, and keeps both. The sandbox gets only a hash of the
        verifier. Older servers get the SMART 1 names of the scopes, which end in “.read”.
      </Step>
      <Step where="Sandbox" title="Sign in, choose a patient and approve">
        This happens on the sandbox’s own pages, so Havenchart never sees the password.
      </Step>
      <Step
        where="Browser"
        title="Come back with a one-time code"
        code={`GET ${signIn.redirect_uri}\ncode=ONE_TIME_CODE\nstate=RANDOM_STATE`}
      >
        The server checks that the state is the one it made for this visitor. A sign-in works once, for{' '}
        {signIn.launch_minutes} minutes.
      </Step>
      <Step where="Server" title="Trade the code for tokens" code={`POST [token_endpoint]\n${lines(signIn.token)}`}>
        The verifier proves that the app that asked for the code is the one using it. The tokens go to the server, never
        to the browser.
      </Step>
      <Step
        where="Server"
        title="Read the records"
        code={['Patient/PATIENT_ID', ...signIn.searches].map((path) => `GET ${path}`).join('\n')}
      >
        The app drops any resource that belongs to another patient. A record type that the sandbox refuses is left out.
      </Step>
      <Step where="Server" title="Store the records and encrypt the tokens">
        Tokens are encrypted with AES-256-GCM before they reach the database. A refresh token, when the sandbox gives
        one, lets you sync again later. Disconnecting deletes the tokens and the records, and asks the sandbox to end
        the access if it supports that.
      </Step>
    </ol>
  );
}

export function HowSignIn({ onConnect }: { onConnect: () => void }) {
  const { data, error, reload } = useLoad(api.signIn, 'sign-in');
  return (
    <div className="record-sections">
      <section className="panel">
        <h2>Connecting with SMART on FHIR</h2>
        <p className="panel-copy">
          These are the requests behind “Connect a provider”
          {data && `, with the settings for ${data.provider}`}. Words in capitals stand for values that are secret or
          differ each time.
        </p>
        <button className="primary small" onClick={onConnect}>
          Try it with a sandbox
        </button>
      </section>
      {error && <ErrorState error={error} onRetry={reload} />}
      {!error && !data && <Loading label="Loading the steps" />}
      {data && (
        <section className="panel">
          <Steps signIn={data} />
        </section>
      )}
    </div>
  );
}
