/**
 * SMART App Launch 2.2, standalone launch, with PKCE.
 *
 * Tokens never leave the server. Every provider is defined in the configuration, so a visitor
 * can't point the server at another address.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { getProvider, publicUrl, type Provider } from './config';
import { decrypt, encrypt } from './crypto';
import { transaction, type Database } from './db';
import { asList, asObject, asText, parsePatient, type Json } from './fhir';
import { saveRecords } from './records';

const RESOURCE_TYPES = [
  'Patient',
  'Encounter',
  'Observation',
  'DiagnosticReport',
  'MedicationRequest',
  'DocumentReference',
  'Condition',
  'AllergyIntolerance',
  'Immunization',
  'Appointment',
];
const SEARCHES: { type: string; filter: Record<string, string> }[] = [
  { type: 'Observation', filter: { category: 'laboratory' } },
  { type: 'Observation', filter: { category: 'vital-signs' } },
  ...RESOURCE_TYPES.filter((type) => type !== 'Patient' && type !== 'Observation').map((type) => ({
    type,
    filter: {},
  })),
];
const PAGE_SIZE = 100;
const MAX_PAGES = 5;
const CONCURRENT_SEARCHES = 5;
const LAUNCH_LIFETIME_MS = 10 * 60_000;
const TOKEN_MARGIN_MS = 30_000;
const REQUEST_TIMEOUT_MS = 15_000;
// Amplify stops a request after 60 seconds. Stop earlier, to tell the visitor what happened.
const TOTAL_TIMEOUT_MS = 40_000;
const FHIR_ID = /^[A-Za-z0-9\-.]{1,64}$/;

/** The provider could not be used. The message is for logs, not for visitors. */
export class SmartError extends Error {}

/** The visitor has to connect again. */
export class AccessExpired extends SmartError {}

export interface Launch {
  provider: string;
  state: string;
  verifier: string;
  token_endpoint: string;
  expires: number;
}

export interface Grant {
  connection_id: string;
  provider: string;
  fhir_patient_id: string;
  access_token_encrypted: string;
  refresh_token_encrypted: string;
  expires_at: Date;
}

const searchPath = (patientId: string, { type, filter }: (typeof SEARCHES)[number]) =>
  `${type}?${new URLSearchParams({ patient: patientId, _count: String(PAGE_SIZE), ...filter })}`;

const redirectUri = () => `${publicUrl()}/api/connections/callback`;
const randomText = (bytes: number) => randomBytes(bytes).toString('base64url');
const isHttps = (url: unknown) => URL.canParse(asText(url)) && new URL(asText(url)).protocol === 'https:';

/** Calls to one provider that share a deadline. */
class ProviderClient {
  private readonly deadline = AbortSignal.timeout(TOTAL_TIMEOUT_MS);

  constructor(readonly provider: Provider) {}

