import { aiJson, aiPatient } from '@/server/ai/respond';
import { db } from '@/server/db';
import { resultIds } from '@/server/fhir';
import { ApiError, isUuid, route } from '@/server/http';
import { findRecords, type StoredRecord } from '@/server/records';

const LABS = `r.resource_type = 'Observation' and r.category = 'lab'`;

/** The results of one panel, with the earlier results of the same tests. */
async function panelHistory(patientId: string, reportId: string): Promise<StoredRecord[]> {
  const [report] = await findRecords(db, patientId, {
    where: `r.id = $2 and r.resource_type = 'DiagnosticReport'`,
    values: [reportId],
  });
  if (!report) throw new ApiError(404, 'Not found.');
  const results = await findRecords(db, patientId, {
    where: `${LABS} and r.connection_id = $2 and r.fhir_id = any($3)`,
    values: [report.connection_id, resultIds(report.raw)],
  });
  if (!report.date) return results;
  return findRecords(db, patientId, {
    where: `${LABS} and r.code = any($2) and r.date <= $3`,
    values: [results.map((result) => result.code), report.date],
  });
}

export const POST = route(async (context) => {
  const patient = await aiPatient(context);
  const { record } = await context.body();
  if (record !== undefined && !isUuid(record)) throw new ApiError(400, 'Unknown record.');
  const labs = record
    ? await panelHistory(patient.id, record)
    : await findRecords(db, patient.id, { where: LABS });
  return aiJson('labs', patient, labs);
});
