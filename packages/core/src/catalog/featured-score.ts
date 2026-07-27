import type { AvailabilityType } from './types';

/**
 * core/catalog/featured-score — the deterministic Featured score of PRD §6.5.2 (phase 7A
 * §2.4). A PURE function: not personalised, not random, the same for every visitor; time is
 * an injected parameter so a test can pin it. The result is persisted to
 * `products.featuredScore` by 7B's backfill; recompute-on-write is an admin phase's concern.
 *
 * §6.5.2 has 9 rows but only 8 are points — row 9 is the tie-break (`publishedAt DESC, id
 * ASC`) and lives in sort.ts, not here. §6.5.1's summary row ("newest first within
 * availability") contradicts §6.5.2; the deterministic score wins (resolution (e)).
 */

const DAY_MS = 86_400_000;
const FRESHNESS_WINDOW_DAYS = 30;

/**
 * Component #4's word count, defined once: tags stripped, whitespace-separated tokens.
 * Deterministic and boring — a "word" is any non-empty run of non-whitespace.
 */
export function storyWordCount(storyHtml: string | null): number {
  if (storyHtml === null) return 0;
  const text = storyHtml.replace(/<[^>]*>/g, ' ');
  return text.split(/\s+/).filter((token) => token.length > 0).length;
}

export type FeaturedScoreInput = {
  readonly availabilityType: AvailabilityType;
  /** #1 (+40): member of a Collection with `isFeatured = true` — 7B reads Collection/CollectionMember. */
  readonly isMemberOfFeaturedCollection: boolean;
  /** #3 (+15): the full 8-shot Media recipe is present (canon §8.2 roles) — 7B computes it. */
  readonly hasFullShotRecipe: boolean;
  /** #4 (+10 when ≥ 60 words): the raw `storyHtml`; counted by `storyWordCount`. */
  readonly storyHtml: string | null;
  /** #5 (+10 → 0 over 30 days): null (unpublished) contributes 0. */
  readonly publishedAt: Date | null;
  /** #6 (+5): has ≥ 1 published Review — 7B reads the Review table (phase 5d). */
  readonly hasPublishedReview: boolean;
  /**
   * #7 (−15): MADE_TO_ORDER with the month's capacity exhausted. The capacity ledger does
   * not exist until PHASE 36 — until it does, callers pass `false` and this component
   * contributes 0. The branch is written and tested now so phase 36 only wires data.
   */
  readonly isMonthCapacityExhausted: boolean;
  /** Injected clock (phase 7A constraint 2) — never `Date.now()` inside a scoring function. */
  readonly now: Date;
};

/**
 * #5: +10 decaying linearly to 0 at day 30, honestly bounded. Fractional days are kept —
 * the decay is continuous and still a pure function of (publishedAt, now). A future publish
 * date (SCHEDULED just flipping) clamps to the full +10, never above.
 */
function freshnessPoints(publishedAt: Date | null, now: Date): number {
  if (publishedAt === null) return 0;
  const elapsedDays = Math.max(0, (now.getTime() - publishedAt.getTime()) / DAY_MS);
  if (elapsedDays >= FRESHNESS_WINDOW_DAYS) return 0;
  return (10 * (FRESHNESS_WINDOW_DAYS - elapsedDays)) / FRESHNESS_WINDOW_DAYS;
}

/** The 8 point components of PRD §6.5.2, summed. */
export function featuredScore(input: FeaturedScoreInput): number {
  let score = 0;

  // #1 — Aarti's explicit editorial hand.
  if (input.isMemberOfFeaturedCollection) score += 40;

  // #2 — the scarce, unrepeatable object is what the shop is for. "Not sold" is structural:
  // a sold one-of-one IS `SOLD_ARCHIVED` (canon §5.1), so the type check carries both halves.
  if (input.availabilityType === 'ONE_OF_A_KIND') score += 25;

  // #3 — a complete listing converts; an incomplete one is punished, not hidden.
  if (input.hasFullShotRecipe) score += 15;

  // #4 — disclosure is the premium signal (§1.2).
  if (storyWordCount(input.storyHtml) >= 60) score += 10;

  // #5 — freshness, honestly bounded.
  score += freshnessPoints(input.publishedAt, input.now);

  // #6 — social proof, but only real proof (NN-10).
  if (input.hasPublishedReview) score += 5;

  // #7 — do not lead with something she cannot make this month. Fed by phase 36's capacity
  // ledger; contributes 0 until then (callers pass false).
  if (input.availabilityType === 'MADE_TO_ORDER' && input.isMonthCapacityExhausted) score -= 15;

  // #8 — doctrine: sold is always last. Belt-and-braces only; sort.ts's `isSold ASC`
  // pre-sort key is the actual guarantee (canon §5.2).
  if (input.availabilityType === 'SOLD_ARCHIVED') score -= 1000;

  return score;
}
