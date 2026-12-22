import { CONNECT_REQUESTS_PER_HOUR, connectionsJson, ownConnection } from '@/server/connections';
import { db } from '@/server/db';
import { ApiError, idFrom, route } from '@/server/http';
import { AccessExpired, SmartError, sync } from '@/server/smart';

export const POST = route(async (context, params) => {
  const { visitor, patient } = await context.requirePatient();
  await context.limit('connect', CONNECT_REQUESTS_PER_HOUR);
  const connection = await ownConnection(db, visitor, idFrom(params));
  try {
    await sync(db, connection);
  } catch (error) {
    if (!(error instanceof SmartError)) throw error;
    console.warn(`SMART sync failed: ${error.message}`);
    if (error instanceof AccessExpired) {
      throw new ApiError(409, 'Access to the sandbox has ended. Connect again to update these records.');
    }
    throw new ApiError(502, 'The sandbox did not respond as expected. Please try again.');
  }
  return (await connectionsJson(db, patient)).find((item) => item.id === connection.id);
});
