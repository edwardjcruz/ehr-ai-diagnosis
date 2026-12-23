import { db } from '@/server/db';
import { ApiError, idFrom, route } from '@/server/http';
import { recordDetailJson } from '@/server/presenters';
import { findRecords } from '@/server/records';

export const GET = route(async (context, params) => {
  const { patient } = await context.requirePatient();
  const [record] = await findRecords(db, patient.id, { where: 'r.id = $2', values: [idFrom(params)] });
  // Another patient's record gives the same 404 as one that doesn't exist.
  if (!record) throw new ApiError(404, 'Not found.');
  return recordDetailJson(db, patient.id, record);
});
