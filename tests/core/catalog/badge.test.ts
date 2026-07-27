import { availabilityBadge, availableQuantity } from '@repo/core';
import type { BadgeInput } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 7A §2.5 / AC 1 — the availability badge, copy verbatim from canon §5.1, driven by
 * `available = quantity − reservedQuantity` (NN-02: the count is what is actually buyable).
 * The expected strings below carry the LITERAL U+00B7 middle dot — the copy is the API.
 */

const DOT = '·';

function input(overrides: Partial<BadgeInput>): BadgeInput {
  return {
    availabilityType: 'LIMITED_STOCK',
    available: 0,
    batchSize: null,
    edition: null,
    editionNumber: null,
    releaseDate: null,
    ...overrides,
  };
}

describe('availableQuantity — NN-02, the one number that can lie', () => {
  it('given quantity 6 and reservedQuantity 2, when computed, then available is 4', () => {
    expect(availableQuantity({ quantity: 6, reservedQuantity: 2 })).toBe(4);
  });

  it('given reservations exceeding quantity, when computed, then available clamps to 0, never negative', () => {
    expect(availableQuantity({ quantity: 2, reservedQuantity: 5 })).toBe(0);
  });

  it('given nothing reserved, when computed, then available equals quantity', () => {
    expect(availableQuantity({ quantity: 12, reservedQuantity: 0 })).toBe(12);
  });
});

describe('availabilityBadge — LIMITED_STOCK boundaries (canon §5.1, NN-02)', () => {
  it('given quantity 6 with 2 reserved (available 4) of a batch of 12, when badged, then it says 4 — never 6', () => {
    const available = availableQuantity({ quantity: 6, reservedQuantity: 2 });
    expect(
      availabilityBadge(input({ availabilityType: 'LIMITED_STOCK', available, batchSize: 12 })),
    ).toBe(`Small batch ${DOT} 4 of 12 remaining`);
  });

  it('given available 1, when badged, then "Last one"', () => {
    expect(
      availabilityBadge(input({ availabilityType: 'LIMITED_STOCK', available: 1, batchSize: 12 })),
    ).toBe('Last one');
  });

  it('given available 5 of 12 (the boundary), when badged, then the count shows', () => {
    expect(
      availabilityBadge(input({ availabilityType: 'LIMITED_STOCK', available: 5, batchSize: 12 })),
    ).toBe(`Small batch ${DOT} 5 of 12 remaining`);
  });

  it('given available 6 of 12 (just past the boundary), when badged, then Small batch with no count (PRD §7.5, ESC-01)', () => {
    expect(
      availabilityBadge(input({ availabilityType: 'LIMITED_STOCK', available: 6, batchSize: 12 })),
    ).toBe('Small batch');
  });

  it('given available 9 of 12, when badged, then Small batch — the count appears only when ≤ 5 (ESC-01: the PRD row outranks phase 7 null)', () => {
    expect(
      availabilityBadge(input({ availabilityType: 'LIMITED_STOCK', available: 9, batchSize: 12 })),
    ).toBe('Small batch');
  });

  it('given available 0 of 12, when badged, then Sold — zero availability never renders a purchasable badge (AC-PDP-03; supersedes 7A decision 4)', () => {
    expect(
      availabilityBadge(input({ availabilityType: 'LIMITED_STOCK', available: 0, batchSize: 12 })),
    ).toBe('Sold');
  });

  it('given available 4 with a NULL batchSize, when badged, then Small batch with NO denominator — never a guessed one (AC 3)', () => {
    expect(
      availabilityBadge(
        input({ availabilityType: 'LIMITED_STOCK', available: 4, batchSize: null }),
      ),
    ).toBe('Small batch');
  });

  it('given available 1 with a NULL batchSize, when badged, then "Last one" still shows', () => {
    expect(
      availabilityBadge(
        input({ availabilityType: 'LIMITED_STOCK', available: 1, batchSize: null }),
      ),
    ).toBe('Last one');
  });
});

