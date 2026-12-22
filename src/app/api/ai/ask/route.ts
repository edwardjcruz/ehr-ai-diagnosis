import { aiJson, aiPatient } from '@/server/ai/respond';
import { db } from '@/server/db';
import { ApiError, route } from '@/server/http';
import { findRecords } from '@/server/records';

const MAX_QUESTION_CHARACTERS = 500;

export const POST = route(async (context) => {
  const patient = await aiPatient(context);
  const { question } = await context.body();
  if (typeof question !== 'string' || !question.trim()) throw new ApiError(400, 'Type a question first.');
  if (question.length > MAX_QUESTION_CHARACTERS) {
    throw new ApiError(400, `Keep the question under ${MAX_QUESTION_CHARACTERS} characters.`);
  }
  return aiJson('question', patient, await findRecords(db, patient.id), question.trim());
});
