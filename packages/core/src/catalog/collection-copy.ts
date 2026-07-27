import { formatMoney } from '../money';
import type { Money } from '../money';

/**
 * core/catalog/collection-copy — the collection page's computed sentences (phase 13a §2.3,
 * PRD §5.1.6 §§2–3, §6.7.1). Pure functions: dates arrive as arguments, the clock is the
 * caller's, and every date renders IN WORDS in `Asia/Kolkata` — never a countdown, never a
 * timer, never "hurry" (NN-01/NN-02, AC-COL-03).
 *
 * The separator is a literal U+00B7 byte (the badge.ts convention — repo trap #5: verify the
 * byte after any edit; the unit tests pin it).
 */

const DOT = '·';

/** IST is a fixed +05:30 offset — no DST, so Intl with an explicit timeZone is exact. */
const IST = 'Asia/Kolkata';

const MONTH = new Intl.DateTimeFormat('en-IN', { timeZone: IST, month: 'long' });
const MONTH_YEAR = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST,
  month: 'long',
  year: 'numeric',
});
// Composed from three formatters: en-IN's combined weekday form inserts a comma
// ("Friday, 14 August") and the phase file's shape has none ("Opens Thursday 14 August, …").
const WEEKDAY = new Intl.DateTimeFormat('en-IN', { timeZone: IST, weekday: 'long' });
const DAY = new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: 'numeric' });
const IST_YEAR = new Intl.DateTimeFormat('en-IN', { timeZone: IST, year: 'numeric' });
const IST_HOUR_MINUTE = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST,
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23',
});

/** The §6.7.1 closed-state line — the page stays live and indexed; this is the whole copy. */
export const COLLECTION_CLOSED_LINE = 'This collection has closed.';

/**
 * The one dated line for an OPEN or CLOSED Collection carrying both dates (§5.1.6 §2):
 * `Made between October and December 2026.` — months in words, IST, the year named once
 * when the two ends share it. No dates ⇒ the caller renders no line, not an empty one.
 */
export function collectionMadeBetweenLine(startsAt: Date, endsAt: Date): string {
  const startYear = IST_YEAR.format(startsAt);
  const endYear = IST_YEAR.format(endsAt);
  const start = startYear === endYear ? MONTH.format(startsAt) : MONTH_YEAR.format(startsAt);
  return `Made between ${start} and ${MONTH_YEAR.format(endsAt)}.`;
}

/**
 * The pre-open sentence (§6.7.1 / phase 13a §2.4): `Opens Thursday 14 August, 7 pm IST.`
 * The timezone is NAMED — an honest date for a Bengaluru buyer and a London collector alike.
 * The year appears only when it is not `now`'s (IST) year. Minutes render only when non-zero
 * (`7:30 pm`), matching the phase file's own example.
 */
export function collectionOpensLine(startsAt: Date, now: Date): string {
  const dayPart = `${WEEKDAY.format(startsAt)} ${DAY.format(startsAt)} ${MONTH.format(startsAt)}`;
  const opensYear = IST_YEAR.format(startsAt);
  const yearPart = opensYear === IST_YEAR.format(now) ? '' : ` ${opensYear}`;

  const [hourText = '0', minuteText = '0'] = IST_HOUR_MINUTE.format(startsAt).split(':');
  const hour24 = Number(hourText);
  const minute = Number(minuteText);
  const meridiem = hour24 >= 12 ? 'pm' : 'am';
  const hour12 = String(((hour24 + 11) % 12) + 1);
  const minutePart = minute === 0 ? '' : `:${String(minute).padStart(2, '0')}`;

  return `Opens ${dayPart}${yearPart}, ${hour12}${minutePart} ${meridiem} IST.`;
}

/**
 * The meta strip (§5.1.6 §3): `14 pieces · 9 still available · from ₹1,800` — every number a
 * Postgres count (DM-10), never rounded, never "14+". Zero available reads `all sold`, never
 * "0 still available"; a null `fromPrice` OMITS the price clause, never zeroes it.
 */
export function collectionMetaStrip(counts: {
  readonly memberCount: number;
  readonly availableCount: number;
  readonly fromPrice: Money | null;
}): string {
  const parts: string[] = [
    `${String(counts.memberCount)} ${counts.memberCount === 1 ? 'piece' : 'pieces'}`,
    counts.availableCount === 0 ? 'all sold' : `${String(counts.availableCount)} still available`,
  ];
  if (counts.fromPrice !== null) {
    parts.push(`from ${formatMoney(counts.fromPrice)}`);
  }
  return parts.join(` ${DOT} `);
}

/**
 * Defensive clamp for the Sanity intro (phase 13a §2.2): Sanity validates ≤ 60 words on
 * write, but we render nothing longer regardless — truncate on a word boundary and tell the
 * caller so it can report the malformed document (the Sentry seam). Never throws.
 */
export function clampIntroWords(
  intro: string,
  maxWords = 60,
): { readonly text: string; readonly clamped: boolean } {
  const words = intro
    .trim()
    .split(/\s+/)
    .filter((word) => word !== '');
  if (words.length <= maxWords) {
    return { text: words.join(' '), clamped: false };
  }
  return { text: words.slice(0, maxWords).join(' '), clamped: true };
}
