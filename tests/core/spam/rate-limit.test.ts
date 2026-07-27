import { nodeCryptoHash } from '@repo/adapter-local/node-crypto';
import {
  createRateLimiter,
  emailBucketKey,
  emailFingerprint,
  ENQUIRY_ACTION,
  ENQUIRY_EMAIL_WINDOW,
  ENQUIRY_IP_WINDOW,
  ENQUIRY_SHARED_IP_WINDOW,
  ipBucketKey,
  ipWindowFor,
  normalizeEmail,
  RateLimitExceededError,
  RateLimiterUnavailableError,
  retryAfterSeconds,
  UNKNOWN_IP,
  windowStartMs,
  type CounterStore,
  type RateLimitBreachAudit,
} from '@repo/core';
import { beforeEach, describe, expect, it } from 'vitest';

/**
 * Phase 14e §6 — `core/spam/rate-limit`. The windows are §19.11.1's (3 / IP / hour,
 * 5 / email / day), NOT FLOW-12's (3 / email / h, 10 / IP / h) — §19.11.1 is the named
 * authority for limits. Flagged to the Lead PM.
 *
 * The counter tiers are in-memory fakes here; `tests/db/repositories/rate-limit-counter.test.ts`
 * proves the real Postgres tier and the Redis-down / both-down paths against a real database.
 */

const NOW = new Date('2026-07-20T12:34:56.000Z');

/** An in-memory `CounterStore` that can be told to start failing. */
function fakeStore(
  name: string,
): CounterStore & { fail: (reason: string | null) => void; keys: Map<string, number> } {
  const keys = new Map<string, number>();
  let failure: string | null = null;
  return {
    name,
    keys,
    fail: (reason) => {
      failure = reason;
    },
    increment(bucketKey, windowStartMsValue) {
      if (failure !== null) return Promise.reject(new Error(failure));
      const key = `${bucketKey}:${windowStartMsValue}`;
      const next = (keys.get(key) ?? 0) + 1;
      keys.set(key, next);
      return Promise.resolve(next);
    },
  };
}

let primary: ReturnType<typeof fakeStore>;
let fallback: ReturnType<typeof fakeStore>;
let breaches: RateLimitBreachAudit[];
let degraded: string[];
let sharedReports: string[];

function limiter() {
  return createRateLimiter({
    hash: nodeCryptoHash,
    primary,
    fallback,
    reportBreach: (record) => breaches.push(record),
    reportDegraded: (detail) => degraded.push(detail),
    reportSharedBucket: (detail) => sharedReports.push(detail),
  });
}

beforeEach(() => {
  primary = fakeStore('upstash');
  fallback = fakeStore('postgres');
  breaches = [];
  degraded = [];
  sharedReports = [];
});

/**
 * Phase 14f AC 5 — THE SHARED BUCKET, AND THE OUTAGE IT MUST NOT BECOME.
 *
 * When no trusted proxy vouches for an address every visitor collapses into `UNKNOWN_IP`. That
 * is the safe direction for SECURITY (nobody gets a private bucket by typing a header) and the
 * dangerous direction for AVAILABILITY: on the per-visitor window, the third submission of the
 * hour would lock the contact form for the entire internet. These tests pin the resolution.
 */
