import { isAvailable, providers } from '@/server/config';
import { ApiError, route } from '@/server/http';
import { describeSignIn } from '@/server/smart';

/** What a sandbox sign-in sends, with stand-ins for secret and random values. */
export const GET = route(async () => {
  const provider = providers().find(isAvailable);
  if (!provider) throw new ApiError(404, 'No sandbox is available.');
  return describeSignIn(provider);
});
