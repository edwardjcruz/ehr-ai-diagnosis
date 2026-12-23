/** What every API route shares: visitors, access checks, rate limits and errors. */

import { createHash, randomBytes } from 'node:crypto';
import { onAmplify, publicUrl, trustedProxies } from './config';
import { db } from './db';
import type { PatientRow } from './presenters';

const COOKIE = 'havenchart_session';
const SESSION_SECONDS = 60 * 60 * 24;

/** An error whose message the visitor may read. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export interface Visitor {
  id: string;
  /** The patient this visitor may read: a shared demo patient or their own import. */
  patient: PatientRow | null;
}

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

function cookie(value: string, seconds: number): string {
  const secure = publicUrl().startsWith('https:') ? '; Secure' : '';
  return `${COOKIE}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${secure}`;
}

function readCookie(request: Request): string {
  const pairs = (request.headers.get('cookie') ?? '').split(';').map((pair) => pair.trim());
  return pairs.find((pair) => pair.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? '';
}

/** One API request, with the anonymous visitor who made it. */
export class Context {
  setCookie = '';
  readonly url: URL;

  constructor(readonly request: Request) {
    this.url = new URL(request.url);
  }

  async visitor(): Promise<Visitor | null> {
    const token = readCookie(this.request);
    if (!token) return null;
    const { rows } = await db.query(
      `select v.id as visitor_id, p.*
       from app.visitor v
       left join app.patient p
         on p.id = v.active_patient_id and (p.owner_id is null or p.owner_id = v.id)
       where v.token_hash = $1 and v.created_at > now() - make_interval(secs => $2)`,
      [hash(token), SESSION_SECONDS],
    );
    if (!rows[0]) return null;
    const { visitor_id: id, ...patient } = rows[0];
    return { id, patient: patient.id ? (patient as PatientRow) : null };
  }

  async getOrCreateVisitor(): Promise<Visitor> {
    const existing = await this.visitor();
    if (existing) return existing;
    await deleteExpired();
    const token = randomBytes(32).toString('base64url');
    const { rows } = await db.query('insert into app.visitor (token_hash) values ($1) returning id', [hash(token)]);
    this.setCookie = cookie(token, SESSION_SECONDS);
    return { id: rows[0].id, patient: null };
  }

  /** The visitor and the patient they opened. Every route that reads records starts here. */
  async requirePatient(): Promise<{ visitor: Visitor; patient: PatientRow }> {
    const visitor = await this.visitor();
    if (!visitor?.patient) throw new ApiError(403, 'Start the demo or connect a sandbox EHR first.');
    return { visitor, patient: visitor.patient };
  }

  forgetVisitor(): void {
    this.setCookie = cookie('', 0);
  }

  /**
   * Read a JSON object, or {} for an empty body. Other content types are refused, because a form
   * on another site could send them.
   */
  async body(): Promise<Record<string, unknown>> {
    const text = await this.request.text();
    if (!text) return {};
    if (!/^application\/json\b/i.test(this.request.headers.get('content-type') ?? '')) {
      throw new ApiError(415, 'Send JSON.');
    }
    try {
      const data = JSON.parse(text);
      return typeof data === 'object' && data !== null && !Array.isArray(data) ? data : {};
    } catch {
      throw new ApiError(400, 'That request is not valid JSON.');
    }
  }

  /** Allow a number of requests an hour from one address. */
  async limit(name: string, perHour: number): Promise<void> {
    const { rows } = await db.query(
      `insert into app.rate_limit as l (key, count, expires_at)
       values ($1, 1, now() + interval '1 hour')
       on conflict (key) do update set
         count = case when l.expires_at < now() then 1 else l.count + 1 end,
         expires_at = case when l.expires_at < now() then excluded.expires_at else l.expires_at end
       returning count`,
      [`${name}:${hash(clientAddress(this.request))}`],
    );
    if (rows[0].count > perHour) throw new ApiError(429, 'Too many requests. Please try again later.');
  }
}

/**
 * The visitor's address. On Amplify, CloudFront sets it as "address:port" and replaces any value
 * that the visitor sent. Amplify's own proxies fill the end of X-Forwarded-For there.
 *
 * On other hosts, each proxy appends the address it received the request from to X-Forwarded-For.
 * Only the entries that our own proxies added can be trusted, so count from the end.
 */
function clientAddress(request: Request): string {
  const viewer = onAmplify() && request.headers.get('cloudfront-viewer-address');
  if (viewer) return viewer.replace(/:\d+$/, '');
  const chain = (request.headers.get('x-forwarded-for') ?? '').split(',').map((entry) => entry.trim());
  return chain.at(-trustedProxies()) ?? chain[0]!;
}

/** Remove visitors whose session has ended, with any records and tokens they imported. */
async function deleteExpired(): Promise<void> {
  await db.query('delete from app.visitor where created_at <= now() - make_interval(secs => $1)', [SESSION_SECONDS]);
  await db.query('delete from app.ai_answer where expires_at < now()');
  await db.query('delete from app.rate_limit where expires_at < now()');
}

type Params = Record<string, string>;
type Handler = (context: Context, params: Params) => Promise<unknown>;

/** Turn a handler into a route. It returns JSON data, a Response, or undefined for no content. */
export function route(handler: Handler, status = 200) {
  return async (request: Request, { params }: { params: Promise<Params> }): Promise<Response> => {
    const context = new Context(request);
    let response: Response;
    try {
      const result = await handler(context, await params);
      if (result instanceof Response) response = result;
      else if (result === undefined) response = new Response(null, { status: 204 });
      else response = Response.json(result, { status });
    } catch (error) {
      if (error instanceof ApiError) {
        response = Response.json({ detail: error.message, ...error.extra }, { status: error.status });
      } else {
        console.error(error);
        response = Response.json({ detail: 'Something went wrong. Please try again.' }, { status: 500 });
      }
    }
    // Responses differ for each visitor, so no cache may keep one.
    response.headers.set('Cache-Control', 'private, no-store');
    if (context.setCookie) response.headers.append('Set-Cookie', context.setCookie);
    return response;
  };
}

/** A record or connection id from the address. Anything odd is treated as missing. */
export function idFrom(params: Params): string {
  if (!isUuid(params.id)) throw new ApiError(404, 'Not found.');
  return params.id;
}