describe('the shared UNKNOWN_IP bucket (14f AC 5)', () => {
  it('given the constants, then the shared window is far wider than one visitor can ever spend', () => {
    // THE LOAD-BEARING INVARIANT. One visitor's whole daily email budget must fit inside the
    // shared hourly ceiling with room to spare — otherwise one person locks out everyone.
    expect(ENQUIRY_SHARED_IP_WINDOW.limit).toBeGreaterThan(ENQUIRY_EMAIL_WINDOW.limit * 2);
    expect(ENQUIRY_SHARED_IP_WINDOW.limit).toBeGreaterThan(ENQUIRY_IP_WINDOW.limit);
    // ...and still BOUNDED. A shared bucket with no ceiling is the defect we just removed.
    expect(Number.isFinite(ENQUIRY_SHARED_IP_WINDOW.limit)).toBe(true);
    expect(ENQUIRY_SHARED_IP_WINDOW.windowMs).toBe(ENQUIRY_IP_WINDOW.windowMs);
  });

  it('given an identified IP, then it gets the TIGHT window; given the shared one, the wide window', () => {
    expect(ipWindowFor('203.0.113.9')).toEqual(ENQUIRY_IP_WINDOW);
    expect(ipWindowFor(UNKNOWN_IP)).toEqual(ENQUIRY_SHARED_IP_WINDOW);
  });

  it('given the shared bucket, then it is still BOUNDED — an anonymous flood is refused', async () => {
    const check = limiter();
    for (let attempt = 1; attempt <= ENQUIRY_SHARED_IP_WINDOW.limit; attempt += 1) {
      await expect(
        check.check({ ip: UNKNOWN_IP, email: `flood${attempt}@example.com`, now: NOW }),
      ).resolves.toMatchObject({ ipCount: attempt });
    }
    const refusal = await check
      .check({ ip: UNKNOWN_IP, email: 'flood-over@example.com', now: NOW })
      .catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(RateLimitExceededError);
    // Reported under its OWN scope, so a log reader can tell the degraded mode from the normal one.
    expect((refusal as RateLimitExceededError).scope).toBe('SHARED_IP');
    expect((refusal as RateLimitExceededError).limit).toBe(ENQUIRY_SHARED_IP_WINDOW.limit);
  });

  it('given one visitor spending their whole email budget, then strangers are still served', async () => {
    const check = limiter();
    // The most one address can contribute to the shared bucket, ever, in a day.
    for (let attempt = 1; attempt <= ENQUIRY_EMAIL_WINDOW.limit; attempt += 1) {
      await check.check({ ip: UNKNOWN_IP, email: 'noisy@example.com', now: NOW });
    }
    await expect(
      check.check({ ip: UNKNOWN_IP, email: 'noisy@example.com', now: NOW }),
    ).rejects.toBeInstanceOf(RateLimitExceededError);

    // Everybody else still gets through the SAME bucket. This is the availability guarantee.
    for (const stranger of ['meera', 'kavya', 'julian', 'sneha', 'priya']) {
      await expect(
        check.check({ ip: UNKNOWN_IP, email: `${stranger}@example.com`, now: NOW }),
      ).resolves.toMatchObject({ tier: 'upstash' });
    }
  });

  it('given first use of the shared bucket, then the misconfiguration is reported EXACTLY once', async () => {
    const check = limiter();
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await check.check({ ip: UNKNOWN_IP, email: `q${attempt}@example.com`, now: NOW });
    }
    // Once per instance — a topology fact, not a per-request log flood.
    expect(sharedReports).toHaveLength(1);
    expect(sharedReports[0]).toContain('TRUSTED_PROXY');
  });

  it('given only identified IPs, then the misconfiguration alarm never fires', async () => {
    const check = limiter();
    await check.check({ ip: '203.0.113.9', email: 'a@example.com', now: NOW });
    expect(sharedReports).toHaveLength(0);
  });
});

describe('the windows are §19.11.1s, not FLOW-12s (§1.2, §2C)', () => {
  it('given the constants, then 3 per IP per hour and 5 per email per day', () => {
    expect(ENQUIRY_IP_WINDOW).toEqual({ limit: 3, windowMs: 60 * 60 * 1000 });
    expect(ENQUIRY_EMAIL_WINDOW).toEqual({ limit: 5, windowMs: 24 * 60 * 60 * 1000 });
  });

  it('given the 4th call from one IP inside an hour, then it is refused with a Retry-After', async () => {
    const check = limiter();
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await expect(
        check.check({ ip: '203.0.113.9', email: `a${attempt}@example.com`, now: NOW }),
      ).resolves.toMatchObject({ ipCount: attempt });
    }
    const refusal = await check
      .check({ ip: '203.0.113.9', email: 'a4@example.com', now: NOW })
      .catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(RateLimitExceededError);
    const error = refusal as RateLimitExceededError;
    expect(error.code).toBe('RATE_LIMITED');
    expect(error.scope).toBe('IP');
    expect(error.limit).toBe(3);
    expect(error.count).toBe(4);
    expect(error.retryAfterSeconds).toBeGreaterThan(0);
    expect(error.retryAfterSeconds).toBeLessThanOrEqual(3600);
  });

  it('given the 6th message from one email inside a day, then it is refused', async () => {
    const check = limiter();
    // Five different IPs, so the IP window never trips and the EMAIL window is what refuses.
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await expect(
        check.check({ ip: `198.51.100.${attempt}`, email: 'meera@example.com', now: NOW }),
      ).resolves.toMatchObject({ emailCount: attempt });
    }
    const refusal = await check
      .check({ ip: '198.51.100.6', email: 'meera@example.com', now: NOW })
      .catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(RateLimitExceededError);
    expect((refusal as RateLimitExceededError).scope).toBe('EMAIL');
    expect((refusal as RateLimitExceededError).count).toBe(6);
  });

  it('given a spent IP bucket, then the email bucket is NOT incremented (one NAT must not burn a stranger allowance)', async () => {
    const check = limiter();
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await check.check({ ip: '203.0.113.9', email: 'shared@example.com', now: NOW });
    }
    const before = primary.keys.get(
      `${emailBucketKey(ENQUIRY_ACTION, emailFingerprint(nodeCryptoHash, 'shared@example.com'))}:${windowStartMs(NOW.getTime(), ENQUIRY_EMAIL_WINDOW.windowMs)}`,
    );
    await expect(
      check.check({ ip: '203.0.113.9', email: 'shared@example.com', now: NOW }),
    ).rejects.toBeInstanceOf(RateLimitExceededError);
    const after = primary.keys.get(
      `${emailBucketKey(ENQUIRY_ACTION, emailFingerprint(nodeCryptoHash, 'shared@example.com'))}:${windowStartMs(NOW.getTime(), ENQUIRY_EMAIL_WINDOW.windowMs)}`,
    );
    expect(after).toBe(before);
  });

  it('given a fresh window, then the counter starts again', async () => {
    const check = limiter();
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await check.check({ ip: '203.0.113.9', email: `a${attempt}@example.com`, now: NOW });
    }
    const nextHour = new Date(NOW.getTime() + 60 * 60 * 1000);
    await expect(
      check.check({ ip: '203.0.113.9', email: 'a5@example.com', now: nextHour }),
    ).resolves.toMatchObject({
      ipCount: 1,
    });
  });
});

