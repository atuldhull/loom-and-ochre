import { describe, expect, it } from 'vitest';

import {
  convertToInrMinor,
  parseFxRateScaled,
  sumInrEquivalent,
  type MoneyRow,
} from '@repo/db/repositories/console-dashboard';

/**
 * The money rule (phase 34b §2.3 / §6; DM-01, ADM-124). PURE — no DB, no network. Every dashboard
 * money value is a minor-unit `bigint` with its currency; conversion happens ONCE at the boundary,
 * with `bigint` arithmetic and no float; a null-`fxRate` foreign Payment is EXCLUDED and COUNTED,
 * never coerced into the INR sum. `₹0` (0n) and "unknown" (`null`, at the badge layer) differ.
 */

const inr = (amountMinor: string): MoneyRow => ({ amountMinor, currency: 'INR', fxRate: null });
const usd = (amountMinor: string, fxRate: string | null): MoneyRow => ({ amountMinor, currency: 'USD', fxRate });

describe('parseFxRateScaled — a numeric(18,8) string to a scaled bigint, no float', () => {
  it('scales the fractional part to exactly eight digits', () => {
    expect(parseFxRateScaled('83.50000000')).toBe(8_350_000_000n);
    expect(parseFxRateScaled('83.5')).toBe(8_350_000_000n);
    expect(parseFxRateScaled('83')).toBe(8_300_000_000n);
  });

  it('refuses a malformed or negative rate (never trusted, DM-01)', () => {
    expect(parseFxRateScaled('')).toBeNull();
    expect(parseFxRateScaled('-83.5')).toBeNull();
    expect(parseFxRateScaled('abc')).toBeNull();
  });
});

describe('convertToInrMinor — one rounding, at the boundary, bigint only', () => {
  it('$120.00 at 83.5 is exactly ₹10,020.00 (12000 cents → 1002000 paise)', () => {
    const rate = parseFxRateScaled('83.5');
    if (rate === null) throw new Error('rate');
    expect(convertToInrMinor(12000n, rate)).toBe(1_002_000n);
  });

  it('rounds half UP, once (1 cent at 83.5 → 84 paise, not 83)', () => {
    const rate = parseFxRateScaled('83.5');
    if (rate === null) throw new Error('rate');
    expect(convertToInrMinor(1n, rate)).toBe(84n);
    expect(typeof convertToInrMinor(1n, rate)).toBe('bigint');
  });
});

describe('sumInrEquivalent — per-currency, convert once, exclude-and-count the unconvertible (§2.3)', () => {
  it('sums INR rows directly and keeps the value a bigint', () => {
    const { inrMinor, notConvertedCount } = sumInrEquivalent([inr('100000'), inr('50000')]);
    expect(inrMinor).toBe(150_000n);
    expect(typeof inrMinor).toBe('bigint');
    expect(notConvertedCount).toBe(0);
  });

  it('converts a foreign row ONCE at its persisted rate and adds it to the INR bucket', () => {
    const { inrMinor, notConvertedCount } = sumInrEquivalent([inr('100000'), usd('12000', '83.50000000')]);
    expect(inrMinor).toBe(1_102_000n); // 100000 + 1002000
    expect(notConvertedCount).toBe(0);
  });

  it('EXCLUDES a foreign row whose fxRate is null and COUNTS it — never coerced into the INR sum', () => {
    const { inrMinor, notConvertedCount } = sumInrEquivalent([
      inr('100000'),
      usd('12000', '83.50000000'),
      usd('9000', null), // no persisted rate ⇒ excluded and counted (ADM-124)
    ]);
    expect(inrMinor).toBe(1_102_000n); // the null-rate $90 is NOT added
    expect(notConvertedCount).toBe(1);
  });

  it('an empty set is ₹0 (0n), a real zero — not "unknown" (which is null at the badge layer)', () => {
    expect(sumInrEquivalent([])).toEqual({ inrMinor: 0n, notConvertedCount: 0 });
  });
});
