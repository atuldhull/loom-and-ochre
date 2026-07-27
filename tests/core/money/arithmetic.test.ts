import {
  add,
  assertPositive,
  compare,
  CurrencyMismatchError,
  isPositive,
  money,
  multiply,
  negate,
  NonPositiveAmountError,
  subtract,
  UnsupportedCurrencyError,
  zero,
} from '@repo/core';
import { describe, expect, it } from 'vitest';

describe('money arithmetic (DM-01)', () => {
  it('given two INR amounts, when added, then the minor units sum exactly', () => {
    expect(add(money(840000n, 'INR'), money(160000n, 'INR'))).toEqual(money(1000000n, 'INR'));
  });

  it('given two INR amounts, when subtracted, then a negative result is legal', () => {
    expect(subtract(money(100n, 'INR'), money(250n, 'INR'))).toEqual(money(-150n, 'INR'));
  });

  it('given a quantity as bigint, when multiplied, then the result is exact with no rounding', () => {
    expect(multiply(money(33333n, 'USD'), 3n)).toEqual(money(99999n, 'USD'));
  });

  it('given an amount, when negated, then the sign flips and currency is kept', () => {
    expect(negate(money(84000n, 'INR'))).toEqual(money(-84000n, 'INR'));
    expect(negate(money(-84000n, 'INR'))).toEqual(money(84000n, 'INR'));
  });

  it('given equal and unequal amounts, when compared, then -1 | 0 | 1 comes back', () => {
    expect(compare(money(1n, 'GBP'), money(2n, 'GBP'))).toBe(-1);
    expect(compare(money(2n, 'GBP'), money(2n, 'GBP'))).toBe(0);
    expect(compare(money(3n, 'GBP'), money(2n, 'GBP'))).toBe(1);
  });

  it('given zero(), when constructed, then it is 0n in that currency and not positive', () => {
    expect(zero('EUR')).toEqual(money(0n, 'EUR'));
    expect(isPositive(zero('EUR'))).toBe(false);
    expect(isPositive(money(1n, 'EUR'))).toBe(true);
    expect(isPositive(money(-1n, 'EUR'))).toBe(false);
  });

  describe('currency mismatch is a category error, not a rounding problem', () => {
    const inr = money(100n, 'INR');
    const usd = money(100n, 'USD');

    it.each([
      ['add', () => add(inr, usd)],
      ['subtract', () => subtract(inr, usd)],
      ['compare', () => compare(inr, usd)],
    ])(
      'given INR and USD, when %s, then CurrencyMismatchError with code CURRENCY_MISMATCH',
      (_op, run) => {
        expect(run).toThrowError(CurrencyMismatchError);
        try {
          run();
        } catch (error) {
          expect((error as CurrencyMismatchError).code).toBe('CURRENCY_MISMATCH');
        }
      },
    );
  });

  describe('the price rule lives in assertPositive, not in the constructor', () => {
    it('given zero, when asserted positive, then NonPositiveAmountError (code NON_POSITIVE_AMOUNT)', () => {
      expect(() => assertPositive(money(0n, 'INR'))).toThrowError(NonPositiveAmountError);
      try {
        assertPositive(money(0n, 'INR'));
      } catch (error) {
        expect((error as NonPositiveAmountError).code).toBe('NON_POSITIVE_AMOUNT');
      }
    });

    it('given a negative amount, when asserted positive, then it throws', () => {
      expect(() => assertPositive(money(-1n, 'INR'))).toThrowError(NonPositiveAmountError);
    });

    it('given a positive amount, when asserted positive, then it passes through silently', () => {
      expect(() => assertPositive(money(1n, 'INR'))).not.toThrow();
    });

    it('given a negative amount, when merely constructed, then it does NOT throw — a discount line is real (§8.14)', () => {
      expect(() => money(-1n, 'INR')).not.toThrow();
      expect(money(-1n, 'INR').minor).toBe(-1n);
    });
  });

  describe('trust-boundary guards on the constructor', () => {
    it('given a number instead of a bigint, when constructed, then TypeError', () => {
      expect(() => money(840000 as unknown as bigint, 'INR')).toThrowError(TypeError);
    });

    it('given an unsupported currency, when constructed, then UnsupportedCurrencyError', () => {
      expect(() => money(100n, 'JPY' as never)).toThrowError(UnsupportedCurrencyError);
    });
  });

  it('given a value beyond Number.MAX_SAFE_INTEGER, when added, then nothing went through a number', () => {
    // 9007199254740993n cannot be represented as a float; if any step coerced to number,
    // this equality would fail (DM-01).
    expect(add(money(9007199254740993n, 'INR'), money(1n, 'INR')).minor).toBe(9007199254740994n);
  });
});
