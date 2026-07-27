import { featuredScore, storyWordCount } from '@repo/core';
import type { FeaturedScoreInput } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 7A §2.4 — the deterministic Featured score of PRD §6.5.2: 8 point components (row 9
 * is the tie-break and lives in sort.ts), pure, time injected. Component #7's capacity
 * ledger is phase 36's — callers pass `false` until then and it contributes exactly 0.
 */

const NOW = new Date(Date.UTC(2026, 6, 16));
const DAY_MS = 86_400_000;

function baseline(overrides: Partial<FeaturedScoreInput>): FeaturedScoreInput {
  return {
    availabilityType: 'LIMITED_STOCK',
    isMemberOfFeaturedCollection: false,
    hasFullShotRecipe: false,
    storyHtml: null,
    publishedAt: null,
    hasPublishedReview: false,
    isMonthCapacityExhausted: false,
    now: NOW,
    ...overrides,
  };
}

const sixtyWords = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');

describe('featuredScore — each of the 8 components (PRD §6.5.2)', () => {
  it('given the zero baseline, when scored, then 0', () => {
    expect(featuredScore(baseline({}))).toBe(0);
  });

  it('#1: given membership of a featured Collection, when scored, then +40', () => {
    expect(featuredScore(baseline({ isMemberOfFeaturedCollection: true }))).toBe(40);
  });

  it('#2: given ONE_OF_A_KIND (not sold — sold IS SOLD_ARCHIVED), when scored, then +25', () => {
    expect(featuredScore(baseline({ availabilityType: 'ONE_OF_A_KIND' }))).toBe(25);
  });

  it('#3: given the full 8-shot recipe, when scored, then +15', () => {
    expect(featuredScore(baseline({ hasFullShotRecipe: true }))).toBe(15);
  });

  it('#4: given a story of ≥ 60 words, when scored, then +10; 59 words scores 0', () => {
    expect(featuredScore(baseline({ storyHtml: `<p>${sixtyWords}</p>` }))).toBe(10);
    const fiftyNine = Array.from({ length: 59 }, (_, i) => `w${i}`).join(' ');
    expect(featuredScore(baseline({ storyHtml: fiftyNine }))).toBe(0);
  });

  it('#5: given publishedAt now / 15 days ago / 30 days ago, when scored, then +10 / +5 / 0 — linear, honestly bounded', () => {
    expect(featuredScore(baseline({ publishedAt: NOW }))).toBe(10);
    expect(featuredScore(baseline({ publishedAt: new Date(NOW.getTime() - 15 * DAY_MS) }))).toBe(5);
    expect(featuredScore(baseline({ publishedAt: new Date(NOW.getTime() - 30 * DAY_MS) }))).toBe(0);
    expect(featuredScore(baseline({ publishedAt: new Date(NOW.getTime() - 400 * DAY_MS) }))).toBe(
      0,
    );
    // A future publish date clamps to the full +10, never above.
    expect(featuredScore(baseline({ publishedAt: new Date(NOW.getTime() + DAY_MS) }))).toBe(10);
  });

  it('#6: given ≥ 1 published Review, when scored, then +5', () => {
    expect(featuredScore(baseline({ hasPublishedReview: true }))).toBe(5);
  });

  it('#7: given MADE_TO_ORDER with the month exhausted, when scored, then −15 — and 0 while phase 36 has not fed it', () => {
    expect(
      featuredScore(
        baseline({ availabilityType: 'MADE_TO_ORDER', isMonthCapacityExhausted: true }),
      ),
    ).toBe(-15);
    // The data-less launch posture: the ledger does not exist, callers pass false.
    expect(
      featuredScore(
        baseline({ availabilityType: 'MADE_TO_ORDER', isMonthCapacityExhausted: false }),
      ),
    ).toBe(0);
    // The penalty is MTO-specific: an exhausted flag on any other type contributes nothing.
    expect(
      featuredScore(
        baseline({ availabilityType: 'LIMITED_STOCK', isMonthCapacityExhausted: true }),
      ),
    ).toBe(0);
  });

  it('#8: given SOLD_ARCHIVED, when scored, then −1000 (belt and braces; sort.ts is the guarantee)', () => {
    expect(featuredScore(baseline({ availabilityType: 'SOLD_ARCHIVED' }))).toBe(-1000);
  });

  it('given every positive component at once, when scored, then they sum: 40+25+15+10+10+5 = 105', () => {
    expect(
      featuredScore(
        baseline({
          availabilityType: 'ONE_OF_A_KIND',
          isMemberOfFeaturedCollection: true,
          hasFullShotRecipe: true,
          storyHtml: sixtyWords,
          publishedAt: NOW,
          hasPublishedReview: true,
        }),
      ),
    ).toBe(105);
  });

  it('given the same input twice, when scored, then the same score — pure, no hidden clock', () => {
    const input = baseline({
      availabilityType: 'ONE_OF_A_KIND',
      publishedAt: new Date(NOW.getTime() - 7 * DAY_MS),
      storyHtml: sixtyWords,
    });
    expect(featuredScore(input)).toBe(featuredScore({ ...input }));
  });
});

describe('storyWordCount — #4’s definition, in one place', () => {
  it('given HTML, when counted, then tags are stripped and whitespace runs collapse', () => {
    expect(storyWordCount('<p>Painted  over<br/>eleven days</p>')).toBe(4);
    expect(storyWordCount(null)).toBe(0);
    expect(storyWordCount('   ')).toBe(0);
  });
});
