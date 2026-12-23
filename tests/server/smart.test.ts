import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { getProvider } from '@/server/config';
import { decrypt, encrypt } from '@/server/crypto';
import { db } from '@/server/db';
import type { Json } from '@/server/fhir';
import { isSameServer } from '@/server/smart';
import { Browser, count, openMaya } from './browser';

const BASE = getProvider('smart-health-it')!.baseUrl;
const AUTH = 'https://launch.smarthealthit.org/v/r4/auth';

const condition = (id: string, patient = 'p1') => ({
  resourceType: 'Condition',
  id,
  code: { text: `Condition ${id}` },
  subject: { reference: `Patient/${patient}` },
});

/** A stand-in for the provider. Tests change its answers and read its requests. */
class Sandbox {
  requests: { url: URL; form: URLSearchParams }[] = [];
  config: Json = {
    authorization_endpoint: `${AUTH}/authorize`,
    token_endpoint: `${AUTH}/token`,
    code_challenge_methods_supported: ['S256'],
    capabilities: ['permission-v2'],
  };
  token: Json = { access_token: 'access-secret', refresh_token: 'refresh-secret', expires_in: 3600, patient: 'p1' };
  tokenStatus = 200;
  pages: Record<string, Json[][]> = { Condition: [[condition('c1')]] };

  fetch = async (input: string, options: RequestInit = {}): Promise<Response> => {
    const url = new URL(input);
    this.requests.push({ url, form: new URLSearchParams(String(options.body ?? '')) });
    const path = url.pathname;
    if (path.endsWith('smart-configuration')) return Response.json(this.config);
    if (path.endsWith('/auth/token')) return Response.json(this.token, { status: this.tokenStatus });
    if (path.endsWith('/auth/revoke')) return new Response();
    const authorization = new Headers(options.headers).get('authorization');
    if (authorization !== `Bearer ${this.token.access_token}`) return new Response(null, { status: 401 });
    if (path.endsWith('/Patient/p1')) {
      return Response.json({ resourceType: 'Patient', id: 'p1', name: [{ given: ['Sam'], family: 'Sandbox' }] });
    }
    const kind = path.split('/').at(-1)!;
    if (kind === 'Appointment') return new Response(null, { status: 403 });
    const pages = this.pages[kind] ?? [[]];
    const page = Number(url.searchParams.get('page') ?? 0);
    const link = page + 1 < pages.length ? [{ relation: 'next', url: `${BASE}/${kind}?page=${page + 1}` }] : [];
    return Response.json({ resourceType: 'Bundle', entry: pages[page]!.map((resource) => ({ resource })), link });
  };

  sent = (ending: string) => this.requests.filter(({ url }) => url.pathname.endsWith(ending)).map(({ form }) => form);
}

let sandbox: Sandbox;
beforeEach(() => {
  sandbox = new Sandbox();
  vi.stubGlobal('fetch', sandbox.fetch);
});

const authorize = (browser: Browser, provider: unknown = 'smart-health-it') =>
  browser.post('/api/connections/authorize', { provider });

async function start(browser: Browser): Promise<URLSearchParams> {
  const response = await authorize(browser);
  expect(response.status).toBe(200);
  return new URL((await response.json()).url).searchParams;
}

async function comeBack(browser: Browser, query: Record<string, string | null>) {
  const search = new URLSearchParams(Object.entries(query).map(([key, value]) => [key, value ?? '']));
  const response = await browser.get(`/api/connections/callback?${search}`);
  expect(response.status).toBe(302);
  return new URL(response.headers.get('location')!).searchParams.get('connection');
}

async function connect(browser: Browser) {
  const state = (await start(browser)).get('state');
  expect(await comeBack(browser, { code: 'the-code', state })).toBe('connected');
}

const connectionId = async (browser: Browser): Promise<string> => (await browser.json('/api/connections'))[0].id;
const storedGrant = async () => (await db.query('select * from app.smart_grant')).rows[0];

test('the launch asks for read access with PKCE', async () => {
  const browser = new Browser();
  const query = await start(browser);

  expect(query.get('response_type')).toBe('code');
  expect(query.get('aud')).toBe(BASE);
  expect(query.get('code_challenge_method')).toBe('S256');
  expect(query.get('redirect_uri')).toBe('http://localhost:3000/api/connections/callback');
  const scopes = query.get('scope')!.split(' ');
  expect(scopes).toContain('launch/patient');
  expect(scopes.filter((scope) => scope.startsWith('patient/')).every((scope) => scope.endsWith('.rs'))).toBe(true);

  await comeBack(browser, { code: 'the-code', state: query.get('state') });
  const verifier = sandbox.sent('/auth/token')[0]!.get('code_verifier')!;
  expect(createHash('sha256').update(verifier).digest('base64url')).toBe(query.get('code_challenge'));
});

