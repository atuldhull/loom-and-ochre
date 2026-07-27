import 'server-only';

import { env } from '@repo/env';

import { createRedisClient, isRedisConfigured, type RedisClient } from './rest';

/**
 * adapters/upstash/client — the STOREFRONT's Upstash Redis instance (phase 12B §1.2, §2.3).
 *
 * The REST protocol itself lives in `./rest.ts`; this file is nothing but that factory bound to
 * `@repo/env`. Phase 30b split the two because the admin console is a second deployable with a
 * second env parse and must not require the storefront's secrets to boot — see `rest.ts`.
 *
 * canon §3: the vendor's name (Upstash) appears under adapters/ and nowhere else. Redis is the
 * FAST PATH ONLY — Postgres is always the system of record (_context.md §3); this cache holds
 * *words* (the last-good editorial body), never commerce.
 *
 * Until a real Upstash account exists the env values stay on their honest UNCONFIGURED default,
 * so `isConfigured` is false and every command throws `RedisUnavailableError`. That is not a
 * bug: `withLastGood` (last-good.ts) catches it and DEGRADES — a dead cache must never break a
 * read (FR-CMS-006).
 */

export { RedisUnavailableError } from './rest';
export type { RedisClient } from './rest';

const REST_URL = env.UPSTASH_REDIS_REST_URL;
const REST_TOKEN = env.UPSTASH_REDIS_REST_TOKEN;

/** A 2 s ceiling matches the Sanity read timeout: the cache must never out-wait the origin. */
const COMMAND_TIMEOUT_MS = 2000;

/** False on the UNCONFIGURED default — every command then throws and the caller degrades. */
export const isConfigured = isRedisConfigured({ restUrl: REST_URL, restToken: REST_TOKEN });

export const redis: RedisClient = createRedisClient({
  restUrl: REST_URL,
  restToken: REST_TOKEN,
  timeoutMs: COMMAND_TIMEOUT_MS,
});
