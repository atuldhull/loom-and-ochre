import 'server-only';

import { createUpstashCounterStore } from '@repo/adapter-upstash/counter-store';
import { createRedisClient } from '@repo/adapter-upstash/rest';
import { createAdminSignInAttemptStore } from '@repo/db/repositories/admin-sign-in-attempt';

import { env } from '../env';

import { consoleDatabase } from './database';
import type { AdminCounterStores } from './rate-limit';

/**
 * The console's two real counter tiers, wired from the CONSOLE's own env parse (phase 30b §2.3).
 *
 * This file is the wiring and nothing else — no decision is taken here. It is kept apart from
 * `./rate-limit.ts` so that the limiter's logic stays importable by a unit test that has neither
 * a database nor a Redis, and so that the limiter never grows a `process.env` read of its own.
 *
 * `@repo/env` is deliberately absent: the console has its own env schema (phase 30a §1.1 E), and
 * importing the storefront's would make the admin origin refuse to boot without the storefront's
 * secrets. The Upstash *name* stays inside `adapters/` (canon §3) — this module names a factory,
 * never the protocol and never the SDK.
 */

/**
 * 500 ms. The storefront's cache may wait 2 s for a page; a human waiting to sign in may not,
 * and a slow Redis must degrade to Postgres quickly rather than hold the door open on a socket
 * (phase 30b §2.3).
 */
const REDIS_COMMAND_TIMEOUT_MS = 500;

/**
 * The console's ONE Upstash REST client, credential-bound from the console's own env parse.
 * Exported so phase 33b's nonce store reuses it rather than opening a second (there is one Upstash
 * client per deployable, canon §3 / phase 30b §2.3).
 */
export const consoleRedis = createRedisClient({
  restUrl: env.UPSTASH_REDIS_REST_URL,
  restToken: env.UPSTASH_REDIS_REST_TOKEN,
  timeoutMs: REDIS_COMMAND_TIMEOUT_MS,
});

export const adminCounterStores: AdminCounterStores = {
  primary: createUpstashCounterStore(consoleRedis),
  // The POOLED connection: this is a request-path write, not a migration, and the upsert takes
  // its own row lock in one statement, so it needs nothing PgBouncer cannot give it. Phase 30d
  // moved the client itself to `./database.ts` so the origin opens one pool, not one per module.
  fallback: createAdminSignInAttemptStore(consoleDatabase.db),
};
