import type { Database } from './db';
import { parseRecord, resultIds, type Category, type Flag, type Json, type ParsedRecord } from './fhir';

export interface StoredRecord extends ParsedRecord {
  id: string;
  connection_id: string;
  category: Category;
  flag: Flag;
  listed: boolean;
  raw: Json;
  /** The name of the organization that shared it. */
  source: string;
}

/** Newest first. The collation makes the order the same on every database. */
const NEWEST_FIRST = 'r.date desc nulls last, r.title collate "C", r.id';

const HIDDEN: Category[] = ['vital', 'other', 'appointment'];

/**
 * Read a patient's records. Every records query goes through here, so none can forget the patient.
 *
 * `where` is SQL written in this code base, never input. Its values start at $2.
 */
export async function findRecords(
  db: Database,
  patientId: string,
  {
    where = 'true',
    values = [],
    order = NEWEST_FIRST,
    limit,
    offset = 0,
  }: {
    where?: string;
    values?: unknown[];
    order?: string;
    limit?: number;
    offset?: number;
  } = {},
): Promise<StoredRecord[]> {
  const { rows } = await db.query(
    `select r.*, c.name as source
     from app.record r join app.connection c on c.id = r.connection_id
     where c.patient_id = $1 and (${where})
     order by ${order}
     limit ${limit ?? 'all'} offset ${offset}`,
    [patientId, ...values],
  );
  return rows;
}

export async function countRecords(db: Database, patientId: string, where: string, values: unknown[]): Promise<number> {
  const { rows } = await db.query(
    `select count(*)::int as count
     from app.record r join app.connection c on c.id = r.connection_id
     where c.patient_id = $1 and (${where})`,
    [patientId, ...values],
  );
  return rows[0].count;
}

/** Replace a connection's records with these FHIR resources. Call it in a transaction. */
export async function saveRecords(db: Database, connectionId: string, resources: unknown[]): Promise<void> {
  const parsed = new Map<string, ParsedRecord>();
  const inAReport = new Set<string>();
  for (const resource of resources) {
    const record = parseRecord(resource);
    if (!record) continue;
    parsed.set(`${record.resource_type}/${record.fhir_id}`, record);
    if (record.resource_type === 'DiagnosticReport') resultIds(record.raw).forEach((id) => inAReport.add(id));
  }
  const rows = [...parsed.values()].map((record) => ({
    ...record,
    listed: !HIDDEN.includes(record.category) && !inAReport.has(record.fhir_id),
  }));

  // Keep the id of a record that is still there, so links to it survive a sync.
  const existing = await db.query(
    'delete from app.record where connection_id = $1 returning resource_type, fhir_id, id',
    [connectionId],
  );
  await db.query(
    `insert into app.record (
       id, connection_id, resource_type, fhir_id, category, title, code, status, date, date_text,
       value, value_text, unit, range_low, range_high, flag, listed, raw
     )
     select coalesce(old.id, gen_random_uuid()), $1, new.resource_type, new.fhir_id, new.category,
       new.title, new.code, new.status, new.date, new.date_text, new.value, new.value_text,
       new.unit, new.range_low, new.range_high, new.flag, new.listed, new.raw
     from jsonb_populate_recordset(null::app.record, $2) as new
     left join jsonb_populate_recordset(null::app.record, $3) as old
       on old.resource_type = new.resource_type and old.fhir_id = new.fhir_id`,
    [connectionId, JSON.stringify(rows), JSON.stringify(existing.rows)],
  );
}
