import 'server-only';

import { redis, RedisUnavailableError, type RedisClient } from './client';

/**
 * adapters/upstash/rate-limit — a fixed-window rate limiter (phase 12B §1.2).
 *
 * Built here because phase 12C's Sanity webhook needs it, and FR-CMS-006's last-good cache
 * already brought the Upstash client into being. Fixed-window is the boring, obvious choice:
 * one `INCR` on a per-window key, `PEXPIRE` on first hit, allow while the count is within the
 * limit. No sliding-window Lua, no token bucket — a webhook does not need them.
 *
 * FAIL-OPEN by decision: if Redis is unreachable the limiter ALLOWS the request. A dead cache
 * must not wedge the write path any more than it may break a read (§2.3). Callers that need a
 * hard limit must not lean on this alone; a webhook's real defence is its signature (12C).
 */

export type RateLimitResult = {
  readonly allowed: boolean;
  /** Requests seen in the current window. `0` when the limiter failed open on a dead cache. */
  readonly count: number;
  /** True when Redis was unreachable and the request was allowed by the fail-open rule. */
  readonly degraded: boolean;
};

export type RateLimitOptions = {
  /** Max requests permitted per window. */
  readonly limit: number;
  /** Window length in milliseconds. */
  readonly windowMs: number;
  /** Injected Redis client — defaults to the real one; tests pass a fake. */
  readonly client?: RedisClient;
};

/**
 * `identifier` is the caller's own bucket key (e.g. an IP or a route name). The window is
 * derived from the wall clock so every caller in the same window shares one counter.
 */
export async function fixedWindowRateLimit(
  identifier: string,
  { limit, windowMs, client = redis }: RateLimitOptions,
): Promise<RateLimitResult> {
  const windowIndex = Math.floor(Date.now() / windowMs);
  const key = `ratelimit:${identifier}:${windowIndex}`;

  try {
    const count = await client.incr(key);
    // Set the expiry only on the first hit of the window, so the key self-cleans.
    if (count === 1) await client.pexpire(key, windowMs);
    return { allowed: count <= limit, count, degraded: false };
  } catch (error) {
    if (error instanceof RedisUnavailableError) {
      // Fail open: a dead cache does not become an outage on the write path.
      return { allowed: true, count: 0, degraded: true };
    }
    throw error;
  }
}
