import { civilOf, istEpochDay, monthNameOf, sameCivilMonth } from '../shipping/calendar';
import { availabilityBadge, BADGE_COPY, fillCopy } from './badge';
import type {
  AvailabilityInput,
  AvailabilityView,
  BadgeCapacity,
  BadgeTone,
  CtaState,
  SchemaAvailability,
} from './types';

/**
 * core/catalog/availability — the canon §5.1 row as a pure function (phase 9a §2.1).
 *
 * Pure, framework-free, clock-free (`today` is injected, read as an Asia/Kolkata civil
 * date). It EXTENDS phase 7's `core/catalog/badge.ts` — the badge string comes from
 * `availabilityBadge`/`BADGE_COPY`, never composed here — so the PLP card and the PDP buy
 * box can never disagree on a badge (AC-PLP-05).
 */

const SCHEMA = {
  IN_STOCK: 'https://schema.org/InStock',
  BACK_ORDER: 'https://schema.org/BackOrder',
  PRE_ORDER: 'https://schema.org/PreOrder',
  OUT_OF_STOCK: 'https://schema.org/OutOfStock',
  SOLD_OUT: 'https://schema.org/SoldOut',
} as const satisfies Record<string, SchemaAvailability>;

/**
 * The §17.11.3 availability mapping's URL half — THE single source (SEO-010 / SEO-25: "the
 * mapping table is implemented as ONE function"). `resolveAvailability` (the page) and
 * `core/seo`'s `toSchemaAvailability` (the JSON-LD today, the Phase-1.5 feed serialiser
 * later) both call THIS function, so the page and the markup can never drift (SD-B).
 *
 *  - `SOLD_ARCHIVED` → `SoldOut` — SoldOut is SOLD_ARCHIVED's value ALONE (9a's
 *    verifier-confirmed reading of §17.11.3).
 *  - `MADE_TO_ORDER` → `BackOrder` on BOTH capacity states, never `InStock` (SEO-43).
 *  - The TRANSITIONAL zeros (LIMITED_STOCK at 0 before the auto-transition, PRE_ORDER
 *    allocation exhausted) → `OutOfStock`.
 *  - `PRE_ORDER` with allocation → `PreOrder`; everything else live → `InStock`.
 */
export function schemaAvailabilityOf(
  availabilityType: AvailabilityInput['availabilityType'],
  facts: { readonly available: number; readonly hasRequiredDate: boolean },
): SchemaAvailability {
  if (availabilityType === 'SOLD_ARCHIVED') return SCHEMA.SOLD_OUT;
  if (availabilityType === 'MADE_TO_ORDER') return SCHEMA.BACK_ORDER;
  if (facts.available === 0 || !facts.hasRequiredDate) return SCHEMA.OUT_OF_STOCK;
  if (availabilityType === 'PRE_ORDER') return SCHEMA.PRE_ORDER;
  return SCHEMA.IN_STOCK;
}

/**
 * The PRD §7.8 CTA labels, verbatim, in one frozen map (constraint 3 — copy comes from
 * frozen const maps in core/, never a call-site string). `COMMISSION_SECONDARY` is §7.8
 * row 8's secondary CTA — 9b renders it beside the primary on SOLD_ARCHIVED PDPs.
 */
export const CTA_COPY = Object.freeze({
  /**
   * M1's ONLY CTA label (RELEASE-PLAN deviation D1). M1 is enquiry-only: there is no cart, no
   * waitlist and no commission flow, so every buy-box, sold, spotlight and journal CTA reads
   * this one honest label and lands the visitor on the contact page. Change it HERE, once — never
   * at a call site. The purchase labels below return with the cart in M2 (phase 17); MADE_TO_ORDER
   * stays enquiry-only even then (D7).
   */
  ENQUIRE: 'Enquire about this piece',
  ADD_TO_CART: 'Add to cart',
  /** §7.8 row 4 — the month is the one she will START in. */
  ADD_TO_CART_MONTH: 'Add to cart · {month}',
  PRE_ORDER: 'Pre-order',
  JOIN_THE_LIST: 'Join the list',
  WAITLIST: "Tell me when there's another",
  COMMISSION: 'Commission something similar',
  COMMISSION_SECONDARY: "Tell me when there's another",
});

