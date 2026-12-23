/** Calls the API routes the way a browser would, with its own cookie. */

import { db } from '@/server/db';
import { findRecords, type StoredRecord } from '@/server/records';

type Route = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
type Module = Record<string, Route | undefined>;

const modules = import.meta.glob<Module>('../../src/app/api/**/route.ts', { eager: true });
const routes = Object.entries(modules)
  .map(([file, module]) => {
    const path = file.replace(/^.*\/app/, '').replace(/\/route\.ts$/, '');
    return { module, pattern: new RegExp(`^${path.replace('[id]', '(?<id>[^/]+)')}$`), isDynamic: path.includes('[') };
  })
  // Next.js prefers a fixed path to one with an id.
  .sort((a, b) => Number(a.isDynamic) - Number(b.isDynamic));

export class Browser {
  cookie = '';

  async send(method: string, path: string, options: { body?: BodyInit; headers?: Record<string, string> } = {}) {
    const url = new URL(path, 'http://localhost:3000');
    const found = routes.find((route) => route.pattern.test(url.pathname));
    const handler = found?.module[method];
    if (!found || !handler) throw new Error(`No route for ${method} ${path}`);
    const headers = { ...options.headers, ...(this.cookie && { cookie: this.cookie }) };
    const params = Promise.resolve({ ...found.pattern.exec(url.pathname)!.groups });
    const response = await handler(new Request(url, { ...options, method, headers }), { params });
    const cookie = response.headers.get('set-cookie');
    if (cookie) this.cookie = cookie.split(';')[0]!;
    return response;
  }

  get = (path: string) => this.send('GET', path);
  delete = (path: string) => this.send('DELETE', path);
  post = (path: string, data?: unknown) =>
    this.send('POST', path, { body: JSON.stringify(data), headers: { 'content-type': 'application/json' } });

  async json(path: string): Promise<any> {
    const response = await this.get(path);
    if (response.status !== 200) throw new Error(`GET ${path} returned ${response.status}`);
    return response.json();
  }

  open = (key: unknown = 'maya-patel') => this.post('/api/session', { patient: key });

  async visitorId(): Promise<string> {
    const { rows } = await db.query('select id from app.visitor order by created_at desc');
    if (rows.length !== 1) throw new Error('This helper needs exactly one visitor.');
    return rows[0].id;
  }
}

/** A browser that has opened Maya's demo record. */
export async function openMaya(): Promise<Browser> {
  const browser = new Browser();
  const response = await browser.open();
  if (response.status !== 201) throw new Error(`Opening the demo returned ${response.status}`);
  return browser;
}

export async function demoRecords(key: string, where = 'true'): Promise<StoredRecord[]> {
  const { rows } = await db.query('select id from app.patient where demo_key = $1', [key]);
  return findRecords(db, rows[0].id, { where });
}

export async function count(table: string, where = 'true'): Promise<number> {
  const { rows } = await db.query(`select count(*)::int as count from app.${table} where ${where}`);
  return rows[0].count;
}
