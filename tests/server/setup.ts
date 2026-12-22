import { afterAll, beforeEach, vi } from 'vitest';
import { closePool, db } from '@/server/db';
import { TEST_DATABASE_URL } from './database';

for (const name of ['AMPLIFY_BACKEND_URL', 'AMPLIFY_APP_URL', 'PUBLIC_URL', 'ANTHROPIC_API_KEY', 'AI_MODEL']) {
  delete process.env[name];
}
process.env.DATABASE_URL = TEST_DATABASE_URL;

beforeEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.stubGlobal('fetch', () => Promise.reject(new Error('Tests must not use the network.')));
  // The app logs the problems that these tests cause on purpose.
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await db.query('truncate app.visitor, app.patient, app.ai_call, app.ai_answer, app.rate_limit cascade');
});

afterAll(closePool);
