import { CURRENCY_EXPONENT, CurrencyMismatchError, formatMoney, money } from '../money';
import type { Money } from '../money';

import { PriceNotPositiveError } from './errors';
import { spellAmount } from './spell-amount';

/**
 * core/pricing/price-guard — the price-change guard, PURE (phase 33a; canon §14.6, PRD §24.4.4
 * `FR-STUDIO-090`).
 *
 * A price of ₹84,000 mistyped as ₹8,400 is a lost digit, not a discount, and the failure mode of
 * an art shop is exactly that mistake — sold at a tenth of its worth before anyone notices. This
 * function decides whether a change is IMPLAUSIBLE enough to demand a deliberate re-type: it trips
 * on a large **swing**, on a changed **digit count**, and on a price **below the cost floor**.
 *
 * It DECIDES; it does not enforce. Whether a trip becomes a step-up, a re-type, a reason, a ledger
 * row or an owner alert is the `product.updatePrice` action's job (33c). Here there is no DB, no
 * HTTP, no React, no `any`, and — the load-bearing rule — **no float and no numeric coercion of the
 * amount in the swing path** (canon §6 rule 1, DM-01): every comparison is `bigint`, so a price
 * above 2^53 minor units is judged exactly. AC-3 greps this file to prove it.
 *
 * Per-currency throughout (DM-12): the old price, the new price and the floor are one currency, and
 * a mismatch is a category error that throws rather than guesses.
 */

export type GuardTrip = 'SWING' | 'DIGIT_COUNT' | 'BELOW_COST_FLOOR';

export type PriceGuardInput = {
  /** `null` = the FIRST price for this (variant, currency) — nothing to swing from or differ against. */
  readonly oldPrice: Money | null;
  readonly newPrice: Money;
  /** `VariantPrice.costFloorMinor`, per-currency. `null` = no floor set for this currency. */
  readonly costFloor: Money | null;
  /** Integer 1..100, INJECTED (`Setting.priceGuardSwingPercent`, default 50). Never read here. */
  readonly swingPercent: number;
};

export type PriceGuardVerdict = {
  /** Deterministic order: `SWING`, `DIGIT_COUNT`, `BELOW_COST_FLOOR`. */
  readonly trips: readonly GuardTrip[];
  /** `=== trips.length > 0`. */
  readonly requiresRetype: boolean;
  /** §24.4.4 step 2 copy — the change form, or the first-price words form. */
  readonly deltaSentence: string;
  /** The missing-zero nudge, iff `trips` includes `DIGIT_COUNT`; otherwise `null`. */
  readonly hint: string | null;
};

const MISSING_ZERO_HINT = 'That looks like a missing zero.';

/**
 * `priceMinor <= 0` is REFUSED, never guarded (§24.4.4 step 3(d), NN-12). Callers run this BEFORE
 * `evaluatePriceChange`, always, so the guard may assume both prices are positive. The database's
 * `CHECK ("priceMinor" > 0)` is the second, independent enforcement — never a third.
 */
export function assertPricePositive(p: Money): void {
  if (p.minor <= 0n) throw new PriceNotPositiveError(p.minor);
}

export function evaluatePriceChange(input: PriceGuardInput): PriceGuardVerdict {
  const { oldPrice, newPrice, costFloor, swingPercent } = input;

  // Per-currency, always (DM-12). A USD change is never measured against an INR floor: that is a
  // caller bug, refused by name rather than silently compared.
  if (oldPrice !== null && oldPrice.currency !== newPrice.currency) {
    throw new CurrencyMismatchError(oldPrice.currency, newPrice.currency);
  }
  if (costFloor !== null && costFloor.currency !== newPrice.currency) {
    throw new CurrencyMismatchError(costFloor.currency, newPrice.currency);
  }

  const trips: GuardTrip[] = [];

  // SWING and DIGIT_COUNT compare against an OLD price; a first price has nothing to swing from and
  // no prior digit count to differ from, so neither runs — a first price is never implausibility-
  // checked (§24.4.4). It is still fully guarded by step-up / reason / audit / alert in 33c.
  if (oldPrice !== null) {
    if (swings(oldPrice, newPrice, swingPercent)) trips.push('SWING');
    if (digitCountDiffers(oldPrice, newPrice)) trips.push('DIGIT_COUNT');
  }

  // BELOW_COST_FLOOR is a MARGIN check, not an implausibility one, so — unlike the two above — it
  // stands on a first price too. It warns; it never forbids (she may sell at cost, with a reason).
  // Equal to the floor does not trip. Only when a floor exists for this currency (verified above).
  if (costFloor !== null && newPrice.minor < costFloor.minor) trips.push('BELOW_COST_FLOOR');

  return {
    trips,
    requiresRetype: trips.length > 0,
    deltaSentence: oldPrice === null ? firstPriceSentence(newPrice) : changeSentence(oldPrice, newPrice),
    hint: trips.includes('DIGIT_COUNT') ? MISSING_ZERO_HINT : null,
  };
}

