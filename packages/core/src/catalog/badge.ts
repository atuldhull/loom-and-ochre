import type { BadgeInput } from './types';
import { formatShortDate } from './price-format';

/**
 * core/catalog/badge — the ONE home of availability badge copy, verbatim from PRD §7.5
 * (which PRD §9 names as the single badge table for the whole product; canon §5.1 carries the
 * same strings). At most ONE badge per card/PDP. NN-02: scarcity is stated, never staged —
 * the count appears only when it is true AND 2 ≤ available ≤ 5, never fabricated, rounded or
 * bucketed. Both the PLP card (phase 7) and the PDP buy box (phase 9) read THIS function —
 * a second badge function anywhere is a build failure (AC-PLP-05).
 *
 * Phase 9a (ESC-01, adjudicated by the 9a phase file §1.1 item 2): PRD §7.5 outranks phase
 * 7's reading of canon §5.1 —
 *   - LIMITED_STOCK above the ≤5 threshold now reads `Small batch` (phase 7 returned null);
 *   - LIMITED_STOCK / PRE_ORDER at available = 0 now read `Sold` (AC-PDP-03 — the
 *     auto-transition to SOLD_ARCHIVED runs in the order transaction, but the projection
 *     never renders a purchasable badge over zero availability);
 *   - MADE_TO_ORDER gains the two capacity rows (`· {n} {Month} slots left` / `· {Month}
 *     slots`) when the caller passes the capacity read — the PLP card passes none and keeps
 *     the plain `Made to order` (PRD §11.5.3 keys the capacity rows on the buy box).
 *
 * The `DOT` constant is a LITERAL U+00B7 glyph (repo trap #5: the Edit tool mangles such
 * bytes — verify the bytes after touching that line; a test pins the exact badge strings).
 */

const DOT = '·'; // canon's badge separator, literal U+00B7: `Edition of 12 <dot> No. 7`

/**
 * Every badge and sub-line sentence, copied character-for-character from the PRD §7.5 table
 * (the `{...}` slots are the parameterised dates/counts/months — the words are locked;
 * substituted wording is a build failure, phase 9a §2.1). Frozen: copy is an API here.
 */
export const BADGE_COPY = Object.freeze({
  badge: Object.freeze({
    ONE_OF_ONE: 'One of one',
    EDITION_OF: `Edition of {editionSize} ${DOT} No. {editionNumber}`,
    SMALL_BATCH: 'Small batch',
    SMALL_BATCH_COUNT: `Small batch ${DOT} {available} of {batchSize} remaining`,
    LAST_ONE: 'Last one',
    MADE_TO_ORDER: 'Made to order',
    MADE_TO_ORDER_SLOTS_LEFT: `Made to order ${DOT} {slotsRemaining} {month} slots left`,
    MADE_TO_ORDER_MONTH_FULL: `Made to order ${DOT} {month} slots`,
    PRE_ORDER: `Pre-order ${DOT} releases {date}`,
    SOLD: 'Sold',
  }),
  subLine: Object.freeze({
    ONE_OF_ONE:
      'There is one of these and there will not be another. A similar piece can be commissioned, but it will not be this one.',
    // PRD §7.5 prints this sentence verbatim for the editioned row; the phase file (§2.1)
    // pins that ONLY month names and the PRE_ORDER date are parameterised — so "Eleven"
    // stays literal (true for the one seeded Edition of 12; flagged for the Lead PM).
    EDITION_OF: 'Signed and numbered on the back. Eleven others exist; none is identical.',
    SMALL_BATCH:
      'Made in one dye lot. When this lot is gone, the next will be a close sibling, not an identical twin.',
    LAST_ONE: 'This is the last of this lot.',
    MADE_TO_ORDER: 'I start making this after you order. It is not sitting on a shelf.',
    MADE_TO_ORDER_MONTH_FULL:
      '{currentMonth} is full. If you order today, I start in {nextMonth} — the date below is the real one.',
    PRE_ORDER:
      'This is already made (or already scheduled). You are buying it before it is released on {date}.',
    SOLD: 'This one found a home in {monthYear}.',
  }),
});

/** Fill a BADGE_COPY template's `{slot}`s. The words never change; only the slots do. */
export function fillCopy(template: string, slots: Record<string, string>): string {
  return template.replace(/\{([a-zA-Z]+)\}/g, (whole, name: string) => slots[name] ?? whole);
}

