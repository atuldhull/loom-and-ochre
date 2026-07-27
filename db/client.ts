import { env } from '@repo/env';

import { createDbClient } from './create-client';

/**
 * The two pools, as module-level singletons, bound to the STOREFRONT's env parse.
 *
 * - `db` (pooled, DATABASE_URL): request-path queries through Neon's PgBouncer endpoint.
 * - `dbUnpooled` (DATABASE_URL_UNPOOLED): migrations and every transaction that takes row
 *   locks — PgBouncer's transaction mode and `SELECT … FOR UPDATE` session state do not mix
 *   (canon §8, Env vars).
 *
 * The Pool construction itself lives in `./create-client.ts`, which is still the only file in
 * the repository that constructs one. Phase 30b split the two so `apps/console` — a second
 * deployable with its own env parse — can open a connection without importing `@repo/env` and
 * thereby requiring the storefront's secrets to boot.
 */
const client = createDbClient({
  databaseUrl: env.DATABASE_URL,
  databaseUrlUnpooled: env.DATABASE_URL_UNPOOLED,
});

export const db = client.db;
export const dbUnpooled = client.dbUnpooled;

/** For `db/migrate.ts` and integration tests, which must close the socket to let Node exit. */
export const pools = client.pools;