describe('the email key is one bucket per address (§2C)', () => {
  it('given A@b.com and "a@b.com " and "  A@B.COM", then they collapse to ONE bucket', () => {
    expect(normalizeEmail('A@b.com')).toBe('a@b.com');
    expect(normalizeEmail('a@b.com ')).toBe('a@b.com');
    expect(normalizeEmail('  A@B.COM')).toBe('a@b.com');
    const one = emailFingerprint(nodeCryptoHash, 'A@b.com');
    expect(emailFingerprint(nodeCryptoHash, 'a@b.com ')).toBe(one);
    expect(emailFingerprint(nodeCryptoHash, '  A@B.COM')).toBe(one);
  });

  it('given six submissions varying only in case and whitespace, then the 6th is still refused', async () => {
    const check = limiter();
    const spellings = [
      'Meera@Example.com',
      'meera@example.com ',
      ' MEERA@EXAMPLE.COM',
      'meera@example.com',
      'Meera@example.COM',
    ];
    for (const [index, spelling] of spellings.entries()) {
      await check.check({ ip: `198.51.100.${index + 1}`, email: spelling, now: NOW });
    }
    await expect(
      check.check({ ip: '198.51.100.99', email: 'meera@example.com', now: NOW }),
    ).rejects.toBeInstanceOf(RateLimitExceededError);
  });

  it('given the bucket key, then it carries a SHA-256 and never the address (constraint 5)', () => {
    const key = emailBucketKey(
      ENQUIRY_ACTION,
      emailFingerprint(nodeCryptoHash, 'Meera@example.com'),
    );
    expect(key).not.toContain('meera');
    expect(key).not.toContain('@');
    expect(key).toMatch(/^spam:enquiry\.create:email:[0-9a-f]{64}$/);
  });
});

describe('a forged X-Forwarded-For cannot partition the key (§5 AC 5, in the pure layer)', () => {
  it('given the same trusted-hop IP, then ten different forged header values produce ONE bucket', () => {
    // The limiter is handed the IP the SERVER resolved (see actions/_request-context.ts, which
    // is where the forged header is discarded). What this asserts is that the key is a pure
    // function of that resolved value and of nothing else the payload could carry.
    const keys = new Set(
      Array.from({ length: 10 }, () => ipBucketKey(ENQUIRY_ACTION, '203.0.113.9')),
    );
    expect(keys.size).toBe(1);
  });
});

