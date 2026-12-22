import { isAvailable, providers } from '@/server/config';
import { route } from '@/server/http';

export const GET = route(async () =>
  providers().map((provider) => ({
    key: provider.key,
    name: provider.name,
    description: provider.description,
    available: isAvailable(provider),
  })),
);
