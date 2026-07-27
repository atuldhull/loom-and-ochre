import type { CounterStore } from '@repo/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ADMIN_LIMITS,
  adminBucketKey,
  assertionLimitResetAt,
  createAdminSignInLimiter,
  FAILED_ADMIN_LOGIN_BURST_NAME,
  recoveryLockResetAt,
  SESSION_DRIFT_ALERT_NAME,
  windowStartMs,
  type AdminCounterStores,
} from '../../apps/console/src/server/rate-limit';

/**
 * Phase 30b acceptance criteria 5 and 6 — the limiter, and the fact that it FAILS CLOSED
 * (`SEC-235` … `SEC-238`).
 *
 * The single most important test in this phase is "both tiers down ⇒ DENY". It is asserted
 * three ways below: the verdict, the fact that no `ALLOW` can be produced without a count, and
 * the fact that a store which throws is never mistaken for permission.
 */

/** An in-memory fixed-window counter, standing in for Redis or for Postgres. */
function fakeStore(name: string): CounterStore & { down: boolean; keys: () => string[] } {
  const counts = new Map<string, number>();
  const store = {
    name,
    down: false,
    keys: () => [...counts.keys()],
    increment(bucketKey: string, windowStartMsValue: number): Promise<number> {
      if (store.down) return Promise.reject(new Error(`${name} unreachable`));
      const key = `${bucketKey}:${String(windowStartMsValue)}`;
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return Promise.resolve(next);
    },
  };
  return store;
}

const FIXED_NOW = Date.parse('2026-07-21T10:07:00.000Z');

function limiterOn(
  primary: CounterStore,
  fallback: CounterStore,
  now: () => number = () => FIXED_NOW,
) {
  const stores: AdminCounterStores = { primary, fallback, now };
  return createAdminSignInLimiter(stores);
}

describe('the fast path: Redis up', () => {
  it('given Redis answers, when a start is checked, then it ALLOWs and Postgres is never touched', async () => {
    const redis = fakeStore('upstash');
    const postgres = fakeStore('postgres');
    const limiter = limiterOn(redis, postgres);

    await expect(limiter.check('START_PER_IP', '203.0.113.7')).resolves.toBe('ALLOW');
    expect(postgres.keys()).toEqual([]);
    expect(redis.keys()).toHaveLength(1);
  });
});

describe('Redis down ⇒ the Postgres counter takes over (SEC-238, first half)', () => {
  it('given Redis throws, when a start is checked, then Postgres holds the count and the verdict is still enforced', async () => {
    const redis = fakeStore('upstash');
    redis.down = true;
    const postgres = fakeStore('postgres');
    const limiter = limiterOn(redis, postgres);

    for (let attempt = 1; attempt <= ADMIN_LIMITS.START_PER_IP.limit; attempt += 1) {
      await expect(limiter.check('START_PER_IP', '203.0.113.7')).resolves.toBe('ALLOW');
    }
    // The 6th, counted entirely in Postgres.
    await expect(limiter.check('START_PER_IP', '203.0.113.7')).resolves.toBe('DENY');
    expect(postgres.keys()).toHaveLength(1);
  });
});

describe('BOTH tiers down ⇒ DENY (SEC-238 — the test this section exists for)', () => {
  const buckets = ['START_PER_IP', 'START_PER_SUB', 'REJECTED_COMPLETION_PER_IP'] as const;

  for (const bucket of buckets) {
    it(`given Redis and Postgres are both unreachable, when ${bucket} is checked, then the verdict is DENY`, async () => {
      const redis = fakeStore('upstash');
      const postgres = fakeStore('postgres');
      redis.down = true;
      postgres.down = true;

      await expect(limiterOn(redis, postgres).check(bucket, 'anything')).resolves.toBe('DENY');
    });
  }

  it('given both tiers are down on the FIRST ever call, then it denies — an empty counter is not permission', async () => {
    const redis = fakeStore('upstash');
    const postgres = fakeStore('postgres');
    redis.down = true;
    postgres.down = true;
    const limiter = limiterOn(redis, postgres);

    await expect(limiter.check('START_PER_IP', '198.51.100.1')).resolves.toBe('DENY');
  });

  it('given a store that resolves with something that is not a usable count, then it denies', async () => {
    const broken: CounterStore = {
      name: 'broken',
      increment: () => Promise.resolve(Number.NaN),
    };
    const limiter = limiterOn(broken, fakeStore('postgres'));

    await expect(limiter.check('START_PER_IP', '198.51.100.2')).resolves.toBe('DENY');
  });
});