test('connecting imports the patient', async () => {
  const browser = await openMaya();
  await connect(browser);

  expect((await browser.json('/api/session')).patient.full_name).toBe('Sam Sandbox');
  const { results } = await browser.json('/api/records');
  expect(results.map((record: { title: string }) => record.title)).toEqual(['Condition c1']);
  expect((await browser.json('/api/connections'))[0].is_demo).toBe(false);
});

test('tokens are encrypted and never sent to the browser', async () => {
  const browser = await openMaya();
  await connect(browser);

  const grant = await storedGrant();
  expect(JSON.stringify(grant)).not.toContain('secret');
  expect(decrypt(grant.access_token_encrypted)).toBe('access-secret');
  for (const path of ['/api/session', '/api/overview', '/api/connections', '/api/providers']) {
    expect(await (await browser.get(path)).text()).not.toContain('secret');
  }
});

describe('the callback', () => {
  test.each(['wrong', ''])('refuses the state "%s"', async (state) => {
    const browser = new Browser();
    await start(browser);

    expect(await comeBack(browser, { code: 'the-code', state })).toBe('expired');
    expect(sandbox.sent('/auth/token')).toEqual([]);
  });

  test('works once, and only in the same browser', async () => {
    const browser = new Browser();
    const state = (await start(browser)).get('state');

    expect(await comeBack(new Browser(), { code: 'the-code', state })).toBe('expired');
    expect(await comeBack(browser, { code: 'the-code', state })).toBe('connected');
    expect(await comeBack(browser, { code: 'the-code', state })).toBe('expired');
  });

  test('refuses an old launch', async () => {
    const browser = new Browser();
    const state = (await start(browser)).get('state');
    await db.query(`update app.visitor set launch = jsonb_set(launch, '{expires}', '1')`);

    expect(await comeBack(browser, { code: 'the-code', state })).toBe('expired');
  });

  test('tells declining from a provider error, and keeps the current patient', async () => {
    const browser = await openMaya();

    const first = (await start(browser)).get('state');
    expect(await comeBack(browser, { error: 'invalid_request', state: first })).toBe('failed');
    const second = (await start(browser)).get('state');
    expect(await comeBack(browser, { error: 'access_denied', state: second })).toBe('declined');
    expect((await browser.json('/api/session')).patient.demo_key).toBe('maya-patel');
  });

  test.each<Partial<Sandbox>>([
    { tokenStatus: 400 },
    { token: { access_token: 'access-secret' } },
    { token: { access_token: 'access-secret', patient: '../Practitioner/1' } },
    { token: { patient: 'p1' } },
  ])('imports nothing after a bad token response: %j', async (change) => {
    const browser = await openMaya();
    const state = (await start(browser)).get('state');
    Object.assign(sandbox, change);

    expect(await comeBack(browser, { code: 'the-code', state })).toBe('failed');
    expect(await count('smart_grant')).toBe(0);
  });
});

test('providers without PKCE or HTTPS are refused', async () => {
  const good = sandbox.config;
  for (const change of [
    { code_challenge_methods_supported: ['plain'] },
    { token_endpoint: 'http://launch.smarthealthit.org/token' },
  ]) {
    sandbox.config = { ...good, ...change };
    expect((await authorize(new Browser())).status).toBe(502);
  }
});

test.each(['epic', 'https://evil.example', null, 5])('%j is not a provider that can be used', async (provider) => {
  expect((await authorize(new Browser(), provider)).status).toBe(400);
  expect(sandbox.requests).toEqual([]);
});

test('reads every page and skips other patients', async () => {
  sandbox.pages.Condition = [[condition('c1'), condition('x', 'p2'), condition('y', 'other-p1')], [condition('c2')]];
  const browser = new Browser();
  await connect(browser);

  const { rows } = await db.query('select fhir_id from app.record r join app.smart_grant using (connection_id)');
  expect(rows.map((row) => row.fhir_id).sort()).toEqual(['c1', 'c2']);
});

