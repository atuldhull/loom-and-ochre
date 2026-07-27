import 'server-only';

import type { CounterStore } from '@repo/core';

import type { RedisClient } from './rest';

/**
 * adapters/upstash/counter-store — the FAST TIER of every fail-closed rate limiter in this
 * repository, as a factory over an injected client (phase 14e §2C; re-homed by phase 30b §2.3
 * so the admin console can build one from ITS OWN env without importing `@repo/env`).
 *
 * It implements `core/spam`'s `CounterStore` port: "increment this bucket inside this window and
 * tell me the count", and nothing else. That narrow port is all any caller gets from Redis.
 *
 * Mechanism: `INCR` on a per-window key, `PEXPIRE` on the first hit so the key self-cleans.
 * Every failure surfaces as a THROW (`RedisUnavailableError` from rest.ts) — which is exactly
 * how a two-tier limiter learns to fall through to Postgres. A tier that swallowed its own
 * failure and returned a low count would wave the request through.
 */
export function createUpstashCounterStore(client: RedisClient): CounterStore {
  return {
    name: 'upstash',
    async increment(bucketKey: string, windowStartMs: number, windowMs: number): Promise<number> {
      const key = `${bucketKey}:${windowStartMs}`;
      const count = await client.incr(key);
      // Only on the first hit: re-arming the TTL on every hit would turn a fixed window into a
      // sliding one and quietly change the limit the caller specified.
      if (count === 1) await client.pexpire(key, windowMs);
      return count;
    },
  };
}