describe('the limits themselves (SEC-235, via phase 30b §1.1 D)', () => {
  it('given one IP, when the 6th start lands inside 15 minutes, then the 5th ALLOWs and the 6th DENIEs', async () => {
    const limiter = limiterOn(fakeStore('upstash'), fakeStore('postgres'));
    const verdicts: string[] = [];
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      verdicts.push(await limiter.check('START_PER_IP', '203.0.113.9'));
    }
    expect(verdicts).toEqual(['ALLOW', 'ALLOW', 'ALLOW', 'ALLOW', 'ALLOW', 'DENY']);
  });

  it('given one Google sub, when the 11th start lands inside an hour, then the 11th DENIEs', async () => {
    const limiter = limiterOn(fakeStore('upstash'), fakeStore('postgres'));
    const sub = '104729384756102938475';
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      await expect(limiter.check('START_PER_SUB', sub)).resolves.toBe('ALLOW');
    }
    await expect(limiter.check('START_PER_SUB', sub)).resolves.toBe('DENY');
  });

  it('given one IP, when the 4th rejected completion lands inside an hour, then the 4th DENIEs', async () => {
    const limiter = limiterOn(fakeStore('upstash'), fakeStore('postgres'));
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await expect(limiter.check('REJECTED_COMPLETION_PER_IP', '203.0.113.4')).resolves.toBe(
        'ALLOW',
      );
    }
    await expect(limiter.check('REJECTED_COMPLETION_PER_IP', '203.0.113.4')).resolves.toBe('DENY');
  });

  /** Phase 31c AC 7 / `SEC-ADM-04`: 5 passkey assertions / 5 min / ACCOUNT. */
  it('given one account, when the 6th passkey assertion lands inside 5 minutes, then the 6th DENIEs', async () => {
    const limiter = limiterOn(fakeStore('upstash'), fakeStore('postgres'));
    const account = '00000000-0000-4000-8000-000000000001';
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await expect(limiter.check('ASSERTION_PER_ACCOUNT', account)).resolves.toBe('ALLOW');
    }
    await expect(limiter.check('ASSERTION_PER_ACCOUNT', account)).resolves.toBe('DENY');

    expect(ADMIN_LIMITS.ASSERTION_PER_ACCOUNT).toStrictEqual({ limit: 5, windowMs: 300_000 });
  });

  it('given both tiers down, when a passkey assertion is checked, then it FAILS CLOSED', async () => {
    const redis = fakeStore('upstash');
    const postgres = fakeStore('postgres');
    redis.down = true;
    postgres.down = true;

    await expect(limiterOn(redis, postgres).check('ASSERTION_PER_ACCOUNT', 'anyone')).resolves.toBe(
      'DENY',
    );
  });

  it('given a clock inside a window, when the reset instant is computed, then it is the window end', () => {
    // The number behind "Too many attempts. Try again after 14:20." — arithmetic over the fixed
    // window, so the copy states a time that is actually true rather than a comforting guess.
    const reset = assertionLimitResetAt(FIXED_NOW);
    expect(reset.getTime() % 300_000).toBe(0);
    expect(reset.getTime()).toBeGreaterThan(FIXED_NOW);
    expect(reset.getTime() - FIXED_NOW).toBeLessThanOrEqual(300_000);
  });
});

