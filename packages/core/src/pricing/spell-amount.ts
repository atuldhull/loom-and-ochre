import { CURRENCY_EXPONENT } from '../money';
import type { Money } from '../money';

/**
 * core/pricing/spell-amount — the FIRST-PRICE speller (phase 33a; PRD §24.4.4 step 2).
 *
 * The one place in the whole system where an amount is written in words. §24.4.4 step 2 asks for
 * it on a first price — *"₹8,400 — eight thousand four hundred rupees."* — so a brand-new price,
 * which has no old value to compare against and so cannot be implausibility-checked, still gets a
 * human-readable sanity line. **INR only** (the Indian numbering system: thousand / lakh / crore);
 * a non-INR first price falls back to the formatted figure with no words, and `spellAmount`
 * returns `null` to say so.
 *
 * PURE like the rest of `core/`: no float, no `Number()` on the amount, no locale. The major-unit
 * integer is taken from the `bigint` with the currency's exponent (never a hard-coded `100n`).
 */

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen',
  'nineteen',
] as const;
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'] as const;

/** 0–99. Hyphenated tens ("twenty-one"), the standard English form. */
function spellUnder100(n: bigint): string {
  if (n < 20n) return ONES[Number(n)]!;
  const tens = TENS[Number(n / 10n)]!;
  const ones = Number(n % 10n);
  return ones === 0 ? tens : `${tens}-${ONES[ones]!}`;
}

/**
 * 0–999. No "and" — §24.4.4's example prints "four hundred", so the speller never inserts one
 * ("four hundred one", not "four hundred and one"). Reported.
 */
function spellUnder1000(n: bigint): string {
  const hundreds = n / 100n;
  const rest = n % 100n;
  if (hundreds === 0n) return spellUnder100(rest);
  const head = `${ONES[Number(hundreds)]!} hundred`;
  return rest === 0n ? head : `${head} ${spellUnder100(rest)}`;
}

/**
 * A non-negative integer in the INDIAN system: crore (10⁷), lakh (10⁵), thousand (10³), then the
 * 0–999 remainder. The crore group is spelled recursively so any size is honest (₹12,34,56,789 →
 * "twelve crore thirty-four lakh fifty-six thousand seven hundred eighty-nine").
 */
function spellIndianInteger(n: bigint): string {
  if (n === 0n) return 'zero';

  const crore = n / 10_000_000n;
  const lakh = (n / 100_000n) % 100n;
  const thousand = (n / 1_000n) % 100n;
  const belowThousand = n % 1_000n;

  const parts: string[] = [];
  if (crore > 0n) parts.push(`${spellIndianInteger(crore)} crore`);
  if (lakh > 0n) parts.push(`${spellUnder100(lakh)} lakh`);
  if (thousand > 0n) parts.push(`${spellUnder100(thousand)} thousand`);
  if (belowThousand > 0n) parts.push(spellUnder1000(belowThousand));
  return parts.join(' ');
}

/**
 * `money(840000n, 'INR')` → `"eight thousand four hundred rupees"`. Paise, when present, follow as
 * `"… and NN paise"`. `null` for any non-INR currency — the caller falls back to the formatted
 * figure with no words (§24.4.4's words step is INR-only).
 */
export function spellAmount(value: Money): string | null {
  if (value.currency !== 'INR') return null;

  const unitsPerMajor = 10n ** BigInt(CURRENCY_EXPONENT[value.currency]);
  const absolute = value.minor < 0n ? -value.minor : value.minor;
  const major = absolute / unitsPerMajor;
  const paise = absolute % unitsPerMajor;

  const rupeeWord = major === 1n ? 'rupee' : 'rupees';
  const rupees = `${spellIndianInteger(major)} ${rupeeWord}`;
  if (paise === 0n) return rupees;

  const paiseWord = paise === 1n ? 'paisa' : 'paise';
  return `${rupees} and ${spellUnder100(paise)} ${paiseWord}`;
}
