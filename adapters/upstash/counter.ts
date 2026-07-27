import 'server-only';

import type { CounterStore } from '@repo/core';

import { redis } from './client';
import { createUpstashCounterStore } from './counter-store';

/**
 * adapters/upstash/counter — the STOREFRONT's fast-tier counter (phase 14e §2C): the factory in
 * `./counter-store.ts` bound to the env-configured client in `./client.ts`.
 *
 * Deliberately NOT `adapters/upstash/rate-limit.ts`. That module is phase 12C's WEBHOOK limiter
 * and it FAILS OPEN by decision ("a dead cache does not become an outage on the write path",
 * where the webhook's real defence is its signature). The counter path must FAIL CLOSED: a
 * public, unauthenticated write is guarded by the counter and by nothing else, so an unreachable
 * Redis has to be visible to the caller, not smoothed over. The two limiters want opposite
 * failure modes on purpose; merging them would silently give one the other's posture.
 *
 * Phase 30b moved the factory into `./counter-store.ts` so `apps/console` can build the same
 * store from its own env parse without importing `@repo/env`. The behaviour is unchanged.
 */

export { createUpstashCounterStore } from './counter-store';

/** The default instance on the real, env-configured Redis client. */
export const upstashCounterStore: CounterStore = createUpstashCounterStore(redis);