test('stores text with characters that PostgreSQL refuses', async () => {
  sandbox.pages.Condition = [[{ ...condition('c1'), code: { text: 'Asth\0ma' } }]];
  const browser = new Browser();
  await connect(browser);

  expect((await browser.json('/api/records')).results[0].title).toBe('Asthma');
});

test('does not follow a next link to another server', () => {
  const provider = getProvider('smart-health-it')!;

  expect(isSameServer(`${BASE}?page=2`, provider)).toBe(true);
  expect(isSameServer('https://evil.example/v/r4/fhir', provider)).toBe(false);
  expect(isSameServer('http://launch.smarthealthit.org/v/r4/fhir', provider)).toBe(false);
});

describe('sync', () => {
  const sync = async (browser: Browser) => browser.post(`/api/connections/${await connectionId(browser)}/sync`);

  test('refreshes an expired token and keeps record ids', async () => {
    const browser = await openMaya();
    await connect(browser);
    const [before] = (await browser.json('/api/records')).results;
    await db.query('update app.smart_grant set expires_at = now()');
    sandbox.token = { access_token: 'newer-secret', expires_in: 3600 };
    sandbox.pages.Condition = [[condition('c1'), condition('c2')]];

    expect((await sync(browser)).status).toBe(200);
    const sent = sandbox.sent('/auth/token').at(-1)!;
    expect(sent.get('grant_type')).toBe('refresh_token');
    expect(sent.get('refresh_token')).toBe('refresh-secret');
    const { count: total, results } = await browser.json('/api/records');
    expect(total).toBe(2);
    expect(results.map((record: { id: string }) => record.id)).toContain(before.id);
    // The server sent no new refresh token, so the old one is kept.
    expect(decrypt((await storedGrant()).refresh_token_encrypted)).toBe('refresh-secret');
  });

  test('asks to reconnect when access has ended', async () => {
    const browser = await openMaya();
    await connect(browser);
    await db.query('update app.smart_grant set expires_at = now()');
    sandbox.tokenStatus = 400;

    expect((await sync(browser)).status).toBe(409);
  });
});

test('disconnecting deletes tokens and records', async () => {
  const browser = await openMaya();
  await connect(browser);
  sandbox.config.revocation_endpoint = `${AUTH}/revoke`;

  expect((await browser.delete(`/api/connections/${await connectionId(browser)}`)).status).toBe(204);
  expect(sandbox.sent('/auth/revoke')[0]!.get('token')).toBe('refresh-secret');
  expect(await count('smart_grant')).toBe(0);
  expect(await count('patient', 'owner_id is not null')).toBe(0);
  expect((await browser.json('/api/session')).patient.demo_key).toBe('maya-patel');
});

test("demo connections and strangers' connections can't be changed", async () => {
  const browser = await openMaya();
  expect((await browser.delete(`/api/connections/${await connectionId(browser)}`)).status).toBe(404);

  await connect(browser);
  const privateId = await connectionId(browser);
  const stranger = await openMaya();
  expect((await stranger.delete(`/api/connections/${privateId}`)).status).toBe(404);
  expect((await stranger.post(`/api/connections/${privateId}/sync`)).status).toBe(404);
});

test('connecting again replaces the first patient', async () => {
  const browser = await openMaya();
  await connect(browser);
  await connect(browser);

  expect(await count('patient', 'owner_id is not null')).toBe(1);
});

test("a form on another site can't start a connection", async () => {
  const response = await new Browser().send('POST', '/api/connections/authorize', {
    body: JSON.stringify({ provider: 'smart-health-it' }),
    headers: { 'content-type': 'text/plain' },
  });

  expect(response.status).toBe(415);
});

describe('encryption', () => {
  const [oldKey, newKey] = ['o'.repeat(32), 'n'.repeat(32)];

  test('a key can be replaced without losing access', () => {
    vi.stubEnv('TOKEN_ENCRYPTION_KEYS', oldKey);
    const encrypted = encrypt('secret');
    vi.stubEnv('TOKEN_ENCRYPTION_KEYS', `${newKey},${oldKey}`);
    expect(decrypt(encrypted)).toBe('secret');
    vi.stubEnv('TOKEN_ENCRYPTION_KEYS', newKey);
    expect(() => decrypt(encrypted)).toThrow();
  });

  test('production refuses to run without a strong key', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => encrypt('secret')).toThrow('TOKEN_ENCRYPTION_KEYS');
    vi.stubEnv('TOKEN_ENCRYPTION_KEYS', 'short');
    expect(() => encrypt('secret')).toThrow('TOKEN_ENCRYPTION_KEYS');
  });
});
