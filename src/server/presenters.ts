/** Shapes records for the API. */

import { labAverages, type LabAverage } from './averages';
import type { Database } from './db';
import { bloodPressure, details, documentText, formatNumber, resultIds } from './fhir';
import { fieldSources } from './fhir-paths';
import { findRecords, type StoredRecord } from './records';

export interface PatientRow {
  id: string;
  owner_id: string | null;
  demo_key: string | null;
  given_name: string;
  family_name: string;
  birth_date: string | null;
}

export interface ConnectionRow {
  id: string;
  name: string;
  specialty: string;
  connected_at: Date;
  last_synced_at: Date;
}

const fullName = (patient: { given_name: string; family_name: string }) =>
  `${patient.given_name} ${patient.family_name}`.trim();

export function patientJson(patient: PatientRow) {
  return {
    given_name: patient.given_name,
    full_name: fullName(patient),
    birth_date: patient.birth_date,
    demo_key: patient.demo_key,
  };
}

export const demoPatientJson = (patient: PatientRow) => ({ key: patient.demo_key, name: fullName(patient) });

export function connectionJson(connection: ConnectionRow, patient: PatientRow) {
  return {
    id: connection.id,
    name: connection.name,
    specialty: connection.specialty,
    connected_at: connection.connected_at,
    last_synced_at: connection.last_synced_at,
    is_demo: patient.demo_key !== null,
  };
}

export function rangeText({ range_low: low, range_high: high }: Pick<StoredRecord, 'range_low' | 'range_high'>) {
  if (low !== null && high !== null) return `${formatNumber(low)} to ${formatNumber(high)}`;
  if (high !== null) return `${formatNumber(high)} or below`;
  if (low !== null) return `${formatNumber(low)} or above`;
  return '';
}

export function recordJson(record: StoredRecord) {
  return {
    id: record.id,
    type: record.resource_type,
    category: record.category,
    title: record.title,
    date: record.date_text,
    status: record.status,
    source: record.source,
    value_text: record.value_text,
    unit: record.unit,
    range_text: rangeText(record),
    flag: record.flag,
  };
}

export async function recordDetailJson(db: Database, patientId: string, record: StoredRecord) {
  let results: StoredRecord[] = [];
  if (record.resource_type === 'DiagnosticReport') {
    const ids = resultIds(record.raw);
    results = await findRecords(db, patientId, {
      where: `r.connection_id = $2 and r.resource_type = 'Observation' and r.fhir_id = any($3)`,
      values: [record.connection_id, ids],
    });
    results.sort((a, b) => ids.indexOf(a.fhir_id) - ids.indexOf(b.fhir_id));
  }
  return {
    ...recordJson(record),
    details: details(record.raw),
    text: documentText(record.raw),
    results: results.map(recordJson),
    trend: await trendJson(db, patientId, record),
    fhir: record.raw,
    fields: fieldSources(record),
  };
}

/** An average and what it is based on. */
export const averageJson = ({ title, unit, value, value_text, results }: LabAverage) => ({
  title,
  unit,
  value,
  value_text,
  results: results.map(({ id, date_text }) => ({ id, date: date_text })),
});

/** Every result of the same test in the same unit, oldest first. */
async function trendJson(db: Database, patientId: string, record: StoredRecord) {
  if (record.resource_type !== 'Observation' || record.value === null || !record.code) return null;
  const history = await findRecords(db, patientId, {
    where: `r.resource_type = 'Observation' and r.code = $2 and r.unit = $3
      and r.value is not null and r.date is not null`,
    values: [record.code, record.unit],
    order: 'r.date, r.id',
  });
  const [average] = labAverages(history);
  const withRange = [record, ...history].find((item) => rangeText(item));
  return {
    unit: record.unit,
    points: history.map((item) => ({
      id: item.id,
      date: item.date,
      value: item.value,
      value_text: item.value_text,
      diastolic: bloodPressure(item.raw)?.diastolic ?? null,
      flag: item.flag,
      range_text: rangeText(item),
    })),
    range_low: withRange?.range_low ?? null,
    range_high: withRange?.range_high ?? null,
    range_text: withRange ? rangeText(withRange) : '',
    average: average ? averageJson(average) : null,
  };
}

/** Compares the newest result of each lab test with the range the lab sent. No AI is involved. */
export async function labReviewJson(db: Database, patientId: string) {
  const results = await findRecords(db, patientId, {
    where: `r.resource_type = 'Observation' and r.category = 'lab' and r.date is not null
      and not (r.code = '' and r.value_text = '')`,
  });
  const latest = new Map<string, StoredRecord>();
  for (const result of results) {
    const test = result.code || result.title;
    if (!latest.has(test)) latest.set(test, result);
  }
  const newest = [...latest.values()];
  return {
    checked: newest.filter((result) => result.flag).length,
    without_range: newest.filter((result) => !result.flag).length,
    outside_range: newest.filter((result) => result.flag && result.flag !== 'normal').map(recordJson),
  };
}

/** The latest readings of one vital sign, or null. */
export async function vitalJson(db: Database, patientId: string, code: string) {
  const readings = await findRecords(db, patientId, {
    where: `r.category = 'vital' and r.code = $2 and r.value is not null and r.date is not null`,
    values: [code],
    order: 'r.date desc, r.id',
    limit: 8,
  });
  const [latest, previous] = readings;
  if (!latest) return null;
  return {
    id: latest.id,
    value_text: latest.value_text,
    unit: latest.unit,
    date: latest.date_text,
    change: previous ? Math.round((latest.value! - previous.value!) * 10) / 10 : null,
    history: readings.map((reading) => reading.value).reverse(),
  };
}

export async function nextAppointmentJson(db: Database, patientId: string, day: string) {
  const [appointment] = await findRecords(db, patientId, {
    where: `r.category = 'appointment' and r.date >= $2 and r.status in ('booked', 'pending')`,
    values: [day],
    order: 'r.date, r.id',
    limit: 1,
  });
  if (!appointment) return null;
  return {
    id: appointment.id,
    title: appointment.title,
    date: appointment.date_text,
    start: appointment.raw.start ?? null,
  };
}