/** `available` per the §2.1 table — never the raw quantity (PRD §7.7.1, §11.4, DM-07). */
function availableOf(input: AvailabilityInput): number {
  if (input.availabilityType === 'MADE_TO_ORDER') {
    // Not stock: the promised month's remaining slots ARE the availability (§11.5.3).
    return Math.max(0, input.capacity === null ? 0 : input.capacity.slotsRemainingThisMonth);
  }
  return Math.max(0, input.quantity - input.reservedQuantity);
}

/** The pre-derived capacity read the badge consumes (badge.ts stays date-free). */
function badgeCapacityOf(input: AvailabilityInput): BadgeCapacity | null {
  if (input.availabilityType !== 'MADE_TO_ORDER' || input.capacity === null) return null;
  const monthStart = istEpochDay(input.capacity.monthStart);
  return {
    slotsRemaining: Math.max(0, input.capacity.slotsRemainingThisMonth),
    monthName: monthNameOf(monthStart),
    isMonthFull: !sameCivilMonth(monthStart, istEpochDay(input.today)),
  };
}

/** `"March 2026"` — the SOLD_ARCHIVED sub-line month (canon §5.2 — the month is `soldAt`). */
function monthYearOf(instant: Date): string {
  const day = istEpochDay(instant);
  return `${monthNameOf(day)} ${String(civilOf(day).year)}`;
}

export function resolveAvailability(input: AvailabilityInput): AvailabilityView {
  const available = availableOf(input);
  const capacity = badgeCapacityOf(input);
  const isSoldArchived = input.availabilityType === 'SOLD_ARCHIVED';
  // A PRE_ORDER without a releaseDate is DB-impossible (chk_product_pre_order_release_date);
  // the total-function floor treats it as the allocation-exhausted presentation — nothing is
  // ever purchasable without a date it can promise (NN-05).
  const hasRequiredDate = input.availabilityType !== 'PRE_ORDER' || input.releaseDate !== null;
  const isPurchasable = !isSoldArchived && available > 0 && hasRequiredDate;

  // ── The badge — from badge.ts, the ONE badge implementation (AC-PLP-05) ─────────────────
  const badge =
    availabilityBadge({
      availabilityType: input.availabilityType,
      available,
      batchSize: input.batchSize,
      edition: input.edition === null ? null : { editionSize: input.edition.editionSize },
      editionNumber: input.edition === null ? null : input.edition.editionNumber,
      releaseDate: input.releaseDate,
      capacity,
    }) ?? // Total-function floor: only the DB-impossible PRE_ORDER-without-a-date returns
    // null from badge.ts; the buy box never renders an empty badge, so it reads `Sold`
    // (nothing purchasable can be promised without a date).
    BADGE_COPY.badge.SOLD;

  // ── Tone (§2.1 table) ────────────────────────────────────────────────────────────────────
  let badgeTone: BadgeTone = 'INK';
  if (badge === BADGE_COPY.badge.SOLD) badgeTone = 'SOLD';
  else if (capacity !== null && capacity.isMonthFull) badgeTone = 'WARNING';
  else if (input.availabilityType === 'PRE_ORDER') badgeTone = 'ACCENT';

  // ── Sub-line (PRD §7.5, one exact sentence per row, from BADGE_COPY) ────────────────────
  const subLine = subLineOf(input, available, capacity);

  // ── CTA — M1 is ENQUIRY-ONLY (RELEASE-PLAN deviations D1 + D7) ───────────────────────────
  // There is no cart, no waitlist and no commission flow in M1, so the ONE honest affordance
  // for EVERY state — available, sold, pre-order, made-to-order, out-of-stock — is to enquire
  // and reach a human. The §7.8 purchase/waitlist/commission CTA machine returns in M2 (phase
  // 17); MADE_TO_ORDER stays enquiry-only even then (D7). Enforced server-side, here, so no
  // surface can render a control that lies about what the shop can do.
  const cta: CtaState = { label: CTA_COPY.ENQUIRE, kind: 'ENQUIRE' };

  // ── Quantity ceilings (PRD §7.7.1, AC-PDP-05a) — clamped to a floor of 0, never negative ─
  let quantityMax: number | null = null;
  if (isPurchasable) {
    if (input.availabilityType === 'LIMITED_STOCK' || input.availabilityType === 'PRE_ORDER') {
      quantityMax = Math.min(available, 10);
    } else if (input.availabilityType === 'MADE_TO_ORDER') {
      quantityMax = Math.min(available, 5);
    }
    // ONE_OF_A_KIND: no quantity control at all — quantity is fixed at 1 (§7.7.1).
  }
  const showQuantityStepper = quantityMax !== null;

  // ── schema.org availability — PRD §17.11.3, the single source (SEO-010): the extracted
  // `schemaAvailabilityOf`, which phase 10D's JSON-LD calls too (SEO-25's ONE function) ────
  const schemaAvailability = schemaAvailabilityOf(input.availabilityType, {
    available,
    hasRequiredDate,
  });

  return {
    badge,
    badgeTone,
    subLine,
    cta,
    showQuantityStepper,
    quantityMax,
    available,
    isPurchasable,
    schemaAvailability,
  };
}

