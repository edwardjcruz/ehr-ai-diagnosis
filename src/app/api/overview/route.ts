import { connectionsJson } from '@/server/connections';
import { db } from '@/server/db';
import { today } from '@/server/demo';
import { route } from '@/server/http';
import { labReviewJson, nextAppointmentJson, patientJson, recordJson, vitalJson } from '@/server/presenters';
import { findRecords } from '@/server/records';

// LOINC codes. Systems record blood pressure under either panel code.
const BLOOD_PRESSURE = '85354-9';
const OLD_BLOOD_PRESSURE = '55284-4';
const HEART_RATE = '8867-4';

export const GET = route(async (context) => {
  const { patient } = await context.requirePatient();
  const [bloodPressure, oldBloodPressure, heartRate, appointment, labReview, recent, connections] = await Promise.all([
    vitalJson(db, patient.id, BLOOD_PRESSURE),
    vitalJson(db, patient.id, OLD_BLOOD_PRESSURE),
    vitalJson(db, patient.id, HEART_RATE),
    nextAppointmentJson(db, patient.id, today()),
    labReviewJson(db, patient.id),
    findRecords(db, patient.id, { where: 'r.listed and r.date is not null', limit: 5 }),
    connectionsJson(db, patient),
  ]);
  return {
    patient: patientJson(patient),
    blood_pressure: bloodPressure ?? oldBloodPressure,
    heart_rate: heartRate,
    next_appointment: appointment,
    lab_review: labReview,
    recent: recent.map(recordJson),
    connections,
  };
});