/**
 * The one number on this page that can lie, defined once. `reservedQuantity` is held by
 * someone mid-checkout; those pieces are not available to this visitor — rendering raw
 * `quantity` would say "5 remaining" while 3 sit in checkouts, a fabricated count (NN-02,
 * FR-SRCH-003). 7B uses THIS for the badge AND for the Availability facet counts.
 * MADE_TO_ORDER is not tracked (canon §5.1) — never compute `available` for it.
 */
export function availableQuantity(inventory: {
  readonly quantity: number;
  readonly reservedQuantity: number;
}): number {
  return Math.max(0, inventory.quantity - inventory.reservedQuantity);
}

/**
 * Returns at most ONE badge, or null (only the DB-impossible PRE_ORDER-without-a-date case —
 * no date means no badge, never an invented one). `p.available` IS the `availableQuantity`
 * above; `p.edition.editionSize` comes off the `Edition` entity, never a scalar on the
 * Product (DM-13). `p.capacity` is the PDP buy box's capacity read (phase 9a §2.3) — the
 * PLP card passes none.
 */
export function availabilityBadge(p: BadgeInput): string | null {
  switch (p.availabilityType) {
    case 'ONE_OF_A_KIND':
      // AC-PDP-03's floor: zero availability never renders a purchasable badge. For
      // ONE_OF_A_KIND this is transitional-only (T1 archives it in the order transaction).
      if (p.available === 0) return BADGE_COPY.badge.SOLD;
      // The editioned badge needs BOTH halves; a member without its number (impossible under
      // DM-13's UNIQUE, but this function is total) falls back to the plain truth.
      return p.edition !== null && p.editionNumber !== null
        ? fillCopy(BADGE_COPY.badge.EDITION_OF, {
            editionSize: String(p.edition.editionSize),
            editionNumber: String(p.editionNumber),
          })
        : BADGE_COPY.badge.ONE_OF_ONE;

    case 'LIMITED_STOCK': {
      // AC-PDP-03: a still-LIMITED_STOCK Product at available = 0 is a real state (the
      // auto-transition is the order transaction's job) and it reads `Sold`.
      if (p.available === 0) return BADGE_COPY.badge.SOLD;
      if (p.available === 1) return BADGE_COPY.badge.LAST_ONE;
      if (p.available <= 5 && p.batchSize !== null) {
        // NN-02 / §7-local FR-PDP-008: the count renders only at 2..5, and only true.
        return fillCopy(BADGE_COPY.badge.SMALL_BATCH_COUNT, {
          available: String(p.available),
          batchSize: String(p.batchSize),
        });
      }
      // Above 5 — or a lot whose original size was never recorded (batchSize null): never
      // guess a denominator. PRD §7.5: `Small batch`, no count (ESC-01).
      return BADGE_COPY.badge.SMALL_BATCH;
    }

    case 'MADE_TO_ORDER': {
      if (p.capacity !== undefined && p.capacity !== null) {
        if (p.capacity.isMonthFull) {
          // PRD §7.5 row 7: `Made to order · September slots` — the month is the one the
          // studio will actually START in (the same monthStart the CTA and promise read).
          return fillCopy(BADGE_COPY.badge.MADE_TO_ORDER_MONTH_FULL, {
            month: p.capacity.monthName,
          });
        }
        if (p.capacity.slotsRemaining >= 1 && p.capacity.slotsRemaining <= 4) {
          // PRD §7.5 row 8: `Made to order · 4 August slots left` — only when true (NN-02).
          // Zero slots is not a count worth advertising; the projection refuses the sale
          // instead (the defensive floor in availability.ts) and the badge stays plain.
          return fillCopy(BADGE_COPY.badge.MADE_TO_ORDER_SLOTS_LEFT, {
            slotsRemaining: String(p.capacity.slotsRemaining),
            month: p.capacity.monthName,
          });
        }
      }
      return BADGE_COPY.badge.MADE_TO_ORDER;
    }

    case 'PRE_ORDER':
      // Allocation exhausted before release (T5 is the cron's job) — `Sold` (AC-PDP-03).
      if (p.available === 0) return BADGE_COPY.badge.SOLD;
      // The DB CHECK (chk_product_lead_time, 0006) guarantees a releaseDate for PRE_ORDER;
      // stay total anyway — no date means no badge, never an invented one.
      return p.releaseDate === null
        ? null
        : fillCopy(BADGE_COPY.badge.PRE_ORDER, { date: formatShortDate(p.releaseDate) });

    case 'SOLD_ARCHIVED':
      return BADGE_COPY.badge.SOLD; // quiet Graphite, never red, never a stamp (canon §5.2)
  }
}
