import { getProvider } from '@/server/config';
import { CONNECT_REQUESTS_PER_HOUR } from '@/server/connections';
import { db } from '@/server/db';
import { ApiError, route } from '@/server/http';
import { SmartError, startLaunch } from '@/server/smart';

/** Start connecting a sandbox. The browser goes to the address in the answer. */
export const POST = route(async (context) => {
  await context.limit('connect', CONNECT_REQUESTS_PER_HOUR);
  const provider = getProvider((await context.body()).provider);
  if (!provider) throw new ApiError(400, 'That provider is not available.');
  const { url, launch } = await startLaunch(provider).catch((error) => {
    if (!(error instanceof SmartError)) throw error;
    console.warn(`SMART launch failed: ${error.message}`);
    throw new ApiError(502, 'The sandbox did not respond as expected. Please try again.');
  });
  const visitor = await context.getOrCreateVisitor();
  await db.query('update app.visitor set launch = $2 where id = $1', [visitor.id, JSON.stringify(launch)]);
  return { url };
});