describe('the breach log (§2C, constraint 5)', () => {
  it('given a breach, then it carries the IP and a SHA-256 of the email and NOTHING else about the sender', async () => {
    const check = limiter();
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await check.check({ ip: '203.0.113.9', email: 'Meera@Example.com', now: NOW });
    }
    await expect(
      check.check({ ip: '203.0.113.9', email: 'Meera@Example.com', now: NOW }),
    ).rejects.toBeInstanceOf(RateLimitExceededError);

    expect(breaches).toHaveLength(1);
    const record = breaches[0];
    expect(record).toBeDefined();
    if (record === undefined) return;
    // AuditLog-SHAPED (§2C): it is reported, not inserted — AuditLog.entityId is uuid NOT NULL
    // and a refused enquiry has no entity to name.
    expect(record.actorType).toBe('SYSTEM');
    expect(record.mode).toBe('STOREFRONT');
    expect(record.entityType).toBe('EnquiryMessage');
    expect(record.action).toBe('enquiry.create.rateLimited');
    expect(record.ip).toBe('203.0.113.9');
    expect(record.afterJson.emailSha256).toBe(
      emailFingerprint(nodeCryptoHash, 'meera@example.com'),
    );
    expect(record.afterJson.scope).toBe('IP');
    expect(record.afterJson.retryAfterSeconds).toBeGreaterThan(0);

    // NEVER the plaintext address, NEVER a message body, NEVER a name or a topic. The payload
    // is a CLOSED set of keys, asserted exhaustively so a future field cannot slip in unnoticed.
    expect(Object.keys(record.afterJson).sort()).toEqual([
      'count',
      'emailSha256',
      'limit',
      'outcome',
      'retryAfterSeconds',
      'scope',
    ]);
    expect(Object.keys(record).sort()).toEqual([
      'action',
      'actorType',
      'afterJson',
      'at',
      'entityType',
      'ip',
      'mode',
    ]);
    const serialised = JSON.stringify(record).toLowerCase();
    expect(serialised).not.toContain('meera');
    expect(serialised).not.toContain('@example.com');
    expect(serialised).not.toContain('bodytext');
    expect(serialised).not.toContain('indigo');
  });
});

describe('fail-closed (§2C, constraint 6)', () => {
  it('given Redis down, then the Postgres tier enforces the limit and the degradation is reported', async () => {
    primary.fail('ECONNREFUSED');
    const check = limiter();
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await expect(
        check.check({ ip: '203.0.113.9', email: `a${attempt}@example.com`, now: NOW }),
      ).resolves.toMatchObject({ ipCount: attempt, tier: 'postgres' });
    }
    await expect(
      check.check({ ip: '203.0.113.9', email: 'a4@example.com', now: NOW }),
    ).rejects.toBeInstanceOf(RateLimitExceededError);
    expect(degraded.length).toBeGreaterThan(0);
    expect(degraded[0]).toContain('upstash');
    expect(degraded[0]).toContain('postgres');
  });

  it('given BOTH tiers down, then it REFUSES with a named error and never returns allowed', async () => {
    primary.fail('ECONNREFUSED');
    fallback.fail('the database is not accepting connections');
    const check = limiter();
    const outcome = await check
      .check({ ip: '203.0.113.9', email: 'a@example.com', now: NOW })
      .catch((e: unknown) => e);
    expect(outcome).toBeInstanceOf(RateLimiterUnavailableError);
    expect((outcome as RateLimiterUnavailableError).code).toBe('RATE_LIMITER_UNAVAILABLE');
    expect(breaches).toHaveLength(0); // an outage is not a breach
  });

  it('given both tiers down and a non-Error rejection, then it still refuses (no branch waves a write through)', async () => {
    // Deliberately not an Error: the limiter must refuse whatever shape the failure takes.
    const hostile: CounterStore = {
      name: 'hostile',
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      increment: () => Promise.reject('a bare string'),
    };
    const check = createRateLimiter({
      hash: nodeCryptoHash,
      primary: hostile,
      fallback: hostile,
      reportBreach: (record) => breaches.push(record),
      // reportDegraded intentionally omitted: the optional-callback branch must also be covered.
    });
    await expect(
      check.check({ ip: '203.0.113.9', email: 'a@example.com', now: NOW }),
    ).rejects.toBeInstanceOf(RateLimiterUnavailableError);
  });
});

describe('the window maths', () => {
  it('given a now inside a window, then windowStartMs floors to the window and retryAfterSeconds counts to its end', () => {
    const hour = 60 * 60 * 1000;
    const now = Date.UTC(2026, 6, 20, 12, 34, 56);
    const start = windowStartMs(now, hour);
    expect(start).toBe(Math.floor(now / hour) * hour);
    expect(retryAfterSeconds(now, start, hour)).toBe(Math.ceil((start + hour - now) / 1000));
  });

  it('given a now at the very end of a window, then Retry-After is at least 1 second (never 0)', () => {
    const hour = 60 * 60 * 1000;
    const start = 0;
    expect(retryAfterSeconds(hour - 1, start, hour)).toBe(1);
    expect(retryAfterSeconds(hour, start, hour)).toBe(1);
  });

  it('given an ip bucket key, then it names the action and the scope', () => {
    expect(ipBucketKey(ENQUIRY_ACTION, '203.0.113.9')).toBe('spam:enquiry.create:ip:203.0.113.9');
  });
});
