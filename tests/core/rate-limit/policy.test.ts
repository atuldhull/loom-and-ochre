import {
  ENQUIRY_EMAIL_WINDOW,
  ENQUIRY_IP_WINDOW,
  COUPON_DISTINCT_INVALID_CODE_BUCKET,
  couponDistinctInvalidCodeTripped,
  isWriteEndpoint,
  recordInvalidCouponCode,
  WRITE_ENDPOINTS,
  WRITE_LIMITS,
  type Bucket,
  type WriteEndpoint,
} from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 49B §6 — the pure policy table (`core/rate-limit/policy.ts`).
 *
 * The numbers are PRD §19.11.1's, and this file is the CHECKED-IN EXPECTATION that makes that a
 * test rather than a promise: a future edit to any number in `WRITE_LIMITS` fails here. `onBreach`
 * carries no challenge rung (§1.1 #1). `CONTACT` matches `core/spam`'s live enquiry windows.
 */

const SECOND = 1;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** §19.11.1, copied by hand into an independent table so a drift in `WRITE_LIMITS` is a red test. */
const EXPECTED: Record<WriteEndpoint, { buckets: Bucket[]; blockSeconds: number; alerts: boolean }> = {
  OTP_REQUEST: {
    buckets: [
      { by: 'EMAIL', limit: 3, windowSeconds: 15 * MINUTE },
      { by: 'IP', limit: 10, windowSeconds: HOUR },
      { by: 'IP', limit: 30, windowSeconds: DAY },
    ],
    blockSeconds: HOUR,
    alerts: true,
  },
  OTP_VERIFY: {
    buckets: [{ by: 'EMAIL', limit: 10, windowSeconds: HOUR }],
    blockSeconds: HOUR,
    alerts: true,
  },
  EMAIL_CHANGE: {
    buckets: [{ by: 'EMAIL', limit: 3, windowSeconds: DAY }],
    blockSeconds: DAY,
    alerts: false,
  },
  CART_ADD: {
    buckets: [
      { by: 'IP', limit: 20, windowSeconds: MINUTE },
      { by: 'SESSION', limit: 60, windowSeconds: MINUTE },
    ],
    blockSeconds: MINUTE,
    alerts: false,
  },
  CHECKOUT_START: {
    buckets: [{ by: 'IP', limit: 10, windowSeconds: MINUTE }],
    blockSeconds: MINUTE,
    alerts: false,
  },
  PAYMENT_INTENT: {
    buckets: [
      { by: 'CART', limit: 5, windowSeconds: HOUR },
      { by: 'IP', limit: 10, windowSeconds: HOUR },
      { by: 'EMAIL', limit: 20, windowSeconds: DAY },
    ],
    blockSeconds: HOUR,
    alerts: true,
  },
  COUPON_APPLY: {
    buckets: [
      { by: 'CART', limit: 5, windowSeconds: 30 * DAY },
      { by: 'IP', limit: 20, windowSeconds: HOUR },
    ],
    blockSeconds: HOUR,
    alerts: true,
  },
  GIFT_CARD_BALANCE: {
    buckets: [{ by: 'IP', limit: 3, windowSeconds: HOUR }],
    blockSeconds: HOUR,
    alerts: false,
  },
  GUEST_ORDER_LOOKUP: {
    buckets: [
      { by: 'IP', limit: 5, windowSeconds: HOUR },
      { by: 'IP', limit: 20, windowSeconds: DAY },
      { by: 'ORDER', limit: 3, windowSeconds: DAY },
    ],
    blockSeconds: HOUR,
    alerts: true,
  },
  CONTACT: {
    buckets: [
      { by: 'IP', limit: 3, windowSeconds: HOUR },
      { by: 'EMAIL', limit: 5, windowSeconds: DAY },
    ],
    blockSeconds: HOUR,
    alerts: false,
  },
  COMMISSION_SUBMIT: {
    buckets: [
      { by: 'IP', limit: 2, windowSeconds: HOUR },
      { by: 'EMAIL', limit: 3, windowSeconds: DAY },
    ],
    blockSeconds: HOUR,
    alerts: false,
  },
  TRADE_ENQUIRY: {
    buckets: [{ by: 'IP', limit: 2, windowSeconds: HOUR }],
    blockSeconds: HOUR,
    alerts: false,
  },
  REVIEW_SUBMIT: {
    buckets: [{ by: 'SESSION', limit: 3, windowSeconds: DAY }],
    blockSeconds: DAY,
    alerts: false,
  },
  REVIEW_PHOTO_UPLOAD: {
    buckets: [{ by: 'SESSION', limit: 10, windowSeconds: DAY }],
    blockSeconds: DAY,
    alerts: false,
  },
  WAITLIST_JOIN: {
    buckets: [{ by: 'IP', limit: 5, windowSeconds: HOUR }],
    blockSeconds: HOUR,
    alerts: false,
  },
  NEWSLETTER_SIGNUP: {
    buckets: [{ by: 'IP', limit: 3, windowSeconds: HOUR }],
    blockSeconds: HOUR,
    alerts: false,
  },
  CSP_REPORT: {
    buckets: [{ by: 'IP', limit: 60, windowSeconds: MINUTE }],
    blockSeconds: MINUTE,
    alerts: false,
  },
};

describe('every WriteEndpoint has at least one bucket', () => {
  it.each(WRITE_ENDPOINTS)('%s has >= 1 bucket', (endpoint) => {
    expect(WRITE_LIMITS[endpoint].buckets.length).toBeGreaterThanOrEqual(1);
  });
});

describe('the numbers match §19.11.1 exactly (checked-in expectation)', () => {
  it('WRITE_LIMITS defines exactly the endpoints in the expectation table', () => {
    expect([...WRITE_ENDPOINTS].sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  it.each(WRITE_ENDPOINTS)('%s buckets and breach match §19.11.1', (endpoint) => {
    const expected = EXPECTED[endpoint];
    // Compare as plain arrays of plain objects, so a changed `by`, limit or window fails here.
    expect(WRITE_LIMITS[endpoint].buckets.map((b) => ({ ...b }))).toEqual(expected.buckets);
    expect(WRITE_LIMITS[endpoint].onBreach.blockSeconds).toBe(expected.blockSeconds);
    expect(WRITE_LIMITS[endpoint].onBreach.alerts).toBe(expected.alerts);
  });
});

describe('onBreach names NO challenge — Turnstile is never a rung (§1.1 #1)', () => {
  it.each(WRITE_ENDPOINTS)('%s onBreach has only blockSeconds + alerts', (endpoint) => {
    expect(Object.keys(WRITE_LIMITS[endpoint].onBreach).sort()).toEqual(['alerts', 'blockSeconds']);
  });

  it('no endpoint carries a challenge / turnstile / captcha field anywhere', () => {
    const serialised = JSON.stringify(WRITE_LIMITS).toLowerCase();
    expect(serialised).not.toContain('turnstile');
    expect(serialised).not.toContain('captcha');
    expect(serialised).not.toContain('challenge');
  });
});

describe('the alerting set is exactly the four §19.11.1/SEC-23 burst classes', () => {
  it('auth, coupon-enumeration, order-lookup and payment-intent alert; nothing else', () => {
    const alerting = WRITE_ENDPOINTS.filter((e) => WRITE_LIMITS[e].onBreach.alerts).sort();
    expect(alerting).toEqual(
      ['COUPON_APPLY', 'GUEST_ORDER_LOOKUP', 'OTP_REQUEST', 'OTP_VERIFY', 'PAYMENT_INTENT'].sort(),
    );
  });
});

describe('CONTACT matches core/spam’s LIVE enquiry windows (one source of truth)', () => {
  it('the IP bucket is core/spam ENQUIRY_IP_WINDOW (3 / hour)', () => {
    const ip = WRITE_LIMITS.CONTACT.buckets.find((b) => b.by === 'IP');
    expect(ip).toBeDefined();
    expect(ip?.limit).toBe(ENQUIRY_IP_WINDOW.limit);
    expect((ip?.windowSeconds ?? 0) * 1000).toBe(ENQUIRY_IP_WINDOW.windowMs);
  });
  it('the EMAIL bucket is core/spam ENQUIRY_EMAIL_WINDOW (5 / day)', () => {
    const email = WRITE_LIMITS.CONTACT.buckets.find((b) => b.by === 'EMAIL');
    expect(email).toBeDefined();
    expect(email?.limit).toBe(ENQUIRY_EMAIL_WINDOW.limit);
    expect((email?.windowSeconds ?? 0) * 1000).toBe(ENQUIRY_EMAIL_WINDOW.windowMs);
  });
});

describe('the coupon distinct-invalid-code control is modelled separately (§2.1)', () => {
  it('is a cart-keyed bucket with limit 3, distinct from the 5-attempts bucket', () => {
    expect(COUPON_DISTINCT_INVALID_CODE_BUCKET.by).toBe('CART');
    expect(COUPON_DISTINCT_INVALID_CODE_BUCKET.limit).toBe(3);
    const attempts = WRITE_LIMITS.COUPON_APPLY.buckets.find((b) => b.by === 'CART');
    expect(attempts?.limit).toBe(5);
    // The two cart-keyed limits are different numbers — they were NOT folded together.
    expect(COUPON_DISTINCT_INVALID_CODE_BUCKET.limit).not.toBe(attempts?.limit);
  });

  it('tripped is >= the limit (the third distinct code trips), and only then', () => {
    expect(couponDistinctInvalidCodeTripped(2)).toBe(false);
    expect(couponDistinctInvalidCodeTripped(3)).toBe(true);
    expect(couponDistinctInvalidCodeTripped(4)).toBe(true);
  });
});

describe('isWriteEndpoint narrows correctly', () => {
  it('accepts a real endpoint and rejects a made-up one', () => {
    expect(isWriteEndpoint('CONTACT')).toBe(true);
    expect(isWriteEndpoint('NOT_A_REAL_ENDPOINT')).toBe(false);
  });
});

describe('recordInvalidCouponCode counts DISTINCT codes, normalised', () => {
  it('a new code increments; a repeat (case/space-insensitive) does not', () => {
    const seen = new Set<string>(['save10']);
    const repeat = recordInvalidCouponCode(seen, 'SAVE10 ');
    expect(repeat.wasNew).toBe(false);
    expect(repeat.distinctCount).toBe(1);

    const fresh = recordInvalidCouponCode(seen, 'WELCOME');
    expect(fresh.wasNew).toBe(true);
    expect(fresh.distinctCount).toBe(2);
  });
});
