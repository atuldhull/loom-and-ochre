import { DomainError } from '../errors';
import type { Currency } from './currency';

/**
 * DM-01. Adding ₹8,400 to $149 is not a rounding problem, it is a category error, and the
 * only safe thing to do with it is refuse.
 */
export class CurrencyMismatchError extends DomainError {
  public readonly left: Currency;

  public readonly right: Currency;

  public constructor(left: Currency, right: Currency) {
    super(
      'CURRENCY_MISMATCH',
      `Cannot combine ${left} with ${right}. Money arithmetic is single-currency (DM-01).`,
    );
    this.left = left;
    this.right = right;
  }
}

/**
 * The `> 0` rule is a rule about PRICES, not about Money: a discount line is −₹840 and a
 * refund is negative, so `money()` never rejects a negative. This error is thrown by
 * `assertPositive()` in the domain — the same rule the DB enforces as CHECK (priceMinor > 0)
 * from Phase 4 (§20.4.8).
 */
export class NonPositiveAmountError extends DomainError {
  public constructor(minor: bigint, currency: Currency) {
    super(
      'NON_POSITIVE_AMOUNT',
      `Amount must be positive; got ${minor.toString()} minor units ${currency}. A price of zero or less is refused (§14.6 step 10).`,
    );
  }
}

/**
 * A currency string can arrive from a trust boundary (`deserializeMoney`) — an unsupported
 * one is refused by name, never coerced into "a number we made up".
 */
export class UnsupportedCurrencyError extends DomainError {
  public constructor(value: unknown) {
    super(
      'UNSUPPORTED_CURRENCY',
      `Unsupported currency ${JSON.stringify(value)}. Supported: INR, USD, GBP, EUR (D1).`,
    );
  }
}

/** `allocate()` refused its inputs: empty weights, a negative weight, or weights summing to 0. */
export class AllocationError extends DomainError {
  public constructor(reason: string) {
    super('INVALID_ALLOCATION', `Cannot allocate: ${reason}`);
  }
}
