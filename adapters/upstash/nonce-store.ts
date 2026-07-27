import 'server-only';

import type { NoncePort } from '@repo/core/authz';

import type { RedisClient } from './rest';

/**
 * adapters/upstash/nonce-store — the SINGLE-USE burn store behind phase 33b's price-intent token
 * (§24.4.4/5). canon §3: the vendor's name stays under `adapters/`; `core/authz` describes the
 * `NoncePort` shape and never learns it is Redis.
 *
 * `SET key value NX EX ttl` IS the single-use gate, in one atomic command: the first `burn` of a
 * nonce creates the key and reports `BURNED`; a replay finds it already there and reports
 * `ALREADY_USED`. The key expires with the token, so a spent nonce is not remembered forever.
 *
 * **It FAILS CLOSED, and that is the whole point.** A throw — Redis unreachable, or the honest
 * `unconfigured` default — PROPAGATES out of `burn`; `core/authz`'s `verify` catches it and returns
 * `STORE_UNAVAILABLE`, which 33c treats as a refusal. There is NO Postgres fallback here (unlike the
 * rate limiter): a nonce we cannot check for single-use is a price change we do not allow. (Contrast
 * 33f's lockdown READ, which must NOT fail closed — the opposite question, the opposite safe answer.)
 */

/** `intent:nonce:<nonce>` — its own namespace, so a nonce can never collide with a rate counter. */
export function nonceKey(nonce: string): string {
  return `intent:nonce:${nonce}`;
}

export function createNonceStore(client: RedisClient): NoncePort {
  return {
    async burn(nonce, ttlSeconds) {
      const created = await client.setNx(nonceKey(nonce), '1', ttlSeconds);
      return created ? 'BURNED' : 'ALREADY_USED';
    },
  };
}
