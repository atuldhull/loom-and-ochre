import type { PortableText } from './types';

/**
 * core/content/reading-time — the reading-time estimate for a Journal Post (phase 14a §2, AC 4).
 *
 * Framework-free and PURE: no fetch, no clock, no React, no ORM type. It lives in `core/` because
 * three routes reuse it — the `/journal` index (14a), the post route (14b) and `/studio` (14d) —
 * and there must be ONE rule, never a fork. There is NO `readingTime` field in Sanity and phase
 * 14a is forbidden from adding one; the number is DERIVED from the body every time it is shown.
 *
 * The rule (§2): a plain word count over the Portable Text ÷ 200 wpm, rounded UP, with a floor of
 * 1 — an empty body reads `1 min read`, never `0 min read`. Defensive like its siblings
 * (`plainTextFromPortableText`): only standard `block`-type nodes contribute words, so an
 * `imageBlock`, a `productBlock` or any unrecognised custom block adds nothing and never throws.
 */

/** Reading speed (§2). A single constant so the one rule has one number. */
const WORDS_PER_MINUTE = 200;

/**
 * Count the words in a Portable Text body. Only `block`-type nodes with a `children` array of
 * `span`s carrying `text` count — the same closed rule `plainTextFromPortableText` uses — so a
 * malformed or unknown block contributes nothing rather than throwing. Words are counted per span
 * and summed; a run of whitespace is one boundary.
 */
function countWords(blocks: PortableText | null | undefined): number {
  if (blocks === null || blocks === undefined) return 0;
  let words = 0;
  for (const block of blocks) {
    if (block._type !== 'block') continue;
    const children = (block as { children?: unknown }).children;
    if (!Array.isArray(children)) continue;
    for (const child of children) {
      if (
        child !== null &&
        typeof child === 'object' &&
        typeof (child as { text?: unknown }).text === 'string'
      ) {
        const text = (child as { text: string }).text.trim();
        if (text !== '') words += text.split(/\s+/).length;
      }
    }
  }
  return words;
}

/**
 * The reading time in whole minutes: `ceil(words / 200)`, floored at 1. Pure and total — the same
 * body yields the same number on every machine.
 */
export function readingTimeMinutes(blocks: PortableText | null | undefined): number {
  const words = countWords(blocks);
  return Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));
}

/** The rendered label, `{n} min read` (§2) — the exact string the card and the post show. */
export function formatReadingTime(blocks: PortableText | null | undefined): string {
  return `${String(readingTimeMinutes(blocks))} min read`;
}
