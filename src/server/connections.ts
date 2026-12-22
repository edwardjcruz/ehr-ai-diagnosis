import type { Database } from './db';
import { ApiError, type Visitor } from './http';
import { connectionJson, type ConnectionRow, type PatientRow } from './presenters';
import type { Grant } from './smart';

export const CONNECT_REQUESTS_PER_HOUR = 30;

export async function connectionsJson(db: Database, patient: PatientRow) {
  const { rows } = await db.query(
    'select * from app.connection where patient_id = $1 order by position, connected_at, id',
    [patient.id],
  );
  return rows.map((row) => connectionJson(row, patient));
}

/** A connection this visitor made. Shared demo connections and other visitors' give a 404. */
export async function ownConnection(
  db: Database,
  visitor: Visitor,
  connectionId: string,
): Promise<ConnectionRow & Grant & { patient_id: string }> {
  const { rows } = await db.query(
    `select c.*, g.*
     from app.connection c
     join app.smart_grant g on g.connection_id = c.id
     join app.patient p on p.id = c.patient_id
     where c.id = $1 and p.id = $2 and p.owner_id = $3`,
    [connectionId, visitor.patient?.id, visitor.id],
  );
  if (!rows[0]) throw new ApiError(404, 'Not found.');
  return rows[0];
}
