import { createStaticTransitEstimator } from '@repo/adapter-static-transit/transit';
import { describe, expect, it } from 'vitest';

/**
 * Phase 9a §2.2 — the static per-country transit table behind the `TransitEstimator` port.
 * India's 3–7 lane is load-bearing (the delivery-promise tests and canon §5.1's worked
 * example lean on it); everything else is a wide placeholder until phase 21's rate engine.
 */

describe('the static transit estimator (core/shipping TransitEstimator port)', () => {
  const estimator = createStaticTransitEstimator();

  it('given India, when estimated, then the pinned 3–7 day range', () => {
    expect(estimator.estimateTransit('IN')).toEqual({ minDays: 3, maxDays: 7 });
  });

  it('given a lower-case country code, when estimated, then it still resolves', () => {
    expect(estimator.estimateTransit('in')).toEqual({ minDays: 3, maxDays: 7 });
  });

  it('given every table lane, when estimated, then min < max and both are positive — a range, never a point', () => {
    for (const country of [
      'IN',
      'US',
      'GB',
      'CA',
      'AU',
      'SG',
      'AE',
      'DE',
      'FR',
      'IT',
      'ES',
      'NL',
    ]) {
      const range = estimator.estimateTransit(country);
      expect(range, country).not.toBeNull();
      if (range === null) continue;
      expect(range.minDays).toBeGreaterThan(0);
      expect(range.maxDays).toBeGreaterThan(range.minDays);
    }
  });

  it('given an unknown destination, when estimated, then null — SHIP_DATE_ONLY, never an invented date (§7.6.2 row 4)', () => {
    expect(estimator.estimateTransit('ZZ')).toBeNull();
    expect(estimator.estimateTransit('')).toBeNull();
  });
});