describe('window mechanics and bucket isolation', () => {
  it('given the window rolls, when the next call lands in a fresh window, then the count starts again', async () => {
    let now = FIXED_NOW;
    const limiter = limiterOn(fakeStore('upstash'), fakeStore('postgres'), () => now);
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await limiter.check('START_PER_IP', '203.0.113.9');
    }
    await expect(limiter.check('START_PER_IP', '203.0.113.9')).resolves.toBe('DENY');

    now = FIXED_NOW + ADMIN_LIMITS.START_PER_IP.windowMs * 2;
    await expect(limiter.check('START_PER_IP', '203.0.113.9')).resolves.toBe('ALLOW');
  });

  it('given two different IPs, when both knock, then they do not share a bucket', async () => {
    const limiter = limiterOn(fakeStore('upstash'), fakeStore('postgres'));
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await limiter.check('START_PER_IP', '203.0.113.9');
    }
    await expect(limiter.check('START_PER_IP', '203.0.113.9')).resolves.toBe('DENY');
    await expect(limiter.check('START_PER_IP', '198.51.100.9')).resolves.toBe('ALLOW');
  });

  it('given the same key in two different buckets, then the buckets do not share a counter', async () => {
    const limiter = limiterOn(fakeStore('upstash'), fakeStore('postgres'));
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await limiter.check('START_PER_IP', '203.0.113.9');
    }
    await expect(limiter.check('START_PER_IP', '203.0.113.9')).resolves.toBe('DENY');
    await expect(limiter.check('REJECTED_COMPLETION_PER_IP', '203.0.113.9')).resolves.toBe('ALLOW');
  });

  it('given a fixed window, when the start instant is computed, then it is the clock floored to the window', () => {
    expect(windowStartMs(FIXED_NOW, 15 * 60 * 1000)).toBe(Date.parse('2026-07-21T10:00:00.000Z'));
    expect(windowStartMs(FIXED_NOW, 60 * 60 * 1000)).toBe(Date.parse('2026-07-21T10:00:00.000Z'));
  });

  it('given a bucket and a key, when the bucket key is built, then it is namespaced to the admin sign-in', () => {
    expect(adminBucketKey('START_PER_IP', '203.0.113.9')).toBe(
      'admin:signin:START_PER_IP:203.0.113.9',
    );
  });
});

describe('FAILED_ADMIN_LOGIN_BURST is a counter and nothing else (SEC-239; the alert is phase 33)', () => {
  it('given repeated denials, when the burst is recorded, then it returns a rising count', async () => {
    const limiter = limiterOn(fakeStore('upstash'), fakeStore('postgres'));
    await expect(limiter.recordFailedAdminLoginBurst('203.0.113.9')).resolves.toBe(1);
    await expect(limiter.recordFailedAdminLoginBurst('203.0.113.9')).resolves.toBe(2);
  });

  it('given a burst is recorded, then it counts under SEC-239 own name, not a limit bucket', async () => {
    const redis = fakeStore('upstash');
    await limiterOn(redis, fakeStore('postgres')).recordFailedAdminLoginBurst('203.0.113.9');

    expect(redis.keys()).toHaveLength(1);
    expect(redis.keys()[0]).toContain(adminBucketKey(FAILED_ADMIN_LOGIN_BURST_NAME, '203.0.113.9'));
    expect(redis.keys()[0]).not.toContain('REJECTED_COMPLETION_PER_IP');
  });

  it('given both tiers down, when the burst is recorded, then it returns null and does NOT throw', async () => {
    const redis = fakeStore('upstash');
    const postgres = fakeStore('postgres');
    redis.down = true;
    postgres.down = true;

    await expect(
      limiterOn(redis, postgres).recordFailedAdminLoginBurst('203.0.113.9'),
    ).resolves.toBeNull();
  });
});

