import { aiEnabled } from '../config';
import { ApiError, type Context } from '../http';
import { averageJson, type PatientRow } from '../presenters';
import type { StoredRecord } from '../records';
import { mentionsEmergency } from './checks';
import { AiUnavailable, answer, EMERGENCY, type Task } from './service';

const REQUESTS_PER_HOUR = 20;

const UNAVAILABLE = {
  off: 'AI answers aren’t set up on this copy of the demo.',
  budget: 'The demo has reached its AI budget for this month. Everything else still works.',
  error: 'The AI service didn’t respond. Please try again.',
};

/** The patient for an AI request, after the rate limit. */
export async function aiPatient(context: Context): Promise<PatientRow> {
  const { patient } = await context.requirePatient();
  await context.limit('ai', REQUESTS_PER_HOUR);
  return patient;
}

export async function aiJson(task: Task, patient: PatientRow, records: StoredRecord[], question = '') {
  try {
    if (!aiEnabled()) throw new AiUnavailable('off');
    const result = await answer(task, records, { question, reuse: patient.demo_key !== null });
    return {
      ...result,
      statements: result.statements.map(({ text, sources, averages }) => ({
        text,
        sources: sources.map(({ id, title, date_text }) => ({ id, title, date: date_text })),
        averages: averages.map(averageJson),
      })),
    };
  } catch (error) {
    if (!(error instanceof AiUnavailable)) throw error;
    // Emergency guidance must not depend on the AI service.
    const notices = mentionsEmergency(question) ? [{ kind: 'emergency', text: EMERGENCY }] : [];
    throw new ApiError(503, UNAVAILABLE[error.reason], { notices });
  }
}
