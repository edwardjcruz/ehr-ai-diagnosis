/** Loads the bundled synthetic patients. */

import dedra from '../../data/demo/dedra-bergnaum.json';
import jenee from '../../data/demo/jenee-turcotte.json';
import maya from '../../data/demo/maya-patel.json';
import { db, transaction, type Database } from './db';
import { parsePatient, type Json } from './fhir';
import { saveRecords } from './records';

export const DEFAULT_DEMO_KEY = 'maya-patel';

interface DemoPatient {
  key: string;
  /** The day that the dates in the file are relative to. */
  anchor: string;
  patient: Json;
  connections: { name: string; specialty: string; resources: Json[] }[];
}

export const DEMO_PATIENTS = [maya, dedra, jenee] as unknown as DemoPatient[];

const LOCK_ID = 7_301_967;
const DAY = 86_400_000;
const FULL_DATE = /^(\d{4}-\d{2}-\d{2})(T.*)?$/s;

export const today = (): string => new Date().toISOString().slice(0, 10);

/**
 * The day that the demo records are dated around: Monday of this week. Moving them once a week
 * keeps them recent, and lets visitors share AI answers for the rest of the week.
 */
export function demoDay(now = Date.now()): string {
  const daysSinceMonday = (new Date(now).getUTCDay() + 6) % 7;
  return new Date(now - daysSinceMonday * DAY).toISOString().slice(0, 10);
}

/** Move every full date in a FHIR resource by a number of days. */
export function shiftDates<T>(value: T, days: number): T {
  if (Array.isArray(value)) return value.map((item) => shiftDates(item, days)) as T;
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shiftDates(item, days)])) as T;
  }
  const match = typeof value === 'string' ? FULL_DATE.exec(value) : null;
  if (!match) return value;
  const moved = new Date(Date.parse(`${match[1]}T00:00:00Z`) + days * DAY);
  return (moved.toISOString().slice(0, 10) + (match[2] ?? '')) as T;
}

/** Create or refresh one demo patient, with dates moved so its "anchor" day is `day`. */
export async function loadDemoPatient(client: Database, original: DemoPatient, day: string): Promise<void> {
  const data = shiftDates(original, Math.round((Date.parse(day) - Date.parse(original.anchor)) / DAY));
  const person = parsePatient(data.patient);
  const { rows } = await client.query(
    `insert into app.patient (demo_key, given_name, family_name, birth_date, gender, demo_day)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (demo_key) do update set
       given_name = excluded.given_name, family_name = excluded.family_name,
       birth_date = excluded.birth_date, gender = excluded.gender, demo_day = excluded.demo_day
     returning id`,
    [data.key, person.given_name, person.family_name, person.birth_date, person.gender, day],
  );
  const patientId = rows[0].id;
  const names = data.connections.map((connection) => connection.name);
  await client.query('delete from app.connection where patient_id = $1 and name <> all($2)', [patientId, names]);
  for (const [position, { name, specialty, resources }] of data.connections.entries()) {
    const connection = await client.query(
      `insert into app.connection (patient_id, name, specialty, position) values ($1, $2, $3, $4)
       on conflict (patient_id, name) do update set
         specialty = excluded.specialty, position = excluded.position, last_synced_at = now()
       returning id`,
      [patientId, name, specialty, position],
    );
    await saveRecords(client, connection.rows[0].id, resources);
  }
}

/** Load the demo patients on the first visit of each week, so their dates always look recent. */
export async function ensureDemoPatients(day = demoDay()): Promise<void> {
  const isCurrent = async (client: Database) => {
    const { rows } = await client.query('select count(*)::int as count from app.patient where demo_day = $1', [day]);
    return rows[0].count === DEMO_PATIENTS.length;
  };
  if (await isCurrent(db)) return;
  await transaction(async (client) => {
    // Visitors who arrive together take turns, and the later ones find the work done.
    await client.query('select pg_advisory_xact_lock($1)', [LOCK_ID]);
    if (await isCurrent(client)) return;
    for (const patient of DEMO_PATIENTS) await loadDemoPatient(client, patient, day);
  });
}