describe('availabilityBadge — the other four types (canon §5.1)', () => {
  it('given ONE_OF_A_KIND with no Edition, when badged, then "One of one"', () => {
    expect(availabilityBadge(input({ availabilityType: 'ONE_OF_A_KIND', available: 1 }))).toBe(
      'One of one',
    );
  });

  it('given ONE_OF_A_KIND in an Edition of 12 as No. 7, when badged, then the Edition entity renders it (DM-13)', () => {
    expect(
      availabilityBadge(
        input({
          availabilityType: 'ONE_OF_A_KIND',
          available: 1,
          edition: { editionSize: 12 },
          editionNumber: 7,
        }),
      ),
    ).toBe(`Edition of 12 ${DOT} No. 7`);
  });

  it('given an Edition without a number (impossible under DM-13, total anyway), when badged, then the plain truth', () => {
    expect(
      availabilityBadge(
        input({
          availabilityType: 'ONE_OF_A_KIND',
          available: 1,
          edition: { editionSize: 12 },
          editionNumber: null,
        }),
      ),
    ).toBe('One of one');
  });

  it('given MADE_TO_ORDER, when badged, then "Made to order" and never a count', () => {
    expect(
      availabilityBadge(input({ availabilityType: 'MADE_TO_ORDER', available: 99, batchSize: 12 })),
    ).toBe('Made to order');
  });

  it('given PRE_ORDER releasing 14 Aug, when badged, then "Pre-order · releases 14 Aug"', () => {
    expect(
      availabilityBadge(
        input({
          availabilityType: 'PRE_ORDER',
          available: 8,
          releaseDate: new Date(Date.UTC(2026, 7, 14)),
        }),
      ),
    ).toBe(`Pre-order ${DOT} releases 14 Aug`);
  });

  it('given PRE_ORDER with no releaseDate (DB-impossible; total anyway), when badged, then null, never an invented date', () => {
    expect(
      availabilityBadge(input({ availabilityType: 'PRE_ORDER', available: 8, releaseDate: null })),
    ).toBeNull();
  });

  it('given SOLD_ARCHIVED, when badged, then exactly "Sold"', () => {
    expect(availabilityBadge(input({ availabilityType: 'SOLD_ARCHIVED' }))).toBe('Sold');
  });
});

describe('availabilityBadge — the phase 9a capacity rows (PRD §7.5 rows 7–8, PDP-only input)', () => {
  it('given no capacity read (the PLP card path), when badged, then the plain Made to order', () => {
    expect(availabilityBadge(input({ availabilityType: 'MADE_TO_ORDER', available: 0 }))).toBe(
      'Made to order',
    );
  });

  it('given 4 slots left in August, when badged, then the counted row — only when true (NN-02)', () => {
    expect(
      availabilityBadge(
        input({
          availabilityType: 'MADE_TO_ORDER',
          capacity: { slotsRemaining: 4, monthName: 'August', isMonthFull: false },
        }),
      ),
    ).toBe(`Made to order ${DOT} 4 August slots left`);
  });

  it('given 5 slots left, when badged, then the plain badge — the count renders only at ≤ 4', () => {
    expect(
      availabilityBadge(
        input({
          availabilityType: 'MADE_TO_ORDER',
          capacity: { slotsRemaining: 5, monthName: 'August', isMonthFull: false },
        }),
      ),
    ).toBe('Made to order');
  });

  it('given the month full and September promised, when badged, then the next-month row', () => {
    expect(
      availabilityBadge(
        input({
          availabilityType: 'MADE_TO_ORDER',
          capacity: { slotsRemaining: 3, monthName: 'September', isMonthFull: true },
        }),
      ),
    ).toBe(`Made to order ${DOT} September slots`);
  });

  it('given zero slots (the defensive floor), when badged, then plain — a zero count is not advertised', () => {
    expect(
      availabilityBadge(
        input({
          availabilityType: 'MADE_TO_ORDER',
          capacity: { slotsRemaining: 0, monthName: 'July', isMonthFull: false },
        }),
      ),
    ).toBe('Made to order');
  });

  it('given ONE_OF_A_KIND at available 0 (transitional), when badged, then Sold', () => {
    expect(availabilityBadge(input({ availabilityType: 'ONE_OF_A_KIND', available: 0 }))).toBe(
      'Sold',
    );
  });

  it('given PRE_ORDER with the allocation exhausted, when badged, then Sold (AC-PDP-03)', () => {
    expect(
      availabilityBadge(
        input({
          availabilityType: 'PRE_ORDER',
          available: 0,
          releaseDate: new Date(Date.UTC(2026, 7, 14)),
        }),
      ),
    ).toBe('Sold');
  });
});
