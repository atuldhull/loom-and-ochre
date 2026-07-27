import { compare, formatMoney } from '../money';
import type { Money } from '../money';

/**
 * core/catalog/price-format — presentment formatting for the catalogue (phase 7A §2.6).
 *
 * `core/money/format.ts` already ships THE money formatter (phase 3): bigint all the way,
 * lakh grouping via en-IN, whole amounts without a fraction. It is REUSED here, never
 * forked — and it is strictly better than this phase file's `Number(m.minor / 100n)` sketch
 * because no float exists in the path at all.
 *
 * This file is the only one in `core/catalog/` permitted to turn money into a rendered
 * string, and it is the last thing that happens before render. A float anywhere upstream is
 * a bug (constraint 1).
 *
 * `EN_DASH` is a LITERAL U+2013 glyph (repo trap #5: the Edit tool mangles such bytes —
 * verify the bytes after touching that line; tests pin the exact output strings). The ICU
 * space regex uses \uXXXX escapes (no-irregular-whitespace refuses a literal NBSP).
 */

export { formatMoney };

/** U+2013 EN DASH — the range separator; never a hyphen. */
const EN_DASH = '–';

/**
 * `Rs 3,200 - Rs 4,800` shaped as `formatMoney(min) EN-DASH formatMoney(max)` (spaced en
 * dash), collapsing to a single price when min equals max. Bounds are ordered defensively;
 * a mixed-currency range throws `CurrencyMismatchError` from core/money (DM-01 — a range
 * across currencies is not a range).
 */
export function formatPriceRange(min: Money, max: Money): string {
  const order = compare(min, max);
  if (order === 0) return formatMoney(min);
  const [low, high] = order < 0 ? [min, max] : [max, min];
  return `${formatMoney(low)} ${EN_DASH} ${formatMoney(high)}`;
}

/**
 * `"14 Aug"` — canon §5.1's PRE_ORDER badge date shape. Locale-fixed to en-IN, framework-
 * free, no date library (phase 7A §2.6). Formatted at UTC so the same calendar date renders
 * identically on every server — a release DATE has no time zone and must not gain one here.
 */
const SHORT_DATE = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

export function formatShortDate(d: Date): string {
  // Some ICU builds separate day and month with NBSP (U+00A0) or narrow NBSP (U+202F);
  // normalise to a plain space. And CLDR's en-IN abbreviates September as "Sept" \u2014 the one
  // month that breaks the three-letter convention PRD \u00A77.5/\u00A77.6 write their date shapes in
  // ("14 Aug", "12 Sep"). Same doctrine as core/money's formatter: if Intl disagrees with
  // the spec'd shape, Intl's output is normalised \u2014 found by phase 9b's delivery-line tests.
  return SHORT_DATE.format(d)
    .replace(/[\u00A0\u202F]/g, ' ')
    .replace(/\bSept\b/, 'Sep');
}
