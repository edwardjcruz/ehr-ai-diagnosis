import { createDatabaseConnector } from '@aws-amplifygen3/db-js';
import pg from 'pg';
import { onAmplify } from './config';

export type Row = Record<string, any>;
export type Database = Pick<pg.ClientBase, 'query'>;

// Keep a date as the "2026-08-02" that PostgreSQL stores, so no time zone can shift it.
const DATE = 1082;
const types = {
  getTypeParser: ((id: number, format?: 'text' | 'binary') =>
    id === DATE
      ? (value: string) => value
      : pg.types.getTypeParser(id, format as 'text')) as typeof pg.types.getTypeParser,
};

async function createPool(): Promise<pg.Pool> {
  // On Amplify, the app signs in to its database with short-lived tokens from its own role.
  const config = onAmplify()
    ? await createDatabaseConnector().pgConfig()
    : { connectionString: process.env.DATABASE_URL, max: 5 };
  const pool = new pg.Pool({ ...config, types });
  // The pool replaces a connection that the server closed. Without a listener, Node would exit.
  pool.on('error', (error) => console.warn(`An idle database connection closed: ${error.message}`));
  return pool;
}

// Kept on globalThis, because the development server reloads this module on every change.
const shared = globalThis as { havenchartPool?: Promise<pg.Pool> };

function getPool(): Promise<pg.Pool> {
  shared.havenchartPool ??= createPool().catch((error) => {
    shared.havenchartPool = undefined;
    throw error;
  });
  return shared.havenchartPool;
}

export const db: Database = {
  query: (async (...args: [string, unknown[]?]) => (await getPool()).query(...args)) as Database['query'],
};

export async function transaction<T>(run: (client: Database) => Promise<T>): Promise<T> {
  const client = await (await getPool()).connect();
  try {
    await client.query('begin');
    const result = await run(client);
    await client.query('commit');
    client.release();
    return result;
  } catch (error) {
    await client.query('rollback').then(
      () => client.release(),
      (broken) => client.release(broken),
    );
    throw error;
  }
}

export async function closePool(): Promise<void> {
  const pool = await shared.havenchartPool;
  shared.havenchartPool = undefined;
  await pool?.end();
}
