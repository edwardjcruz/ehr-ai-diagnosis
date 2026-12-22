import { aiEnabled } from '@/server/config';
import { db } from '@/server/db';
import { DEFAULT_DEMO_KEY, ensureDemoPatients } from '@/server/demo';
import { ApiError, route } from '@/server/http';
import { demoPatientJson, patientJson, type PatientRow } from '@/server/presenters';

async function sessionJson(patient: PatientRow | null) {
  const { rows } = await db.query('select * from app.patient where demo_key is not null order by given_name');
  return {
    patient: patient && patientJson(patient),
    demo_patients: rows.map(demoPatientJson),
    ai_enabled: aiEnabled(),
  };
}

export const GET = route(async (context) => {
  await ensureDemoPatients();
  return sessionJson((await context.visitor())?.patient ?? null);
});

/** Open a demo patient. */
export const POST = route(async (context) => {
  const { patient: key = DEFAULT_DEMO_KEY } = await context.body();
  await ensureDemoPatients();
  const { rows } =
    typeof key === 'string'
      ? await db.query('select * from app.patient where demo_key = $1', [key])
      : { rows: [] };
  if (!rows[0]) throw new ApiError(400, 'That demo patient is not available.');
  const visitor = await context.getOrCreateVisitor();
  await db.query('update app.visitor set active_patient_id = $2 where id = $1', [visitor.id, rows[0].id]);
  return sessionJson(rows[0]);
}, 201);

/** Leave the demo. This deletes everything the visitor imported. */
export const DELETE = route(async (context) => {
  const visitor = await context.visitor();
  if (visitor) await db.query('delete from app.visitor where id = $1', [visitor.id]);
  context.forgetVisitor();
});
