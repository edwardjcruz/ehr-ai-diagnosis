// Applies migrations/ to a local or test database. On Amplify, each deployment does this instead.
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

const folder = new URL('../migrations/', import.meta.url);
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query('create table if not exists public.applied_migration (name text primary key)');
  const { rows } = await client.query('select name from public.applied_migration');
  const applied = new Set(rows.map((row) => row.name));
  for (const name of (await readdir(folder)).filter((file) => file.endsWith('.sql')).sort()) {
    if (applied.has(name)) continue;
    await client.query('begin');
    await client.query(await readFile(new URL(name, folder), 'utf8'));
    await client.query('insert into public.applied_migration values ($1)', [name]);
    await client.query('commit');
    console.log(`Applied ${name}`);
  }
} finally {
  await client.end();
}
