import { nodeCryptoHash } from '@repo/adapter-local/node-crypto';
import {
  createRateLimiter,
  ENQUIRY_IP_WINDOW,
  RateLimitExceededError,
  RateLimiterUnavailableError,
  type CounterStore,
} from '@repo/core';
import { dbUnpooled, pools } from '@repo/db';
import type { Tx } from '@repo/db/human-codes';
import {
  createRateLimitCounterStore,
  type Executor,
} from '@repo/db/repositories/rate-limit-counter';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Phase 14e §6 — the fail-closed limiter against a REAL Postgres.
 *
 * §19.11.1: "if Redis is unreachable, we fall back to a Postgres counter; if both are down,
 * writes on the guarded endpoints are refused, not waved through." Both halves are proven here,
 * not asserted in a comment. Each test runs inside a rolled-back transaction (the repo's
 * `Executor` seam), so nothing is committed and the specs are parallel-safe.
 */

class Rollback extends Error {}

async function inRollbackTx(fn: (tx: Tx) => Promise<void>) {
  try {
    await dbUnpooled.transaction(async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

/** A Redis tier that is DOWN — every call rejects, exactly as `RedisUnavailableError` does. */
const deadRedis: CounterStore = {
  name: 'upstash',
  increment: () => Promise.reject(new Error('Redis unavailable: unconfigured')),
};

const NOW = new Date('2026-07-20T12:34:56.000Z');

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('the Postgres counter tier (§2C)', () => {
  it('given repeated increments on one bucket and window, then the count rises by exactly one each time', async () => {
    await inRollbackTx(async (tx) => {
      const store = createRateLimitCounterStore(tx);
      const key = `spam:test:${Math.random()}`;
      const start = NOW.getTime();
      expect(await store.increment(key, start, 3600_000)).toBe(1);
      expect(await store.increment(key, start, 3600_000)).toBe(2);
      expect(await store.increment(key, start, 3600_000)).toBe(3);
      // A different window is a different row and starts again.
      expect(await store.increment(key, start + 3600_000, 3600_000)).toBe(1);
    });
  });

  it('given a written counter, then the row holds the bucket key and no address in plaintext', async () => {
    await inRollbackTx(async (tx) => {
      const store = createRateLimitCounterStore(tx);
      const fingerprint = nodeCryptoHash.sha256Hex('meera@example.com');
      const key = `spam:enquiry.create:email:${fingerprint}`;
      await store.increment(key, NOW.getTime(), 86_400_000);
      const result = await tx.execute(
        sql`SELECT "bucketKey", "count" FROM "RateLimitCounter" WHERE "bucketKey" = ${key}`,
      );
      const rows = result.rows as { bucketKey: string; count: number | string }[];
      expect(rows).toHaveLength(1);
      expect(rows[0]?.bucketKey).toBe(key);
      expect(rows[0]?.bucketKey).not.toContain('@');
      expect(Number(rows[0]?.count)).toBe(1);
    });
  });

  it('given Redis DOWN, then the Postgres counter still enforces 3 / IP / hour (§5 AC 6)', async () => {
    await inRollbackTx(async (tx) => {
      const degradations: string[] = [];
      const limiter = createRateLimiter({
        hash: nodeCryptoHash,
        primary: deadRedis,
        fallback: createRateLimitCounterStore(tx),
        reportBreach: () => undefined,
        reportDegraded: (detail) => degradations.push(detail),
      });
      const ip = `203.0.113.${Math.floor(Math.random() * 250) + 1}-${Date.now()}`;

      for (let attempt = 1; attempt <= ENQUIRY_IP_WINDOW.limit; attempt += 1) {
        const allowance = await limiter.check({ ip, email: `a${attempt}@example.com`, now: NOW });
        expect(allowance.ipCount).toBe(attempt);
        expect(allowance.tier).toBe('postgres');
      }

      const refusal = await limiter
        .check({ ip, email: 'a4@example.com', now: NOW })
        .catch((error: unknown) => error);
      expect(refusal).toBeInstanceOf(RateLimitExceededError);
      expect((refusal as RateLimitExceededError).scope).toBe('IP');
      expect(degradations.length).toBeGreaterThan(0);
    });
  });

  it('given Redis AND Postgres down, then the limiter REFUSES — it never returns allowed (§5 AC 6)', async () => {
    // A store pointed at an executor whose statements throw is the honest stand-in for a dead
    // database: `pnpm vitest` cannot stop the container out from under the other specs.
    const brokenExecutor = {
      execute: () =>
        Promise.reject(new Error('terminating connection due to administrator command')),
    };
    const limiter = createRateLimiter({
      hash: nodeCryptoHash,
      primary: deadRedis,
      fallback: createRateLimitCounterStore(brokenExecutor as unknown as Executor),
      reportBreach: () => undefined,
      reportDegraded: () => undefined,
    });
    const outcome = await limiter
      .check({ ip: '203.0.113.9', email: 'a@example.com', now: NOW })
      .catch((error: unknown) => error);
    expect(outcome).toBeInstanceOf(RateLimiterUnavailableError);
    expect((outcome as RateLimiterUnavailableError).code).toBe('RATE_LIMITER_UNAVAILABLE');
  });

  it('given an upsert that somehow returns no row, then it throws rather than reporting a low count', async () => {
    const emptyExecutor = { execute: () => Promise.resolve({ rows: [] }) };
    const store = createRateLimitCounterStore(emptyExecutor as unknown as Executor);
    await expect(store.increment('spam:test:none', NOW.getTime(), 3600_000)).rejects.toThrow(
      'RateLimitCounter upsert returned no row',
    );
  });
});
