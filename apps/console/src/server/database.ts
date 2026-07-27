import 'server-only';

import { createDbClient } from '@repo/db/create-client';

import { env } from '../env';

/**
 * THE ONE DATABASE CLIENT ON THE ADMIN ORIGIN, bound to the CONSOLE's own env parse.
 *
 * `@repo/env` is deliberately absent: the console has its own env schema (phase 30a §1.1 E), and
 * importing the storefront's would make the admin origin refuse to boot without the storefront's
 * secrets. `@repo/db`'s default `client.ts` is bound to `@repo/env` for exactly that reason and
 * must never be imported here — only the factory.
 *
 * It is a module singleton because a pool per call site is a connection leak. Phase 30b's
 * rate-limit stores and phase 30d's session module both read it; neither constructs its own.
 */
export const consoleDatabase = createDbClient({
  databaseUrl: env.DATABASE_URL,
  databaseUrlUnpooled: env.DATABASE_URL_UNPOOLED,
});
