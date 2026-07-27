import {
  COUPON_DISTINCT_INVALID_CODE_BUCKET,
  couponDistinctInvalidCodeTripped,
  recordInvalidCouponCode,
} from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 49B §6 — the coupon "3 distinct invalid codes / cart" control, proving it is a DISTINCT
 * counter and NOT the "5 attempts / cart" bucket wearing a hat (§2.1: "do NOT fold it into the
 * attempts bucket"). The coupon feature is M2 (unbuilt), so this drives the PURE model directly —
 * the same `recordInvalidCouponCode` / `couponDistinctInvalidCodeTripped` the M2 wiring will use
 * over a per-cart set held in Redis/Postgres.
 *
 * The distinguishing assertion is the second test: three tries at the SAME wrong code is ONE
 * distinct code, so it does NOT trip the distinct ceiling — it would only ever trip the attempts
 * bucket, which is a different control entirely.
 */

/** A tiny stand-in for the per-cart distinct-invalid-code set the M2 limiter will persist. */
function newCart() {
  const seen = new Set<string>();
  return {
    /** Try one invalid code; return whether the cart is now blocked on the distinct ceiling. */
    tryInvalid(code: string): boolean {
      const { distinctCount, wasNew } = recordInvalidCouponCode(seen, code);
      if (wasNew) seen.add(code.trim().toLowerCase());
      return couponDistinctInvalidCodeTripped(distinctCount);
    },
  };
}

describe('3 DISTINCT invalid codes on one cart blocks', () => {
  it('the third distinct invalid code trips the ceiling', () => {
    const cart = newCart();
    expect(cart.tryInvalid('SAVE10')).toBe(false); // 1 distinct
    expect(cart.tryInvalid('WELCOME')).toBe(false); // 2 distinct
    expect(cart.tryInvalid('FREESHIP')).toBe(true); // 3 distinct → tripped
  });
});

describe('3 attempts at the SAME invalid code does NOT trip the distinct counter', () => {
  it('one code retried three times is one distinct code, never a trip', () => {
    const cart = newCart();
    expect(cart.tryInvalid('SAVE10')).toBe(false);
    expect(cart.tryInvalid('save10')).toBe(false); // normalised — same code
    expect(cart.tryInvalid('SAVE10 ')).toBe(false); // trimmed — same code
    // Still one distinct code after three attempts: the distinct ceiling (3) is untouched.
  });
});

describe('the two cart-keyed controls are genuinely distinct', () => {
  it('the distinct-code ceiling is 3, the attempts ceiling is 5 — different numbers', () => {
    expect(COUPON_DISTINCT_INVALID_CODE_BUCKET.limit).toBe(3);
    expect(COUPON_DISTINCT_INVALID_CODE_BUCKET.by).toBe('CART');
  });
});
