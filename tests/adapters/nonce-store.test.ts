import { createNonceStore, nonceKey } from '@repo/adapter-upstash/nonce-store';
import type { RedisClient } from '@repo/adapter-upstash/rest';
import { RedisUnavailableError } from '@repo/adapter-upstash/rest';
import { describe, expect, it } from 'vitest';

/**
 * Phase 33b §2.2 — the single-use burn store. Injected fake Redis: "first burn wins", "a replay is
 * refused" and "an unreachable Redis THROWS (so verify denies)" are all ordinary cases here, no shim.
 */

/** A RedisClient whose only live method is `setNx`; the rest are never touched by the nonce store. */
function redisWithSetNx(setNx: RedisClient['setNx']): RedisClient {
  const unused = () => Promise.reject(new Error('not used by the nonce store'));
  return {
    get: () => Promise.resolve(null),
    set: unused,
    del: unused,
    incr: () => Promise.reject(new Error('not used')),
    pexpire: unused,
    setNx,
  };
}

describe('createNonceStore — single-use over SET NX EX', () => {
  it('the first burn of a nonce is BURNED, a replay is ALREADY_USED', async () => {
    const seen = new Set<string>();
    const store = createNonceStore(
      redisWithSetNx((key) => {
        if (seen.has(key)) return Promise.resolve(false);
        seen.add(key);
        return Promise.resolve(true);
      }),
    );

    expect(await store.burn('nonce-1', 300)).toBe('BURNED');
    expect(await store.burn('nonce-1', 300)).toBe('ALREADY_USED');
    expect(await store.burn('nonce-2', 300)).toBe('BURNED');
  });

  it('passes the token TTL and a namespaced key to SET NX', async () => {
    const calls: Array<[string, string, number]> = [];
    const store = createNonceStore(
      redisWithSetNx((key, value, ttl) => {
        calls.push([key, value, ttl]);
        return Promise.resolve(true);
      }),
    );
    await store.burn('abc', 300);
    expect(calls).toEqual([[nonceKey('abc'), '1', 300]]);
    expect(nonceKey('abc')).toBe('intent:nonce:abc');
  });

  it('FAILS CLOSED — an unreachable Redis throws out of burn (the caller denies)', async () => {
    const store = createNonceStore(
      redisWithSetNx(() => Promise.reject(new RedisUnavailableError('unconfigured'))),
    );
    await expect(store.burn('n', 300)).rejects.toBeInstanceOf(RedisUnavailableError);
  });
});
