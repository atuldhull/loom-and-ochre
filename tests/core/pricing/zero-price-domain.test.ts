import { money } from '@repo/core';
import { assertPricePositive, PriceNotPositiveError } from '@repo/core/pricing';
import { describe, expect, it } from 'vitest';

/**
 * Phase 33a — the DOMAIN layer of "a price is more than zero" (§24.4.4 step 3(d), NN-12). Zero and
 * negative are REFUSED, never guarded — the guard's trips are for an implausible price, not for a
 * non-price. This is one of exactly two enforcement points; the other is the DB `CHECK` (§6 of the
 * db suite). `money()` itself still allows non-positive amounts (a discount line is −₹840, DM-01) —
 * the `> 0` rule is about prices, applied here by name.
 */

describe('assertPricePositive', () => {
  it('throws PRICE_NOT_POSITIVE on zero', () => {
    expect(() => assertPricePositive(money(0n, 'INR'))).toThrow(PriceNotPositiveError);
  });

  it('throws PRICE_NOT_POSITIVE on a negative amount', () => {
    try {
      assertPricePositive(money(-100n, 'INR'));
      expect.unreachable('a negative price must be refused');
    } catch (error) {
      expect(error).toBeInstanceOf(PriceNotPositiveError);
      expect((error as PriceNotPositiveError).code).toBe('PRICE_NOT_POSITIVE');
    }
  });

  it('does not throw on a positive price', () => {
    expect(() => assertPricePositive(money(840_000n, 'INR'))).not.toThrow();
  });
});
