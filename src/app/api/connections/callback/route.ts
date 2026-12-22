import { publicUrl } from '@/server/config';
import { CONNECT_REQUESTS_PER_HOUR } from '@/server/connections';
import { db } from '@/server/db';
import { route, type Context } from '@/server/http';
import { finishLaunch, launchMatches, SmartError, type Launch } from '@/server/smart';

type Result = 'connected' | 'declined' | 'expired' | 'failed';

/** Take the launch out of the database, so that a callback works only once. */
async function takeLaunch(visitorId: string): Promise<Launch | null> {
  const { rows } = await db.query(
    `with before as (select id, launch from app.visitor where id = $1 for update)
     update app.visitor v set launch = null from before where v.id = before.id returning before.launch`,
    [visitorId],
  );
  return rows[0]?.launch ?? null;
}

async function finish(context: Context): Promise<Result> {
  const query = context.url.searchParams;
  const visitor = await context.visitor();
  const launch = visitor && (await takeLaunch(visitor.id));
  if (!visitor || !launchMatches(launch, query.get('state'))) return 'expired';

  const error = query.get('error');
  if (error === 'access_denied') return 'declined';
  const code = query.get('code');
  if (error || !code) {
    console.warn(`The SMART provider returned an error: ${JSON.stringify(error?.slice(0, 100))}`);
    return 'failed';
  }
  try {
    await finishLaunch(visitor.id, launch, code);
    return 'connected';
  } catch (problem) {
    if (!(problem instanceof SmartError)) throw problem;
    console.warn(`SMART callback failed: ${problem.message}`);
    return 'failed';
  }
}

/** The provider sends the browser here after the visitor approves or declines. */
export const GET = route(async (context) => {
  await context.limit('connect', CONNECT_REQUESTS_PER_HOUR);
  const location = `${publicUrl()}/?connection=${await finish(context)}#connections`;
  return new Response(null, { status: 302, headers: { Location: location } });
});