function subLineOf(
  input: AvailabilityInput,
  available: number,
  capacity: BadgeCapacity | null,
): string | null {
  switch (input.availabilityType) {
    case 'ONE_OF_A_KIND':
      // Transitional zero (T1 archives it in the same transaction): a Sold badge with no
      // soldAt has no honest sentence — null beats an invented one.
      if (available === 0) return null;
      return input.edition !== null ? BADGE_COPY.subLine.EDITION_OF : BADGE_COPY.subLine.ONE_OF_ONE;

    case 'LIMITED_STOCK':
      if (available === 0) return null; // transitional Sold — no "found a home" without a soldAt
      if (available === 1) return BADGE_COPY.subLine.LAST_ONE;
      return BADGE_COPY.subLine.SMALL_BATCH;

    case 'MADE_TO_ORDER':
      if (capacity !== null && capacity.isMonthFull) {
        return fillCopy(BADGE_COPY.subLine.MADE_TO_ORDER_MONTH_FULL, {
          currentMonth: monthNameOf(istEpochDay(input.today)),
          nextMonth: capacity.monthName,
        });
      }
      // PRD §7.5's "≤ 4 slots left" row prints no distinct sentence in its sub-line column
      // (the cell is the NN-02 note "Only when true") — the plain MADE_TO_ORDER sentence
      // stands beneath the counted badge. Assumption, flagged in the 9a report.
      return BADGE_COPY.subLine.MADE_TO_ORDER;

    case 'PRE_ORDER': {
      if (available === 0 || input.releaseDate === null) return null;
      // "released on 14 August" — day + full month name, parameterised from releaseDate;
      // the words are not (§7.5, phase 9a §2.1).
      const releaseDay = istEpochDay(input.releaseDate);
      return fillCopy(BADGE_COPY.subLine.PRE_ORDER, {
        date: `${String(civilOf(releaseDay).dayOfMonth)} ${monthNameOf(releaseDay)}`,
      });
    }

    case 'SOLD_ARCHIVED':
      // Canon §5.2 — "This one found a home in March 2026." The month is soldAt's; a sold
      // Product with no recorded soldAt says nothing rather than inventing a month.
      return input.soldAt === null
        ? null
        : fillCopy(BADGE_COPY.subLine.SOLD, { monthYear: monthYearOf(input.soldAt) });
  }
}