describe('SEC-232 drift alerts: one per session per hour, on phase 30 own limiter (phase 31b §2.1)', () => {
  it('given the first drift in the window, when it is recorded, then the alert is written', async () => {
    const limiter = limiterOn(fakeStore('upstash'), fakeStore('postgres'));
    await expect(limiter.shouldWriteSessionDriftAlert('session-1')).resolves.toBe(true);
  });

  it('given a second drift in the same hour, when it is recorded, then no second alert is written', async () => {
    const limiter = limiterOn(fakeStore('upstash'), fakeStore('postgres'));
    await limiter.shouldWriteSessionDriftAlert('session-1');
    await expect(limiter.shouldWriteSessionDriftAlert('session-1')).resolves.toBe(false);
  });

  it('given a different session, when it drifts in the same hour, then it gets its own alert', async () => {
    const limiter = limiterOn(fakeStore('upstash'), fakeStore('postgres'));
    await limiter.shouldWriteSessionDriftAlert('session-1');
    await expect(limiter.shouldWriteSessionDriftAlert('session-2')).resolves.toBe(true);
  });

  it('given a drift alert, when it is counted, then it uses its own namespace, not a sign-in bucket', async () => {
    const redis = fakeStore('upstash');
    await limiterOn(redis, fakeStore('postgres')).shouldWriteSessionDriftAlert('session-1');

    expect(redis.keys()[0]).toContain(adminBucketKey(SESSION_DRIFT_ALERT_NAME, 'session-1'));
  });

  it('given BOTH tiers down, when a drift is recorded, then no alert is written — an alert we cannot count is an alert we do not send', async () => {
    const redis = fakeStore('upstash');
    const postgres = fakeStore('postgres');
    redis.down = true;
    postgres.down = true;

    await expect(
      limiterOn(redis, postgres).shouldWriteSessionDriftAlert('session-1'),
    ).resolves.toBe(false);
  });
});

/**
 * The exported entry points phase 30e will call. The real store module opens a database pool and
 * an Upstash client at import time, so it is mocked here — which is also how the "we could not
 * even build the stores" branch is reached.
 */
describe('checkAdminSignInLimit — the bound entry point', () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.doUnmock('../../apps/console/src/server/rate-limit-stores');
  });

  it('given working stores, when checked, then it ALLOWs until the limit and DENIEs after', async () => {
    vi.doMock('../../apps/console/src/server/rate-limit-stores', () => ({
      adminCounterStores: { primary: fakeStore('upstash'), fallback: fakeStore('postgres') },
    }));
    const { checkAdminSignInLimit, recordFailedAdminLoginBurst, shouldWriteSessionDriftAlert } =
      await import('../../apps/console/src/server/rate-limit');

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await expect(checkAdminSignInLimit('START_PER_IP', '203.0.113.20')).resolves.toBe('ALLOW');
    }
    await expect(checkAdminSignInLimit('START_PER_IP', '203.0.113.20')).resolves.toBe('DENY');
    await expect(recordFailedAdminLoginBurst('203.0.113.20')).resolves.toBe(1);
    await expect(shouldWriteSessionDriftAlert('session-bound')).resolves.toBe(true);
  });

  it('given the store module itself cannot be built, when checked, then it DENIEs and the burst counter returns null', async () => {
    vi.doMock('../../apps/console/src/server/rate-limit-stores', () => {
      throw new Error('DATABASE_URL is missing');
    });
    const { checkAdminSignInLimit, recordFailedAdminLoginBurst, shouldWriteSessionDriftAlert } =
      await import('../../apps/console/src/server/rate-limit');

    await expect(checkAdminSignInLimit('START_PER_IP', '203.0.113.21')).resolves.toBe('DENY');
    await expect(recordFailedAdminLoginBurst('203.0.113.21')).resolves.toBeNull();
    await expect(shouldWriteSessionDriftAlert('session-bound')).resolves.toBe(false);
  });

  /**
   * `SEC-ADM-04`'s recovery bucket, on the SAME bound entry point — and it is the one that must
   * never be mistaken for permission, because it guards the last way into the shop.
   */
  it('given the store module cannot be built, when a recovery attempt is checked, then it is LOCKED — never ALLOW', async () => {
    vi.doMock('../../apps/console/src/server/rate-limit-stores', () => {
      throw new Error('UPSTASH_REDIS_REST_URL is missing');
    });
    const { checkRecoveryRedemptionLimit } =
      await import('../../apps/console/src/server/rate-limit');

    await expect(checkRecoveryRedemptionLimit('admin-1')).resolves.toBe('LOCKED');
  });
});

