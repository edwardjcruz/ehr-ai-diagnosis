import { connectionsJson } from '@/server/connections';
import { db } from '@/server/db';
import { route } from '@/server/http';

export const GET = route(async (context) => {
  const { patient } = await context.requirePatient();
  return connectionsJson(db, patient);
});
