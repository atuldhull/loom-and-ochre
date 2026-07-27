import { isCurrency } from './currency';
import type { Currency } from './currency';
import { CurrencyMismatchError, NonPositiveAmountError, UnsupportedCurrencyError } from './errors';

/**
 * core/money — the only place money arithmetic exists (canon §6, rule 1).
 *
 * Money is an integer in minor units, plus a currency. Never a float. Never a decimal type.
 * Never a bare number. ₹8,400.00 is `money(840000n, 'INR')`.
 *
 * **Zero and negative Money are legal.** A zero tax line is real; a discount line (−₹840,
 * §8.14) and a refund are real. The rule that `priceMinor <= 0` is impossible (canon §6,
 * rule 11 / NN-12) is a rule about **prices**, enforced in exactly two places:
 * `assertPositive()` here in the domain, and `CHECK (priceMinor > 0)` at the DB (Phase 4).
 * If `money()` threw on `0n` or negatives, `negate`, `subtract` and every discount in the
 * system would be unrepresentable.
 *
 * D1: INR is the default display and settlement currency. There is no FX conversion anywhere —
 * a price is a row per currency (`VariantPrice`), and a missing row is `CURRENCY_UNPRICED`, not
 * a number we made up.
 */
export type { Currency };

export type Money = { readonly minor: bigint; readonly currency: Currency };

export function money(minor: bigint, currency: Currency): Money {
  // Trust-boundary guards: `deserializeMoney` funnels here, and a `number` smuggled through
  // an `any` would silently lose precision above 2^53 (DM-01).
  if (typeof minor !== 'bigint') {
    throw new TypeError(
      `Money.minor must be a bigint; got ${typeof minor}. ₹8,400.00 is money(840000n, 'INR') (DM-01).`,
    );
  }
  if (!isCurrency(currency)) {
    throw new UnsupportedCurrencyError(currency);
  }
  return { minor, currency };
}

export const zero = (currency: Currency): Money => money(0n, currency);

export function add(a: Money, b: Money): Money {
  if (a.currency !== b.currency) throw new CurrencyMismatchError(a.currency, b.currency);
  return money(a.minor + b.minor, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  if (a.currency !== b.currency) throw new CurrencyMismatchError(a.currency, b.currency);
  return money(a.minor - b.minor, a.currency);
}

/** Quantity is a `bigint`, not a `number`. Exact — no rounding exists on this path. */
export function multiply(a: Money, factor: bigint): Money {
  return money(a.minor * factor, a.currency);
}

export function negate(a: Money): Money {
  return money(-a.minor, a.currency);
}

/** A literal union, NOT `number` — the money-signatures CI check enforces the distinction. */
export function compare(a: Money, b: Money): -1 | 0 | 1 {
  if (a.currency !== b.currency) throw new CurrencyMismatchError(a.currency, b.currency);
  if (a.minor < b.minor) return -1;
  if (a.minor > b.minor) return 1;
  return 0;
}

export function isPositive(a: Money): boolean {
  return a.minor > 0n;
}

/** The PRICE rule (§20.4.8 CHECK priceMinor > 0): zero and negative are refused by name. */
export function assertPositive(a: Money): void {
  if (a.minor <= 0n) throw new NonPositiveAmountError(a.minor, a.currency);
}
