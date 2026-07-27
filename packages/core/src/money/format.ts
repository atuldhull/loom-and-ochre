import { CURRENCY_EXPONENT } from './currency';
import type { Currency, Money } from './money';

/**
 * Presentment. Rounding happens once, here, and never through a float.
 *
 * No float coercion, no float division and no fixed-point rounding helper appears in this
 * file, and none ever may: coercing the minor units to a float and dividing silently loses
 * precision above 2^53 minor units (DM-01). We build the decimal **string** from the `bigint`
 * with integer arithmetic and hand that string to `Intl.NumberFormat`.
 *
 * The ten-case table in Phase 3 §2.4 is the spec. If `Intl` disagrees, `Intl` is wrong and
 * its output is normalised — never the other way around. The three deterministic fixes:
 *   1. Intl emits an ASCII hyphen-minus (U+002D) for negatives → replaced with U+2212.
 *   2. Some ICU builds put a NBSP (U+00A0) or narrow NBSP (U+202F) after the symbol →
 *      stripped; no space after the symbol, ever.
 *   3. Grouping and symbol come from Intl itself (en-IN produces ₹ and lakh grouping) —
 *      never hand-built with string maths.
 */

/**
 * The locale is a function of the CURRENCY, not of the reader.
 *
 * `Intl.NumberFormat('en-IN', { currency: 'USD' })` renders `US$149`, not `$149` — it
 * disambiguates for an Indian reader, which is exactly wrong for us: a presentment currency
 * must render the same way for everyone, so that a price is screenshot-comparable and a test
 * is deterministic.
 *
 * `en-IN` is also what produces the Indian lakh grouping (`₹1,20,000`) that R5 requires.
 */
const LOCALE_BY_CURRENCY: Readonly<Record<Currency, string>> = {
  INR: 'en-IN',
  USD: 'en-US',
  GBP: 'en-GB',
  EUR: 'en-IE',
};

/**
 * ECMA-402 (NumberFormat V3) accepts a decimal string, which is the whole point of this file —
 * it is the only way to format a `bigint` amount with a fractional part and no float in the
 * path. TypeScript's ES2022 lib still types `format` as `number | bigint`, so we narrow it
 * ourselves rather than widen the value to `any` (which is banned in core/ anyway).
 */
type DecimalStringFormatter = { format(value: string): string };

/** `840050n` → `"8400.50"`. `-50000n` → `"-500.00"`. Sign handled explicitly; no float involved. */
function decimalStringOf(minor: bigint, exponent: number): string {
  const isNegative = minor < 0n;
  const absolute = isNegative ? -minor : minor;
  const unitsPerMajor = 10n ** BigInt(exponent);

  const major = absolute / unitsPerMajor;
  const fraction = absolute % unitsPerMajor;
  const fractionDigits = fraction.toString().padStart(exponent, '0');

  return `${isNegative ? '-' : ''}${major.toString()}.${fractionDigits}`;
}

/**
 * `money(840000n, 'INR')` → `"8400.00"` — the machine-readable decimal string (phase 10D
 * §2.4). This is THE one sanctioned path from a `Money` to a decimal string for structured
 * data (JSON-LD `Offer.price`) and any future feed serialiser: full precision, always the
 * currency's exponent, no locale, no symbol, no grouping — and, like everything in this
 * file, no float anywhere (DM-01). Digit-shifting arithmetic outside `core/money` fails
 * review; call this instead.
 */
export function toDecimalString(value: Money): string {
  return decimalStringOf(value.minor, CURRENCY_EXPONENT[value.currency]);
}

/**
 * `₹8,400` — not `₹8,400.00` (§8.14). But `840050n` is `₹8,400.50`: dropping the paise would
 * be a lie about the price. Fraction digits are 0 when the amount is whole and the currency's
 * exponent when it is not, and never anything else.
 *
 * Takes no `locale` argument, by design — see `LOCALE_BY_CURRENCY`.
 */
export function formatMoney(value: Money): string {
  const exponent = CURRENCY_EXPONENT[value.currency];
  const unitsPerMajor = 10n ** BigInt(exponent);
  const isWholeMajorUnit = value.minor % unitsPerMajor === 0n;
  const fractionDigits = isWholeMajorUnit ? 0 : exponent;

  const formatter = new Intl.NumberFormat(LOCALE_BY_CURRENCY[value.currency], {
    style: 'currency',
    currency: value.currency,
    // Without this, USD renders as `US$149` under any non-US locale. The symbol is never
    // dropped and never elaborated.
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }) as unknown as DecimalStringFormatter;

  return normalise(formatter.format(decimalStringOf(value.minor, exponent)));
}

/**
 * `$149 USD`, `£129 GBP`, `€139 EUR` — and `₹8,400` with NO code, ever (§8.14: the code
 * appears only when the currency is not INR; INR is the home currency, D1).
 */
export function formatMoneyWithCode(value: Money): string {
  const formatted = formatMoney(value);
  return value.currency === 'INR' ? formatted : `${formatted} ${value.currency}`;
}

/** The two deterministic Intl fixes from the header comment. Applied to every output. */
function normalise(formatted: string): string {
  return (
    formatted
      // 2. No space after the symbol: NBSP, narrow NBSP or ASCII space inside the number.
      .replace(/[\u00A0\u202F\u0020]/g, '')
      // 1. A leading U+2212 minus, never ASCII hyphen-minus.
      .replace(/\u002D/g, '\u2212')
  );
}
