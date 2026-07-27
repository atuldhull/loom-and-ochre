import 'server-only';

import type { ContentResult } from '@repo/core';
import { redis, type RedisClient } from '@repo/adapter-upstash/client';

import { reportContentOutage } from './report';

/**
 * adapters/sanity/last-good — the cache that keeps the shop selling when Sanity is down
 * (phase 12B §2.3, FR-CMS-006, canon §13.9 DEGRADED).
 *
 * `withLastGood` NEVER throws — not on a 5xx, not on a timeout, not on invalid JSON, not on a
 * boundary violation, not when Redis itself is unreachable. A thrown error here would become a
 * 500 on the storefront, which is exactly the failure this phase exists to prevent. The four
 * failure paths all resolve to a `ContentResult`:
 *
 *   success                     → write-through Redis (NO TTL), { data, degraded: false }
 *   fetch / timeout / invalid   → read last-good → { data, degraded: true } (warm)
 *                                                 → { data: null, degraded: true } (cold)
 *   Redis itself down           → { data: null, degraded: true }
 *
 * Every failure is reported at most once per key per 5 minutes (`reportContentOutage`).
 */
export type { ContentResult };

/**
 * The ONE Redis-key function, exported and pure. Both the reader here and phase 12C's webhook
 * import it, so a publish always clears the exact key a read wrote — two hand-written key
 * strings would drift, and a drifted key means a page frozen for ever with no error anywhere.
 * One function, one place (§2.3).
 *
 * `kind` is the document kind (`PAGE`, `JOURNAL_POST`, `HOME_MODULE_LIST`, …); `id` is the
 * slug, our uuid, or `all` for a list. The returned string is the literal Redis key.
 */
export function lastGoodKey(kind: string, id: string): string {
  return `content:last-good:${kind}:${id}`;
}

/**
 * Wrap a live content read with the last-good cache. `key` is the full Redis key from
 * `lastGoodKey`. `fetcher` performs the live Sanity read and mapping and may throw for any
 * reason — that throw is the outage signal, caught here and turned into a degraded result.
 * `client` is injectable for tests; production passes the real Redis.
 */
export async function withLastGood<T>(
  key: string,
  fetcher: () => Promise<T | null>,
  client: RedisClient = redis,
): Promise<ContentResult<T>> {
  let data: T | null;
  try {
    data = await fetcher();
  } catch (fetchError) {
    reportContentOutage(key, fetchError);
    return readLastGood<T>(key, client);
  }

  // Live read succeeded — write it through as the new last-good. A dead cache on WRITE must
  // not fail the read: a degraded write-through still returns the fresh data, degraded: false.
  try {
    await client.set(key, JSON.stringify(data));
  } catch (cacheWriteError) {
    reportContentOutage(key, cacheWriteError);
  }
  return { data, degraded: false };
}

/** The degraded read: last-good if warm, `null` if cold or if Redis itself is unreachable. */
async function readLastGood<T>(key: string, client: RedisClient): Promise<ContentResult<T>> {
  try {
    const cached = await client.get(key);
    if (cached !== null) {
      return { data: JSON.parse(cached) as T, degraded: true };
    }
  } catch {
    // Redis itself is down on READ — fall through to a cold degraded result. NEVER throw.
  }
  return { data: null, degraded: true };
}
