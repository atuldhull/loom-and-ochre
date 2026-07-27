import { resolveAvailability } from '@repo/core';
import type { AvailabilityInput, AvailabilityView } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 9a AC 1/3/4/5 — the canon §5.1 row as a pure projection. Every expected badge,
 * sub-line and CTA string below is COPIED FROM THE PRD §7.5 / §7.8 TABLES, character for
 * character (`·` is the literal U+00B7, the dashes are the PRD's own) — deliberately NOT
 * imported from the module's constants, so a drifted constant fails here (AC 1).
 *
 * `today` is always injected: 2026-07-10 (an IST Friday) unless a case says otherwise.
 * schemaAvailability is asserted against the PRD §17.11.3 mapping — the single source
 * (SEO-010): MADE_TO_ORDER is BackOrder on BOTH capacity states (never InStock), PRE_ORDER
 * with allocation is PreOrder, the transitional zero states are OutOfStock, and SoldOut is
 * SOLD_ARCHIVED's alone.
 *
 * THE CTA (phase 14g — RELEASE-PLAN deviation D1). M1 is ENQUIRY-ONLY: there is no cart, no
 * waitlist and no commission flow, so the projection collapses EVERY §7.8 state to one honest
 * CTA — `{ label: 'Enquire about this piece', kind: 'ENQUIRE' }`. The per-state test names below
 * still name the §7.8 state each case exercises (Add to cart / Pre-order / waitlist / commission)
 * because that is the availability the case sets up — but the CTA the projection now emits in M1
 * is `ENQUIRE` in every one of them. The §7.8 purchase CTAs return with the cart in M2 (phase 17);
 * MADE_TO_ORDER stays enquiry-only even then (D7). The badge, sub-line, quantity ceiling and
 * schema.org value are unchanged and still asserted per state.
 */
const ENQUIRE_CTA = { label: 'Enquire about this piece', kind: 'ENQUIRE' } as const;

// ── The §7.5 string table, copied from the PRD ────────────────────────────────────────────
const SUB_ONE_OF_ONE =
  'There is one of these and there will not be another. A similar piece can be commissioned, but it will not be this one.';
const SUB_EDITION = 'Signed and numbered on the back. Eleven others exist; none is identical.';
const SUB_SMALL_BATCH =
  'Made in one dye lot. When this lot is gone, the next will be a close sibling, not an identical twin.';
const SUB_LAST_ONE = 'This is the last of this lot.';
const SUB_MTO = 'I start making this after you order. It is not sitting on a shelf.';
const SUB_MTO_FULL =
  'July is full. If you order today, I start in August — the date below is the real one.';
const SUB_PRE_ORDER =
  'This is already made (or already scheduled). You are buying it before it is released on 14 August.';
const SUB_SOLD = 'This one found a home in March 2026.';

const IN_STOCK = 'https://schema.org/InStock';
const BACK_ORDER = 'https://schema.org/BackOrder';
const PRE_ORDER = 'https://schema.org/PreOrder';
const OUT_OF_STOCK = 'https://schema.org/OutOfStock';
const SOLD_OUT = 'https://schema.org/SoldOut';

/** 2026-07-10 12:00 IST as an instant (06:30 UTC). */
const TODAY = new Date('2026-07-10T06:30:00.000Z');

function input(overrides: Partial<AvailabilityInput>): AvailabilityInput {
  return {
    availabilityType: 'LIMITED_STOCK',
    quantity: 0,
    reservedQuantity: 0,
    batchSize: null,
    edition: null,
    capacity: null,
    releaseDate: null,
    soldAt: null,
    today: TODAY,
    ...overrides,
  };
}

function view(overrides: Partial<AvailabilityInput>): AvailabilityView {
  return resolveAvailability(input(overrides));
}

describe('ONE_OF_A_KIND (PRD §7.5 rows 1–2, §7.7.1, §7.8 row 1)', () => {
  it('given one available, when resolved, then One of one / INK / no stepper / Add to cart / InStock', () => {
    const v = view({ availabilityType: 'ONE_OF_A_KIND', quantity: 1 });
    expect(v.badge).toBe('One of one');
    expect(v.badgeTone).toBe('INK');
    expect(v.subLine).toBe(SUB_ONE_OF_ONE);
    expect(v.cta).toEqual(ENQUIRE_CTA);
    expect(v.showQuantityStepper).toBe(false);
    expect(v.quantityMax).toBeNull();
    expect(v.available).toBe(1);
    expect(v.isPurchasable).toBe(true);
    expect(v.schemaAvailability).toBe(IN_STOCK);
  });

  it('given an Edition of 12 No. 7, when resolved, then the badge comes off the Edition entity (DM-13) with the editioned sub-line', () => {
    const v = view({
      availabilityType: 'ONE_OF_A_KIND',
      quantity: 1,
      edition: { editionSize: 12, editionNumber: 7, availableCount: 3 },
    });
    expect(v.badge).toBe('Edition of 12 · No. 7');
    expect(v.subLine).toBe(SUB_EDITION);
    expect(v.badgeTone).toBe('INK');
  });

  it('given the transitional zero (T1 archives in-transaction), when resolved, then Sold / not purchasable / OutOfStock / waitlist CTA', () => {
    const v = view({ availabilityType: 'ONE_OF_A_KIND', quantity: 0 });
    expect(v.badge).toBe('Sold');
    expect(v.badgeTone).toBe('SOLD');
    expect(v.subLine).toBeNull(); // no soldAt yet — never an invented month
    expect(v.cta).toEqual(ENQUIRE_CTA);
    expect(v.isPurchasable).toBe(false);
    expect(v.showQuantityStepper).toBe(false);
    expect(v.schemaAvailability).toBe(OUT_OF_STOCK);
  });
});

describe('LIMITED_STOCK boundaries (PRD §7.5 rows 3–5, NN-02, §7-local FR-PDP-008 — AC 3)', () => {
  const LS = (quantity: number, reservedQuantity = 0, batchSize: number | null = 12) =>
    view({ availabilityType: 'LIMITED_STOCK', quantity, reservedQuantity, batchSize });

  it('given available 9 of 12, when resolved, then Small batch with NO number (ESC-01: the PRD row, not phase 7 null)', () => {
    const v = LS(9);
    expect(v.badge).toBe('Small batch');
    expect(v.subLine).toBe(SUB_SMALL_BATCH);
    expect(v.quantityMax).toBe(9);
    expect(v.schemaAvailability).toBe(IN_STOCK);
  });

  it('given available 6 (just past the threshold), when resolved, then Small batch, no count', () => {
    expect(LS(6).badge).toBe('Small batch');
  });

  it('given available 5 (the boundary), when resolved, then the true count renders', () => {
    expect(LS(5).badge).toBe('Small batch · 5 of 12 remaining');
  });

  it('given available 2 (the lower count boundary), when resolved, then the count renders', () => {
    expect(LS(2).badge).toBe('Small batch · 2 of 12 remaining');
  });

  it('given available 4 of 12, when resolved, then Small batch · 4 of 12 remaining', () => {
    const v = LS(4);
    expect(v.badge).toBe('Small batch · 4 of 12 remaining');
    expect(v.subLine).toBe(SUB_SMALL_BATCH);
  });

  it('given available 1, when resolved, then Last one with its own sub-line', () => {
    const v = LS(1);
    expect(v.badge).toBe('Last one');
    expect(v.subLine).toBe(SUB_LAST_ONE);
    expect(v.quantityMax).toBe(1);
  });

  it('given available 0 on a still-LIMITED_STOCK Product (a real state, AC-PDP-03), when resolved, then Sold / SOLD / not purchasable / no stepper / OutOfStock', () => {
    const v = LS(0);
    expect(v.badge).toBe('Sold');
    expect(v.badgeTone).toBe('SOLD');
    expect(v.isPurchasable).toBe(false);
    expect(v.showQuantityStepper).toBe(false);
    expect(v.quantityMax).toBeNull();
    // §17.11.3: the transitional zero is OutOfStock; SoldOut is SOLD_ARCHIVED's value alone.
    expect(v.schemaAvailability).toBe(OUT_OF_STOCK);
    expect(v.cta).toEqual(ENQUIRE_CTA);
  });

  it('given a null batchSize at available 4, when resolved, then Small batch with NO invented denominator (AC 3)', () => {
    const v = LS(4, 0, null);
    expect(v.badge).toBe('Small batch');
    expect(v.badge).not.toContain('of');
  });

  it('given quantity 8 with 6 reserved, when resolved, then available and quantityMax are 2 — never the raw quantity (AC 4, PRD §7.7.1)', () => {
    const v = LS(8, 6);
    expect(v.available).toBe(2);
    expect(v.quantityMax).toBe(2);
  });

  it('given available 12 of a lot of 20, when resolved, then the ceiling clamps at 10 (PRD §7.7.1)', () => {
    expect(LS(12, 0, 20).quantityMax).toBe(10);
  });

  it('given reservedQuantity equal to quantity, when resolved, then quantityMax is null and nothing crashes — never a negative (AC 4)', () => {
    const v = LS(5, 5);
    expect(v.available).toBe(0);
    expect(v.quantityMax).toBeNull();
    expect(v.showQuantityStepper).toBe(false);
  });

  it('given reservedQuantity beyond quantity (hostile input), when resolved, then available clamps to 0', () => {
    expect(LS(2, 9).available).toBe(0);
  });
});

describe('MADE_TO_ORDER capacity states (PRD §7.5 rows 6–8, §11.5.3, §7.8 rows 3–4 — AC 7)', () => {
  /** monthStart = today (the current month has slots). */
  const currentMonth = (slots: number) =>
    view({
      availabilityType: 'MADE_TO_ORDER',
      quantity: 0,
      capacity: { slotsRemainingThisMonth: slots, monthStart: TODAY },
    });

  it('given 5 slots this month, when resolved, then the plain badge, BackOrder — never InStock (SEO-010)', () => {
    const v = currentMonth(5);
    expect(v.badge).toBe('Made to order');
    expect(v.subLine).toBe(SUB_MTO);
    expect(v.cta).toEqual(ENQUIRE_CTA);
    expect(v.quantityMax).toBe(5);
    expect(v.available).toBe(5);
    expect(v.schemaAvailability).toBe(BACK_ORDER);
  });

  it('given 8 slots, when resolved, then the stepper ceiling clamps at 5 (PRD §7.7.1)', () => {
    expect(currentMonth(8).quantityMax).toBe(5);
  });

  it('given 4 slots left in July, when resolved, then the counted badge renders — only when true (NN-02)', () => {
    const v = currentMonth(4);
    expect(v.badge).toBe('Made to order · 4 July slots left');
    expect(v.badgeTone).toBe('INK');
    expect(v.quantityMax).toBe(4);
  });

  it('given the month full and August promised, when resolved, then badge, sub-line and CTA all carry the SAME month (AC 7)', () => {
    const v = view({
      availabilityType: 'MADE_TO_ORDER',
      quantity: 0,
      capacity: {
        slotsRemainingThisMonth: 1,
        monthStart: new Date('2026-08-01T00:00:00.000Z'),
      },
    });
    expect(v.badge).toBe('Made to order · August slots');
    expect(v.badgeTone).toBe('WARNING');
    expect(v.subLine).toBe(SUB_MTO_FULL);
    expect(v.cta).toEqual(ENQUIRE_CTA);
    expect(v.schemaAvailability).toBe(BACK_ORDER); // month full is STILL BackOrder, never InStock
    expect(v.isPurchasable).toBe(true);
  });

  it('given no capacity read at all (hostile/defective input), when resolved, then nothing purchasable and still BackOrder', () => {
    const v = view({ availabilityType: 'MADE_TO_ORDER', quantity: 0, capacity: null });
    expect(v.isPurchasable).toBe(false);
    expect(v.available).toBe(0);
    expect(v.schemaAvailability).toBe(BACK_ORDER);
  });

  it('given zero slots in the promised month (the repo never produces it), when resolved, then the defensive floor refuses the sale', () => {
    const v = currentMonth(0);
    expect(v.isPurchasable).toBe(false);
    expect(v.showQuantityStepper).toBe(false);
    expect(v.cta.kind).toBe('ENQUIRE');
    expect(v.schemaAvailability).toBe(BACK_ORDER);
  });

  // D7 — MADE_TO_ORDER is ENQUIRY-ONLY, enforced server-side in the projection (36c/M3 lifts it).
  // Whatever the capacity, the projection must NEVER emit an add-to-cart CTA for a made-to-order
  // Product — no month-slots-open state, no month-full state, may hand the UI a purchase control.
  it('D7: given ANY MADE_TO_ORDER capacity state, when resolved, then the CTA is ENQUIRE and never ADD_TO_CART (server-side)', () => {
    const monthFull = view({
      availabilityType: 'MADE_TO_ORDER',
      quantity: 0,
      capacity: { slotsRemainingThisMonth: 1, monthStart: new Date('2026-08-01T00:00:00.000Z') },
    });
    for (const v of [currentMonth(5), currentMonth(4), currentMonth(0), monthFull]) {
      expect(v.cta).toEqual(ENQUIRE_CTA);
      expect(v.cta.kind).not.toBe('ADD_TO_CART');
    }
  });
});

describe('PRE_ORDER (PRD §7.5 row 9, §7.8 rows 5–6)', () => {
  const RELEASE = new Date('2026-08-14T00:00:00.000Z');

  it('given allocation 8 releasing 14 Aug, when resolved, then the ACCENT badge, the dated sub-line, Pre-order, PreOrder schema', () => {
    const v = view({ availabilityType: 'PRE_ORDER', quantity: 8, releaseDate: RELEASE });
    expect(v.badge).toBe('Pre-order · releases 14 Aug');
    expect(v.badgeTone).toBe('ACCENT');
    expect(v.subLine).toBe(SUB_PRE_ORDER);
    expect(v.cta).toEqual(ENQUIRE_CTA);
    expect(v.quantityMax).toBe(8);
    expect(v.schemaAvailability).toBe(PRE_ORDER);
  });

  it('given allocation 12, when resolved, then the ceiling clamps at 10', () => {
    expect(
      view({ availabilityType: 'PRE_ORDER', quantity: 12, releaseDate: RELEASE }).quantityMax,
    ).toBe(10);
  });

  it('given the allocation exhausted (quantity − reserved = 0), when resolved, then Sold / Join the list / OutOfStock (AC-PDP-03, §7.8 row 6)', () => {
    const v = view({
      availabilityType: 'PRE_ORDER',
      quantity: 6,
      reservedQuantity: 6,
      releaseDate: RELEASE,
    });
    expect(v.badge).toBe('Sold');
    expect(v.cta).toEqual(ENQUIRE_CTA);
    expect(v.isPurchasable).toBe(false);
    expect(v.schemaAvailability).toBe(OUT_OF_STOCK);
  });

  it('given a null releaseDate (DB-impossible; total anyway), when resolved, then nothing is purchasable and no date is invented', () => {
    const v = view({ availabilityType: 'PRE_ORDER', quantity: 8, releaseDate: null });
    expect(v.isPurchasable).toBe(false);
    expect(v.cta.kind).toBe('ENQUIRE');
    expect(v.schemaAvailability).toBe(OUT_OF_STOCK);
    expect(v.subLine).toBeNull();
  });
});

describe('SOLD_ARCHIVED (PRD §7.5 row 10, §7.8 row 8, canon §5.2 — AC 5)', () => {
  it('given a March 2026 sale, when resolved, then Sold / found-a-home / COMMISSION primary / SoldOut / no stepper', () => {
    const v = view({
      availabilityType: 'SOLD_ARCHIVED',
      quantity: 0,
      soldAt: new Date('2026-03-15T10:00:00.000Z'),
    });
    expect(v.badge).toBe('Sold');
    expect(v.badgeTone).toBe('SOLD');
    expect(v.subLine).toBe(SUB_SOLD);
    expect(v.cta).toEqual(ENQUIRE_CTA);
    expect(v.showQuantityStepper).toBe(false);
    expect(v.quantityMax).toBeNull();
    expect(v.available).toBe(0);
    expect(v.isPurchasable).toBe(false);
    expect(v.schemaAvailability).toBe(SOLD_OUT);
  });

  it('given no recorded soldAt, when resolved, then no month is invented — the sub-line is null', () => {
    expect(view({ availabilityType: 'SOLD_ARCHIVED', quantity: 0 }).subLine).toBeNull();
  });

  it('given an IST/UTC boundary instant (23:00 UTC on 31 Mar = 04:30 IST on 1 Apr), when resolved, then the month is the Asia/Kolkata month', () => {
    const v = view({
      availabilityType: 'SOLD_ARCHIVED',
      quantity: 0,
      soldAt: new Date('2026-03-31T23:00:00.000Z'),
    });
    expect(v.subLine).toBe('This one found a home in April 2026.');
  });

  it('given a sold editioned member, when resolved, then the badge is still Sold — the type outranks the Edition', () => {
    const v = view({
      availabilityType: 'SOLD_ARCHIVED',
      quantity: 0,
      edition: { editionSize: 12, editionNumber: 3, availableCount: 3 },
      soldAt: new Date('2026-03-15T00:00:00.000Z'),
    });
    expect(v.badge).toBe('Sold');
  });
});
