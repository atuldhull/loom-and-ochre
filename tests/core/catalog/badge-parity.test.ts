import { availabilityBadge, resolveAvailability } from '@repo/core';
import type { AvailabilityInput, BadgeInput } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 9a AC 2 — badge parity (AC-PLP-05, canon §5): the SAME BadgeInput produces the SAME
 * string through the card path (`availabilityBadge`, what 7B's `toCard` calls) and the
 * buy-box path (`resolveAvailability`, what `getPdpView` calls), across all five types and
 * the NN-02 boundaries. THIS test is the one that stops the two surfaces drifting: if either
 * path grows its own copy, the table below fails.
 *
 * The buy-box input is DERIVED from the card's BadgeInput (quantity = available, nothing
 * reserved) so the two functions read the same facts.
 */

const TODAY = new Date('2026-07-10T06:30:00.000Z'); // an IST Friday in July

function buyBoxInputFrom(card: BadgeInput): AvailabilityInput {
  return {
    availabilityType: card.availabilityType,
    quantity: card.availabilityType === 'MADE_TO_ORDER' ? 0 : card.available,
    reservedQuantity: 0,
    batchSize: card.batchSize,
    edition:
      card.edition !== null && card.editionNumber !== null
        ? {
            editionSize: card.edition.editionSize,
            editionNumber: card.editionNumber,
            availableCount: card.edition.editionSize,
          }
        : null,
    capacity:
      card.capacity === undefined || card.capacity === null
        ? card.availabilityType === 'MADE_TO_ORDER'
          ? { slotsRemainingThisMonth: 5, monthStart: TODAY } // ≥5 ⇒ the plain badge, like the card
          : null
        : {
            slotsRemainingThisMonth: card.capacity.slotsRemaining,
            monthStart: card.capacity.isMonthFull ? new Date('2026-08-01T00:00:00.000Z') : TODAY,
          },
    releaseDate: card.releaseDate,
    soldAt: null,
    today: TODAY,
  };
}

const CASES: readonly { name: string; card: BadgeInput }[] = [
  {
    name: 'ONE_OF_A_KIND plain',
    card: {
      availabilityType: 'ONE_OF_A_KIND',
      available: 1,
      batchSize: null,
      edition: null,
      editionNumber: null,
      releaseDate: null,
    },
  },
  {
    name: 'ONE_OF_A_KIND editioned (Edition of 12 · No. 7)',
    card: {
      availabilityType: 'ONE_OF_A_KIND',
      available: 1,
      batchSize: null,
      edition: { editionSize: 12 },
      editionNumber: 7,
      releaseDate: null,
    },
  },
  ...([9, 6, 5, 4, 2, 1, 0] as const).map((available) => ({
    name: `LIMITED_STOCK at the NN-02 boundary available=${String(available)}`,
    card: {
      availabilityType: 'LIMITED_STOCK' as const,
      available,
      batchSize: 12,
      edition: null,
      editionNumber: null,
      releaseDate: null,
    },
  })),
  {
    name: 'LIMITED_STOCK with a null batchSize',
    card: {
      availabilityType: 'LIMITED_STOCK',
      available: 4,
      batchSize: null,
      edition: null,
      editionNumber: null,
      releaseDate: null,
    },
  },
  {
    name: 'MADE_TO_ORDER (no capacity on the card; slots ≥ 5 on the PDP — the plain badge both ways)',
    card: {
      availabilityType: 'MADE_TO_ORDER',
      available: 0,
      batchSize: null,
      edition: null,
      editionNumber: null,
      releaseDate: null,
    },
  },
  {
    name: 'MADE_TO_ORDER with 4 slots left (the counted row, same string both paths)',
    card: {
      availabilityType: 'MADE_TO_ORDER',
      available: 4,
      batchSize: null,
      edition: null,
      editionNumber: null,
      releaseDate: null,
      capacity: { slotsRemaining: 4, monthName: 'July', isMonthFull: false },
    },
  },
  {
    name: 'MADE_TO_ORDER month full (the next-month row)',
    card: {
      availabilityType: 'MADE_TO_ORDER',
      available: 1,
      batchSize: null,
      edition: null,
      editionNumber: null,
      releaseDate: null,
      capacity: { slotsRemaining: 1, monthName: 'August', isMonthFull: true },
    },
  },
  {
    name: 'PRE_ORDER with allocation',
    card: {
      availabilityType: 'PRE_ORDER',
      available: 8,
      batchSize: null,
      edition: null,
      editionNumber: null,
      releaseDate: new Date('2026-08-14T00:00:00.000Z'),
    },
  },
  {
    name: 'PRE_ORDER allocation exhausted',
    card: {
      availabilityType: 'PRE_ORDER',
      available: 0,
      batchSize: null,
      edition: null,
      editionNumber: null,
      releaseDate: new Date('2026-08-14T00:00:00.000Z'),
    },
  },
  {
    name: 'SOLD_ARCHIVED',
    card: {
      availabilityType: 'SOLD_ARCHIVED',
      available: 0,
      batchSize: null,
      edition: null,
      editionNumber: null,
      releaseDate: null,
    },
  },
];

describe('badge parity — the card path and the buy-box path can never disagree (AC-PLP-05)', () => {
  for (const testCase of CASES) {
    it(`given ${testCase.name}, when badged through both paths, then the strings are identical`, () => {
      const cardBadge = availabilityBadge(testCase.card);
      const buyBox = resolveAvailability(buyBoxInputFrom(testCase.card));
      // The card may render NO badge only where the buy box also has nothing stronger to
      // say; in this suite every case yields a real badge on both paths.
      expect(cardBadge).not.toBeNull();
      expect(buyBox.badge).toBe(cardBadge);
    });
  }
});
