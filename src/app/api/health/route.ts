import { db } from '@/server/db';
import { route } from '@/server/http';

export const GET = route(async () => {
  await db.query('select 1');
  return { status: 'ok' };
});