/**
 * `SEC-ADM-04` / phase 31d AC-3 — **three recovery attempts an hour, then a 24 h lock**.
 *
 * The lock is a SECOND BUCKET, not a flag, so there is nothing to clear and nothing that can be
 * left set; and the verdict that trips it is reported exactly once per window, because the alert
 * row is written from it.
 */
describe('the recovery bucket (SEC-ADM-04, phase 31d AC-3)', () => {
  it('given four attempts in an hour, then the first three ALLOW, the fourth is JUST_LOCKED and the fifth is LOCKED', async () => {
    const limiter = limiterOn(fakeStore('upstash'), fakeStore('postgres'));
    const verdicts: string[] = [];
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      verdicts.push(await limiter.checkRecoveryRedemption('admin-7'));
    }

    expect(verdicts).toStrictEqual(['ALLOW', 'ALLOW', 'ALLOW', 'JUST_LOCKED', 'LOCKED']);
    // Exactly ONE `JUST_LOCKED` per window is what keeps the alert queue to one row.
    expect(verdicts.filter((verdict) => verdict === 'JUST_LOCKED')).toHaveLength(1);
  });

  it('given both tiers are down, when a recovery attempt is checked, then it is LOCKED — fail closed', async () => {
    const redis = fakeStore('upstash');
    const postgres = fakeStore('postgres');
    redis.down = true;
    postgres.down = true;

    await expect(limiterOn(redis, postgres).checkRecoveryRedemption('admin-8')).resolves.toBe(
      'LOCKED',
    );
  });

  it('given the HOURLY counter answers with something that is not a count, then it is LOCKED', async () => {
    const broken: CounterStore = { name: 'broken', increment: () => Promise.resolve(Number.NaN) };
    await expect(
      limiterOn(broken, fakeStore('postgres')).checkRecoveryRedemption('admin-9'),
    ).resolves.toBe('LOCKED');
  });

  it('given the DAILY counter alone answers with something that is not a count, then it is still LOCKED', async () => {
    // Only the 24 h bucket is broken, so the hourly answer is a perfectly good `1` — and the
    // verdict must STILL be `LOCKED`, because half a count is not permission either.
    const dailyKey = adminBucketKey('RECOVERY_LOCK_PER_ACCOUNT', 'admin-10');
    const partly: CounterStore = {
      name: 'partly-broken',
      increment: (bucketKey: string) => Promise.resolve(bucketKey === dailyKey ? Number.NaN : 1),
    };

    await expect(
      limiterOn(partly, fakeStore('postgres')).checkRecoveryRedemption('admin-10'),
    ).resolves.toBe('LOCKED');
  });

  it('given the two buckets, when they are read, then they are 3 per hour and 3 per 24 h (SEC-ADM-04, not §24.5.2(b))', () => {
    expect(ADMIN_LIMITS.RECOVERY_PER_ACCOUNT).toStrictEqual({ limit: 3, windowMs: 60 * 60 * 1000 });
    expect(ADMIN_LIMITS.RECOVERY_LOCK_PER_ACCOUNT).toStrictEqual({
      limit: 3,
      windowMs: 24 * 60 * 60 * 1000,
    });
  });

  it('given a lock, when the window end is asked for, then it is the end of the fixed 24 h window', () => {
    const resetAt = recoveryLockResetAt(FIXED_NOW);
    const window = ADMIN_LIMITS.RECOVERY_LOCK_PER_ACCOUNT;
    expect(resetAt.getTime()).toBe(windowStartMs(FIXED_NOW, window.windowMs) + window.windowMs);
    expect(resetAt.getTime()).toBeGreaterThan(FIXED_NOW);
  });
});

describe('the limiter returns a verdict and nothing else (SEC-236)', () => {
  it('given any outcome, then it is exactly the string ALLOW or DENY — never a count, never a Retry-After', async () => {
    const limiter = limiterOn(fakeStore('upstash'), fakeStore('postgres'));
    const allowed = await limiter.check('START_PER_IP', '203.0.113.30');
    expect(['ALLOW', 'DENY']).toContain(allowed);
    expect(typeof allowed).toBe('string');
  });
});
