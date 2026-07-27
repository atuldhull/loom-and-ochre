import {
  add,
  CurrencyMismatchError,
  formatMoney,
  formatMoneyWithCode,
  money,
  toDecimalString,
} from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Money. The mandated test (canon §7.2): minor-unit arithmetic, no float, rounds once, the currency
 * is never dropped.
 *
 * The interesting cases are the ones a naive implementation gets wrong, and every one of them is
 * here: the currency symbol under a foreign locale, the paise that must not be silently dropped,
 * the lakh grouping, zero, negative, and a `bigint` far past `Number.MAX_SAFE_INTEGER`.
 */

describe('formatMoney — INR', () => {
  it('given a whole amount, when formatted, then it renders with NO decimals', () => {
    expect(formatMoney(money(840000n, 'INR'))).toBe('₹8,400');
  });

  it('given an amount with paise, when formatted, then the paise are shown and never dropped', () => {
    expect(formatMoney(money(840050n, 'INR'))).toBe('₹8,400.50');
  });

  it('given a lakh, when formatted, then it uses Indian grouping (FR-DS-015)', () => {
    expect(formatMoney(money(12000000n, 'INR'))).toBe('₹1,20,000');
  });
});

describe('formatMoney — the symbol is never elaborated and never dropped', () => {
  it('given USD, when formatted, then it renders $149 — not US$149 (narrowSymbol)', () => {
    expect(formatMoney(money(14900n, 'USD'))).toBe('$149');
  });

  it('given GBP, when formatted, then it renders £129', () => {
    expect(formatMoney(money(12900n, 'GBP'))).toBe('£129');
  });

  it('given EUR, when formatted, then it renders €139', () => {
    expect(formatMoney(money(13900n, 'EUR'))).toBe('€139');
  });

  it('given any currency, when formatted, then a symbol is always present', () => {
    for (const rendered of [
      formatMoney(money(100n, 'INR')),
      formatMoney(money(100n, 'USD')),
      formatMoney(money(100n, 'GBP')),
      formatMoney(money(100n, 'EUR')),
    ]) {
      expect(rendered).toMatch(/[₹$£€]/);
    }
  });
});

/**
 * Zero and negative Money are LEGAL. A zero tax line is real; a discount line and a balance owed
 * are real. The rule that a **price** of zero or below is impossible (NN-12) is enforced in
 * `<Price>` and in the price-specific domain code — not in the Money type, which the cart, the
 * coupon engine and every total in the system depend on.
 */
describe('formatMoney — zero and negative are legal', () => {
  it('given zero, when formatted, then it renders ₹0 and does not throw', () => {
    expect(formatMoney(money(0n, 'INR'))).toBe('₹0');
  });

  it('given a negative amount, when formatted, then the sign is U+2212, asserted by code point (§2.4)', () => {
    const formatted = formatMoney(money(-84000n, 'INR'));
    expect(formatted).toBe('−₹840');
    expect(formatted.codePointAt(0)).toBe(0x2212); // never ASCII hyphen-minus (U+002D)
    expect(formatted.includes('-')).toBe(false);
  });

  it('given a negative amount with paise, when formatted, then both the sign and the paise survive', () => {
    expect(formatMoney(money(-50025n, 'INR'))).toBe('−₹500.25');
  });
});

/**
 * The test that catches a `Number()` in the path. 999999999999999n minor units is
 * 9,999,999,999,999.99 major — far past `Number.MAX_SAFE_INTEGER` once you have multiplied it out.
 * If anyone ever writes `Number(minor) / 100`, this is the line that turns red.
 */
describe('formatMoney — no float, ever', () => {
  it('given a very large bigint, when formatted, then every digit survives exactly', () => {
    expect(formatMoney(money(999999999999999n, 'INR'))).toBe('₹99,99,99,99,99,999.99');
  });

  it('given a large whole bigint, when formatted, then it is exact and has no decimals', () => {
    expect(formatMoney(money(999999999999900n, 'INR'))).toBe('₹99,99,99,99,99,999');
  });
});

