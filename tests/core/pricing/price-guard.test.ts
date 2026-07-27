import { readFileSync } from 'node:fs';

import { CurrencyMismatchError, money } from '@repo/core';
import { evaluatePriceChange } from '@repo/core/pricing';
import { describe, expect, it } from 'vitest';

/**
 * Phase 33a — the pure price-change guard (canon §14.6, PRD §24.4.4 `FR-STUDIO-090`).
 *
 * Every number here is `money(minor, currency)`: ₹8,400 is `money(840000n, 'INR')`. The guard is
 * all-`bigint`; a `Number(` anywhere in the swing path is a review failure and AC-3 greps for it.
 */

const inr = (minor: bigint) => money(minor, 'INR');
const usd = (minor: bigint) => money(minor, 'USD');

describe('evaluatePriceChange — the delta sentence and the digit-count trip (AC 1)', () => {
  it('₹84,000 → ₹8,400 trips DIGIT_COUNT with the exact sentence, the missing-zero hint, and a U+2212 minus', () => {
    const verdict = evaluatePriceChange({
      oldPrice: inr(8_400_000n),
      newPrice: inr(840_000n),
      costFloor: null,
      swingPercent: 50,
    });

    expect(verdict.trips).toContain('DIGIT_COUNT');
    expect(verdict.deltaSentence).toBe('₹84,000 → ₹8,400. That is a decrease of ₹75,600 (−90%).');
    // The minus is U+2212 MINUS SIGN, never the ASCII hyphen U+002D.
    expect(verdict.deltaSentence).toContain('−');
    expect(verdict.deltaSentence).not.toContain('(-');
    expect(verdict.hint).toBe('That looks like a missing zero.');
    expect(verdict.requiresRetype).toBe(true);
  });
});

describe('evaluatePriceChange — the percent, rounded half-up to one decimal (AC 2)', () => {
  it('a plausible small increase does not trip, and the percent strips a trailing .0', () => {
    const verdict = evaluatePriceChange({
      oldPrice: inr(840_000n),
      newPrice: inr(856_800n), // +₹168 = +2%
      costFloor: null,
      swingPercent: 50,
    });
    expect(verdict.trips).toEqual([]);
    expect(verdict.requiresRetype).toBe(false);
    expect(verdict.hint).toBeNull();
    expect(verdict.deltaSentence).toContain('(+2%)');
  });

  it('a non-round percent keeps one decimal', () => {
    const verdict = evaluatePriceChange({
      oldPrice: inr(840_000n),
      newPrice: inr(900_000n), // +₹600 = +7.142…% → +7.1%
      costFloor: null,
      swingPercent: 50,
    });
    expect(verdict.deltaSentence).toContain('(+7.1%)');
  });
});

describe('evaluatePriceChange — the swing trip, boundary-exact and float-free (AC 3)', () => {
  it('exactly the swing percent does NOT trip; one minor unit past it does, in either direction', () => {
    const base = { costFloor: null, swingPercent: 50 } as const;
    // ₹100 → ₹150 is exactly +50% — allowed (strictly greater).
    expect(
      evaluatePriceChange({ ...base, oldPrice: inr(10_000n), newPrice: inr(15_000n) }).trips,
    ).not.toContain('SWING');
    // ₹150.01 trips up.
    expect(
      evaluatePriceChange({ ...base, oldPrice: inr(10_000n), newPrice: inr(15_001n) }).trips,
    ).toContain('SWING');
    // ₹49.99 trips down.
    expect(
      evaluatePriceChange({ ...base, oldPrice: inr(10_000n), newPrice: inr(4_999n) }).trips,
    ).toContain('SWING');
  });

  it('the swing path contains no `Number(` — the comparison is all bigint', () => {
    const source = readFileSync('packages/core/src/pricing/price-guard.ts', 'utf8');
    expect(source).not.toContain('Number(');
  });
});

