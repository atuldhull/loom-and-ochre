import { CurrencyUnpricedError, orientationOf } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 7B — the shared orientation definition (exported by 7B per the 7A hand-off: the
 * ±5 %-square rule previously lived only in the 7A phase file §2.2). 7B's SQL implements
 * the same expression; the integration tests prove the SQL side, this pins the TS side.
 */
describe('orientationOf (the ±5 % square rule)', () => {
  it('given 600x590 (within 5 % of square), when derived, then square', () => {
    expect(orientationOf({ w: 600, h: 590 })).toBe('square');
  });

  it('given 600x400, when derived, then landscape; 400x600 is portrait', () => {
    expect(orientationOf({ w: 600, h: 400 })).toBe('landscape');
    expect(orientationOf({ w: 400, h: 600 })).toBe('portrait');
  });

  it('given exactly equal sides, when derived, then square', () => {
    expect(orientationOf({ w: 500, h: 500 })).toBe('square');
  });

  it('given the exact 5 % boundary (1000x950), when derived, then square — just past it (1000x949) is landscape', () => {
    expect(orientationOf({ w: 1000, h: 950 })).toBe('square');
    expect(orientationOf({ w: 1000, h: 949 })).toBe('landscape');
    expect(orientationOf({ w: 949, h: 1000 })).toBe('portrait');
  });

  it('given a degenerate 0x0, when derived, then square — total, never a throw', () => {
    expect(orientationOf({ w: 0, h: 0 })).toBe('square');
  });
});

describe('CurrencyUnpricedError (D1 — the named missing-row branch)', () => {
  it('given a variant and currency, when constructed, then the code is CURRENCY_UNPRICED and the message names both', () => {
    const error = new CurrencyUnpricedError('variant-123', 'USD');
    expect(error.code).toBe('CURRENCY_UNPRICED');
    expect(error.message).toContain('variant-123');
    expect(error.message).toContain('USD');
  });
});