describe('formatMoney — no space after the symbol, ever (§2.4)', () => {
  it('given every currency, when formatted, then no space, NBSP or narrow NBSP appears', () => {
    for (const m of [
      money(840000n, 'INR'),
      money(14900n, 'USD'),
      money(12900n, 'GBP'),
      money(13900n, 'EUR'),
    ]) {
      expect(formatMoney(m)).not.toMatch(/[\u0020\u00A0\u202F]/);
    }
  });
});

describe('formatMoneyWithCode (§8.14)', () => {
  it('given USD, GBP, EUR, when formatted with code, then the ISO code is appended after a space', () => {
    expect(formatMoneyWithCode(money(14900n, 'USD'))).toBe('$149 USD');
    expect(formatMoneyWithCode(money(12900n, 'GBP'))).toBe('£129 GBP');
    expect(formatMoneyWithCode(money(13900n, 'EUR'))).toBe('€139 EUR');
  });

  it('given INR, when formatted with code, then there is NO code, ever — INR is the home currency (D1)', () => {
    expect(formatMoneyWithCode(money(840000n, 'INR'))).toBe('₹8,400');
  });
});

describe('add — DM-01', () => {
  it('given two amounts in one currency, when added, then the minor units add and the currency survives', () => {
    expect(add(money(840000n, 'INR'), money(160000n, 'INR'))).toEqual(money(1000000n, 'INR'));
  });

  it('given a zero amount, when added, then it is a no-op — zero Money is a real value', () => {
    expect(add(money(840000n, 'INR'), money(0n, 'INR'))).toEqual(money(840000n, 'INR'));
  });

  it('given a negative amount (a discount line), when added, then it subtracts', () => {
    expect(add(money(840000n, 'INR'), money(-40000n, 'INR'))).toEqual(money(800000n, 'INR'));
  });

  it('given two different currencies, when added, then it throws CurrencyMismatchError', () => {
    expect(() => add(money(840000n, 'INR'), money(14900n, 'USD'))).toThrow(CurrencyMismatchError);
  });

  it('given a currency mismatch, when it throws, then the error names both currencies', () => {
    try {
      add(money(1n, 'GBP'), money(1n, 'EUR'));
      expect.unreachable('add() must refuse a cross-currency sum.');
    } catch (error) {
      expect(error).toBeInstanceOf(CurrencyMismatchError);
      const mismatch = error as CurrencyMismatchError;
      expect(mismatch.code).toBe('CURRENCY_MISMATCH');
      expect(mismatch.left).toBe('GBP');
      expect(mismatch.right).toBe('EUR');
    }
  });
});

describe('toDecimalString — the JSON-LD / feed decimal string (phase 10D)', () => {
  it('given 840000n INR, when serialised, then it is "8400.00" — full precision, no locale', () => {
    expect(toDecimalString(money(840000n, 'INR'))).toBe('8400.00');
  });

  it('given paise, when serialised, then the fraction is never dropped', () => {
    expect(toDecimalString(money(840050n, 'INR'))).toBe('8400.50');
    expect(toDecimalString(money(5n, 'INR'))).toBe('0.05');
    expect(toDecimalString(money(0n, 'INR'))).toBe('0.00');
  });

  it('given a negative amount, when serialised, then the ASCII sign survives (machine string)', () => {
    expect(toDecimalString(money(-50000n, 'INR'))).toBe('-500.00');
  });

  it('given an amount past 2^53 minor units, when serialised, then no precision is lost', () => {
    expect(toDecimalString(money(9007199254740993n, 'INR'))).toBe('90071992547409.93');
  });

  it('given a non-INR currency, when serialised, then the exponent is the currency own', () => {
    expect(toDecimalString(money(14900n, 'USD'))).toBe('149.00');
  });
});