describe('evaluatePriceChange — a first price is never implausibility-checked (AC 4)', () => {
  it('yields no trips, no retype, no hint, and the words sentence for INR', () => {
    const verdict = evaluatePriceChange({
      oldPrice: null,
      newPrice: inr(840_000n),
      costFloor: null,
      swingPercent: 50,
    });
    expect(verdict.trips).toEqual([]);
    expect(verdict.requiresRetype).toBe(false);
    expect(verdict.hint).toBeNull();
    expect(verdict.deltaSentence).toBe('₹8,400 — eight thousand four hundred rupees.');
  });

  it('a first price that would be a huge swing or a digit jump still does not trip', () => {
    const verdict = evaluatePriceChange({
      oldPrice: null,
      newPrice: inr(8n), // ₹0.08 — absurd, but nothing to compare it to
      costFloor: null,
      swingPercent: 50,
    });
    expect(verdict.trips).toEqual([]);
  });

  it('a non-INR first price falls back to the figure with no words', () => {
    const verdict = evaluatePriceChange({
      oldPrice: null,
      newPrice: usd(14_900n), // $149
      costFloor: null,
      swingPercent: 50,
    });
    expect(verdict.deltaSentence).toBe('$149');
  });
});

describe('evaluatePriceChange — the cost floor is per-currency (AC 5)', () => {
  it('below the floor trips; equal to the floor does not', () => {
    const below = evaluatePriceChange({
      oldPrice: null,
      newPrice: inr(840_000n),
      costFloor: inr(900_000n),
      swingPercent: 50,
    });
    expect(below.trips).toContain('BELOW_COST_FLOOR');

    const equal = evaluatePriceChange({
      oldPrice: null,
      newPrice: inr(900_000n),
      costFloor: inr(900_000n),
      swingPercent: 50,
    });
    expect(equal.trips).not.toContain('BELOW_COST_FLOOR');
  });

  it('a USD price checked against an INR floor throws core/money’s CurrencyMismatchError', () => {
    expect(() =>
      evaluatePriceChange({
        oldPrice: null,
        newPrice: usd(14_900n),
        costFloor: inr(900_000n),
        swingPercent: 50,
      }),
    ).toThrow(CurrencyMismatchError);
  });

  it('an old price in a different currency than the new one throws CurrencyMismatchError', () => {
    expect(() =>
      evaluatePriceChange({
        oldPrice: usd(10_000n),
        newPrice: inr(840_000n),
        costFloor: null,
        swingPercent: 50,
      }),
    ).toThrow(CurrencyMismatchError);
  });
});

describe('evaluatePriceChange — trip ordering and requiresRetype (AC 6)', () => {
  it('multiple trips return in the order SWING, DIGIT_COUNT, BELOW_COST_FLOOR', () => {
    const verdict = evaluatePriceChange({
      oldPrice: inr(8_400_000n), // ₹84,000
      newPrice: inr(80_000n), // ₹800 — huge swing, 5→3 digits, and below floor
      costFloor: inr(500_000n), // ₹5,000
      swingPercent: 50,
    });
    expect(verdict.trips).toEqual(['SWING', 'DIGIT_COUNT', 'BELOW_COST_FLOOR']);
    expect(verdict.requiresRetype).toBe(true);
  });
});

describe('evaluatePriceChange — a sub-rupee major part counts as one digit', () => {
  it('₹0.50 → ₹0.90 does not trip DIGIT_COUNT (both have one major digit); ₹0.50 → ₹50 does', () => {
    const noTrip = evaluatePriceChange({
      oldPrice: inr(50n),
      newPrice: inr(90n),
      costFloor: null,
      swingPercent: 50,
    });
    expect(noTrip.trips).not.toContain('DIGIT_COUNT');

    const trip = evaluatePriceChange({
      oldPrice: inr(50n), // major 0 → 1 digit
      newPrice: inr(5_000n), // ₹50 → major 50 → 2 digits
      costFloor: null,
      swingPercent: 50,
    });
    expect(trip.trips).toContain('DIGIT_COUNT');
  });
});