  async send(url: string, options: RequestInit): Promise<Response> {
    try {
      return await fetch(url, {
        ...options,
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.any([this.deadline, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      });
    } catch (error) {
      throw new SmartError(`${new URL(url).pathname} failed: ${(error as Error).name}`);
    }
  }

  async readJson(response: Response, what: string): Promise<Json> {
    if (!response.ok) throw new SmartError(`${what} returned ${response.status}`);
    try {
      // PostgreSQL can't store NUL characters.
      return asObject(
        JSON.parse(await response.text(), (_, value) =>
          typeof value === 'string' ? value.replaceAll('\0', '') : value,
        ),
      );
    } catch (error) {
      throw new SmartError(`${what} could not be read: ${(error as Error).name}`);
    }
  }

  async getJson(url: string, headers: Record<string, string>): Promise<Json> {
    return this.readJson(await this.send(url, { headers }), `GET ${new URL(url).pathname}`);
  }

  /** Read the provider's SMART configuration and check what this app relies on. */
  async discover(): Promise<Json> {
    const url = `${this.provider.baseUrl}/.well-known/smart-configuration`;
    const config = await this.getJson(url, { Accept: 'application/json' });
    for (const name of ['authorization_endpoint', 'token_endpoint']) {
      if (!isHttps(config[name])) throw new SmartError(`${name} is missing or not HTTPS`);
    }
    if (!asList(config.code_challenge_methods_supported).includes('S256')) {
      throw new SmartError('The provider does not support PKCE with S256');
    }
    return config;
  }

  /** Send a form as this app, with its secret when it has one. */
  postForm(url: string, form: Record<string, string>): Promise<Response> {
    const { clientId, clientSecret } = this.provider;
    const headers: Record<string, string> = { Accept: 'application/json' };
    const body = new URLSearchParams(form);
    if (clientSecret) {
      headers.Authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
    } else {
      body.set('client_id', clientId);
    }
    return this.send(url, { method: 'POST', headers, body });
  }

  async requestToken(endpoint: string, form: Record<string, string>): Promise<Json> {
    const response = await this.postForm(endpoint, form);
    if (response.status === 400 || response.status === 401) {
      throw new AccessExpired('The provider refused the code or refresh token');
    }
    const token = await this.readJson(response, 'The token request');
    if (!asText(token.access_token)) throw new SmartError('The token response has no access token');
    return token;
  }

  /** Read one resource type, following pages on the same server only. */
  async search(patientId: string, accessToken: string, item: (typeof SEARCHES)[number]): Promise<Json[]> {
    const { type } = item;
    let url = `${this.provider.baseUrl}/${searchPath(patientId, item)}`;
    const found: Json[] = [];
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const bundle = await this.getJson(url, fhirHeaders(accessToken));
      for (const entry of asList(bundle.entry)) {
        const resource = asObject(asObject(entry).resource);
        if (resource.resourceType === type && belongsTo(resource, patientId)) found.push(resource);
      }
      const next = asList(bundle.link)
        .map(asObject)
        .find((link) => link.relation === 'next');
      url = asText(next?.url);
      if (!url || !isSameServer(url, this.provider)) break;
    }
    return found;
  }

  /** Read the patient and their records. A type the server refuses is left out. */
  async fetchRecords(patientId: string, accessToken: string): Promise<{ patient: Json; resources: Json[] }> {
    const patient = await this.getJson(`${this.provider.baseUrl}/Patient/${patientId}`, fhirHeaders(accessToken));
    if (patient.resourceType !== 'Patient') throw new SmartError('The provider did not return a patient');

    const waiting = [...SEARCHES];
    const batches: Json[][] = [];
    const work = async () => {
      for (let item = waiting.shift(); item; item = waiting.shift()) {
        try {
          batches.push(await this.search(patientId, accessToken, item));
        } catch (error) {
          if (!(error instanceof SmartError)) throw error;
          console.warn(`SMART search skipped: ${error.message}`);
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENT_SEARCHES }, work));
    if (this.deadline.aborted) throw new SmartError('The provider took too long');
    if (batches.length === 0) throw new SmartError('The provider refused every record type');
    return { patient, resources: batches.flat() };
  }
}

const fhirHeaders = (accessToken: string) => ({
  Authorization: `Bearer ${accessToken}`,
  Accept: 'application/fhir+json',
});

export function isSameServer(url: string, provider: Provider): boolean {
  return URL.canParse(url) && new URL(url).origin === new URL(provider.baseUrl).origin;
}

/** Servers should return only this patient's records. Check it anyway. */
function belongsTo(resource: Json, patientId: string): boolean {
  const owners =
    resource.resourceType === 'Appointment'
      ? asList(resource.participant).map((participant) => asObject(participant).actor)
      : [resource.subject ?? resource.patient];
  return owners.some((owner) => `/${asText(asObject(owner).reference)}`.endsWith(`/Patient/${patientId}`));
}

function scopes(config: Json): string {
  // SMART 2 writes read and search as ".rs". SMART 1 writes them as ".read".
  const suffix = asList(config.capabilities).includes('permission-v2') ? 'rs' : 'read';
  return ['launch/patient', 'offline_access', ...RESOURCE_TYPES.map((type) => `patient/${type}.${suffix}`)].join(' ');
}

const authorizeQuery = (provider: Provider, config: Json, state: string, challenge: string) => ({
  response_type: 'code',
  client_id: provider.clientId,
  redirect_uri: redirectUri(),
  scope: scopes(config),
  state,
  aud: provider.baseUrl,
  code_challenge: challenge,
  code_challenge_method: 'S256',
});

const codeForm = (code: string, verifier: string) => ({
  grant_type: 'authorization_code',
  code,
  redirect_uri: redirectUri(),
  code_verifier: verifier,
});

/** What a sign-in sends, for the "How this works" page. Names in capitals stand for secret or random values. */
export function describeSignIn(provider: Provider) {
  return {
    provider: provider.name,
    base_url: provider.baseUrl,
    redirect_uri: redirectUri(),
    authorize: authorizeQuery(provider, { capabilities: ['permission-v2'] }, 'RANDOM_STATE', 'HASH_OF_VERIFIER'),
    token: codeForm('ONE_TIME_CODE', 'SECRET_VERIFIER'),
    searches: SEARCHES.map((item) => searchPath('PATIENT_ID', item)),
    launch_minutes: LAUNCH_LIFETIME_MS / 60_000,
  };
}

/** The address to send the browser to, and what to remember until it comes back. */
export async function startLaunch(provider: Provider): Promise<{ url: string; launch: Launch }> {
  const config = await new ProviderClient(provider).discover();
  const state = randomText(32);
  const verifier = randomText(64);
  const url = new URL(asText(config.authorization_endpoint));
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const query = authorizeQuery(provider, config, state, challenge);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  const launch = {
    provider: provider.key,
    state,
    verifier,
    token_endpoint: asText(config.token_endpoint),
    expires: Date.now() + LAUNCH_LIFETIME_MS,
  };
  return { url: url.href, launch };
}

export function launchMatches(launch: Launch | null, state: string | null): launch is Launch {
  if (!launch || !state) return false;
  const [expected, received] = [Buffer.from(launch.state), Buffer.from(state)];
  return expected.length === received.length && timingSafeEqual(expected, received) && launch.expires > Date.now();
}

function expiry(token: Json): Date {
  const seconds = typeof token.expires_in === 'number' && token.expires_in > 0 ? token.expires_in : 300;
  return new Date(Date.now() + Math.min(seconds, 86_400) * 1000);
}

/** Exchange the code, import the records and make that patient the active one. */
export async function finishLaunch(visitorId: string, launch: Launch, code: string): Promise<void> {
  const provider = getProvider(launch.provider);
  if (!provider) throw new SmartError('The provider is no longer available');
  const client = new ProviderClient(provider);
  const token = await client.requestToken(launch.token_endpoint, codeForm(code, launch.verifier));
  const patientId = asText(token.patient);
  if (!FHIR_ID.test(patientId)) throw new SmartError('The token response has no usable patient id');
  const accessToken = asText(token.access_token);
  const { patient, resources } = await client.fetchRecords(patientId, accessToken);
  const person = parsePatient(patient);

  await transaction(async (db) => {
    // One sandbox patient at a time: two people's records must never mix.
    await db.query('delete from app.patient where owner_id = $1', [visitorId]);
    const created = await db.query(
      `insert into app.patient (owner_id, given_name, family_name, birth_date, gender)
       values ($1, $2, $3, $4, $5) returning id`,
      [visitorId, person.given_name, person.family_name, person.birth_date, person.gender],
    );
    const connection = await db.query(
      `insert into app.connection (patient_id, name, specialty) values ($1, $2, 'Sandbox EHR') returning id`,
      [created.rows[0].id, provider.name],
    );
    await db.query(
      `insert into app.smart_grant (
         connection_id, provider, fhir_patient_id, access_token_encrypted, refresh_token_encrypted, expires_at
       ) values ($1, $2, $3, $4, $5, $6)`,
      [
        connection.rows[0].id,
        provider.key,
        patientId,
        encrypt(accessToken),
        encrypt(asText(token.refresh_token)),
        expiry(token),
      ],
    );
    await saveRecords(db, connection.rows[0].id, resources);
    await db.query('update app.visitor set active_patient_id = $2 where id = $1', [visitorId, created.rows[0].id]);
  });
}

/** Fetch the records again, refreshing the access token when it has expired. */
export async function sync(db: Database, grant: Grant): Promise<void> {
  const provider = getProvider(grant.provider);
  if (!provider) throw new SmartError('The provider is no longer available');
  const client = new ProviderClient(provider);
  let accessToken = decrypt(grant.access_token_encrypted);
  if (grant.expires_at.getTime() <= Date.now() + TOKEN_MARGIN_MS) {
    const refreshToken = decrypt(grant.refresh_token_encrypted);
    if (!refreshToken) throw new AccessExpired('No refresh token');
    const endpoint = asText((await client.discover()).token_endpoint);
    const token = await client.requestToken(endpoint, { grant_type: 'refresh_token', refresh_token: refreshToken });
    accessToken = asText(token.access_token);
    // A server may keep the old refresh token by not sending a new one.
    const nextRefreshToken = asText(token.refresh_token) || refreshToken;
    await db.query(
      `update app.smart_grant
       set access_token_encrypted = $2, refresh_token_encrypted = $3, expires_at = $4
       where connection_id = $1`,
      [grant.connection_id, encrypt(accessToken), encrypt(nextRefreshToken), expiry(token)],
    );
  }
  const { resources } = await client.fetchRecords(grant.fhir_patient_id, accessToken);
  await transaction(async (tx) => {
    // Another request may have disconnected while the records were on their way.
    const { rowCount } = await tx.query('update app.connection set last_synced_at = now() where id = $1', [
      grant.connection_id,
    ]);
    if (rowCount) await saveRecords(tx, grant.connection_id, resources);
  });
}

/** Ask the provider to end the grant. Our copy is deleted whether or not this works. */
export async function revoke(grant: Grant): Promise<void> {
  const provider = getProvider(grant.provider);
  if (!provider) return;
  try {
    const client = new ProviderClient(provider);
    const endpoint = asText((await client.discover()).revocation_endpoint);
    if (!isHttps(endpoint)) return;
    await client.postForm(endpoint, { token: decrypt(grant.refresh_token_encrypted || grant.access_token_encrypted) });
  } catch (error) {
    console.warn(`SMART revocation failed: ${(error as Error).message}`);
  }
}
