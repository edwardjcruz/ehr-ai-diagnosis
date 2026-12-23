import { aiJson, aiPatient } from '@/server/ai/respond';
import { db } from '@/server/db';
import { route } from '@/server/http';
import { findRecords } from '@/server/records';

export const POST = route(async (context) => {
  const patient = await aiPatient(context);
  return aiJson('visit', patient, await findRecords(db, patient.id));
});
