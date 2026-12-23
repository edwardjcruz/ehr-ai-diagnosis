import { ownConnection } from '@/server/connections';
import { db, transaction } from '@/server/db';
import { DEFAULT_DEMO_KEY } from '@/server/demo';
import { idFrom, route } from '@/server/http';
import { revoke } from '@/server/smart';

/** Disconnect: delete the tokens and every imported record, then return to the demo patient. */
export const DELETE = route(async (context, params) => {
  const { visitor } = await context.requirePatient();
  const connection = await ownConnection(db, visitor, idFrom(params));
  await revoke(connection);
  await transaction(async (tx) => {
    await tx.query('delete from app.patient where id = $1', [connection.patient_id]);
    await tx.query(
      `update app.visitor set active_patient_id = (select id from app.patient where demo_key = $2)
       where id = $1`,
      [visitor.id, DEFAULT_DEMO_KEY],
    );
  });
});