/**
 * `delta * 100 > swingPercent * old`, strictly greater and all `bigint` — so ₹100 → ₹150 at 50%
 * (exactly the threshold) is ALLOWED, ₹150.01 trips, ₹49.99 trips. Either direction.
 */
function swings(oldPrice: Money, newPrice: Money, swingPercent: number): boolean {
  const delta =
    newPrice.minor > oldPrice.minor
      ? newPrice.minor - oldPrice.minor
      : oldPrice.minor - newPrice.minor;
  return delta * 100n > BigInt(swingPercent) * oldPrice.minor;
}

/** Digits of the MAJOR-unit integer part, per the currency's exponent (never a hard-coded `100n`). */
function majorDigits(m: Money): number {
  const unitsPerMajor = 10n ** BigInt(CURRENCY_EXPONENT[m.currency]);
  const major = m.minor / unitsPerMajor; // prices are positive, so major >= 0
  // A major part of 0 (e.g. ₹0.50) counts as one digit — never zero digits.
  return major === 0n ? 1 : major.toString().length;
}

function digitCountDiffers(oldPrice: Money, newPrice: Money): boolean {
  return majorDigits(oldPrice) !== majorDigits(newPrice);
}

/**
 * `"₹84,000 → ₹8,400. That is a decrease of ₹75,600 (−90%)."` — the studio's Indian grouping and
 * currency symbol come from `core/money`'s formatter (never a second one); the percent is relative
 * to the OLD price and carries a U+2212 minus.
 */
function changeSentence(oldPrice: Money, newPrice: Money): string {
  const increased = newPrice.minor > oldPrice.minor;
  const absDelta = increased ? newPrice.minor - oldPrice.minor : oldPrice.minor - newPrice.minor;
  const change = money(absDelta, newPrice.currency);
  const direction = increased ? 'an increase' : 'a decrease';
  return `${formatMoney(oldPrice)} → ${formatMoney(newPrice)}. That is ${direction} of ${formatMoney(change)} (${percentString(oldPrice, newPrice)}).`;
}

/**
 * The signed percent, relative to the old price, to one decimal, rounded HALF-UP on the magnitude,
 * trailing `.0` stripped. `(2·num + den) / (2·den)` is exact half-up in `bigint`; `oldPrice.minor`
 * is `> 0` because `assertPricePositive` ran first. `−` is U+2212 (asserted by codepoint), `+` is
 * ASCII for an increase.
 */
function percentString(oldPrice: Money, newPrice: Money): string {
  const diff = newPrice.minor - oldPrice.minor;
  const negative = diff < 0n;
  const absDiff = negative ? -diff : diff;
  const tenths = (2n * absDiff * 1000n + oldPrice.minor) / (2n * oldPrice.minor);
  const whole = tenths / 10n;
  const frac = tenths % 10n;
  const magnitude = frac === 0n ? `${whole}` : `${whole}.${frac}`;
  return `${negative ? '−' : '+'}${magnitude}%`;
}

/** `"₹8,400 — eight thousand four hundred rupees."` for INR; the figure alone for other currencies. */
function firstPriceSentence(newPrice: Money): string {
  const words = spellAmount(newPrice);
  return words === null ? formatMoney(newPrice) : `${formatMoney(newPrice)} — ${words}.`;
}
