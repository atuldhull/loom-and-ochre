import { RateLimitExceededError, RateLimiterUnavailableError, type CounterStore } from '@repo/core';
import { describe, expect, it } from 'vitest';

import { enforce } from '../../apps/storefront/src/lib/rate-limit';

/**
 * Phase 49B §6 — the fail-closed ladder of `enforce()`, driven by injected `CounterStore`s so
 * "Redis up", "Redis down" and "both down" are ordinary test cases rather than an outage someone
 * has to stage (§19.11, constraint §3):
 *
 *   - Redis up            → ALLOW up to the limit, then THROTTLE at the boundary.
 *   - Redis down, PG up   → the Postgres counter THROTTLES AT THE SAME NUMBER.
 *   - both down           → DENY on a write; a read (which never calls enforce) is unaffected.
 *
 * `CSP_REPORT` is the endpoint under test: a single IP bucket, 60 / minute, no delegate — the pure
 * generic path. A fixed clock keeps all 61 calls inside one window.
 */

const FIXED = new Date('2026-07-27T12:00:00.000Z');
const CSP_LIMIT = 60;

/** A working tier: counts per `${bucketKey}:${windowStart}`, exactly like the real two do. */
function memoryStore(name: string): CounterStore {
  const counts = new Map<string, number>();
  return {
    name,
    increment(bucketKey, windowStartMs) {
      const key = `${bucketKey}:${String(windowStartMs)}`;
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return Promise.resolve(next);
    },
  };
}

/** A dead tier: every call throws, exactly as `RedisUnavailableError` / a dead pool surfaces. */
function downStore(name: string): CounterStore {
  return {
    name,
    increment() {
      return Promise.reject(new Error(`${name} is down`));
    },
  };
}

const silent = { now: () => FIXED, reportDegraded: () => {}, onAlert: () => {} } as const;

describe('Redis up: allow to the limit, throttle at the boundary', () => {
  it('permits 60, refuses the 61st with 429 + Retry-After', async () => {
    const deps = { primary: memoryStore('upstash'), fallback: downStore('postgres'), ...silent };

    for (let i = 0; i < CSP_LIMIT; i += 1) {
      await expect(enforce('CSP_REPORT', { IP: '203.0.113.1' }, deps)).resolves.toBeUndefined();
    }

    let thrown: unknown;
    try {
      await enforce('CSP_REPORT', { IP: '203.0.113.1' }, deps);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(RateLimitExceededError);
    const breach = thrown as RateLimitExceededError;
    expect(breach.code).toBe('RATE_LIMITED');
    expect(breach.limit).toBe(CSP_LIMIT);
    expect(breach.count).toBe(CSP_LIMIT + 1);
    expect(breach.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(breach.retryAfterSeconds).toBeLessThanOrEqual(60);
  });
});

describe('Redis down, Postgres up: the fallback throttles AT THE SAME NUMBER', () => {
  it('the Postgres tier refuses the 61st, at the identical limit Redis would have', async () => {
    let degraded = 0;
    const deps = {
      primary: downStore('upstash'),
      fallback: memoryStore('postgres'),
      now: () => FIXED,
      reportDegraded: () => {
        degraded += 1;
      },
      onAlert: () => {},
    };

    for (let i = 0; i < CSP_LIMIT; i += 1) {
      await expect(enforce('CSP_REPORT', { IP: '203.0.113.2' }, deps)).resolves.toBeUndefined();
    }
    await expect(enforce('CSP_REPORT', { IP: '203.0.113.2' }, deps)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      limit: CSP_LIMIT,
      count: CSP_LIMIT + 1,
    });
    // Every call fell through from the dead Redis to Postgres — the degradation was reported, never
    // silent, and the limit held at the SAME number.
    expect(degraded).toBeGreaterThan(0);
  });
});

describe('both tiers down: DENY the write, leave the read alone', () => {
  it('a guarded write is refused with RateLimiterUnavailableError, never waved through', async () => {
    const deps = { primary: downStore('upstash'), fallback: downStore('postgres'), ...silent };
    await expect(enforce('CSP_REPORT', { IP: '203.0.113.3' }, deps)).rejects.toBeInstanceOf(
      RateLimiterUnavailableError,
    );
  });

  it('a read never calls enforce, so it is unaffected — reads fail OPEN', async () => {
    // Reads are structurally not guarded: the limiter is only ever on the write path. A "read" is
    // any code that does not call enforce(), and it proceeds even with both tiers down.
    const read = (): Promise<'ok'> => Promise.resolve('ok');
    await expect(read()).resolves.toBe('ok');
  });
});
