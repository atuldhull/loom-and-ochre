import type { AvailabilityType } from '../catalog/types';
import type { EpochDay, StudioClosure } from './calendar';
import {
  dispatchDay,
  epochDayToUtcDate,
  istEpochDay,
  monthNameOf,
  sameCivilMonth,
} from './calendar';
import type { TransitRange } from './ports';

/**
 * core/shipping/delivery-promise — the date, never a speed (NN-05, phase 9a §2.2).
 *
 * `window = startDate + leadTimeDays (per calendar.ts's dispatch rule) + carrier transit
 * (per destination) + Setting.deliveryBufferDays` — rendered by 9b always as a DATE RANGE,
 * never "ships in 3–5 days". All arithmetic is Asia/Kolkata from an injected `today`;
 * no `new Date()` in core/ (AC 7: identical output under any server TZ).
 *
 * The em dash and the en dash in DEGRADED_DELIVERY_COPY are literal U+2014 / U+2013 glyphs
 * (repo trap #5 — verify the bytes after touching those lines; tests pin the strings).
 */

export type DeliveryPromise =
  | { kind: 'SHIPS_BY'; shipBy: Date; arriveFrom: Date; arriveTo: Date } // OOAK, LIMITED_STOCK
  | {
      kind: 'MADE_BY';
      madeBy: Date;
      arriveFrom: Date;
      arriveTo: Date;
      why: string | null;
      monthFullPrefix: string | null;
    }
  | { kind: 'RELEASES'; releasesOn: Date; arriveFrom: Date; arriveTo: Date }
  | { kind: 'SHIP_DATE_ONLY'; shipBy: Date } // no destination known
  | { kind: 'CARRIER_DEGRADED'; shipBy: Date } // transit estimator unavailable
  | { kind: 'NONE' }; // SOLD_ARCHIVED / nothing purchasable

/**
 * The two §7.6.2 degraded sentences, VERBATIM (row 4 and the DEGRADED error state — the one
 * permitted place a speed appears, explicitly labelled as an estimate). `{shipBy}` is the
 * computed date (the dates are computed, the words are locked); `[Enter your pincode]` is
 * the control 9b renders in that slot. Do not paraphrase.
 */
export const DEGRADED_DELIVERY_COPY = Object.freeze({
  SHIP_DATE_ONLY: 'Ships by {shipBy}. [Enter your pincode] for an arrival date.',
  CARRIER_DEGRADED:
    "Ships by {shipBy}. I can't compute the arrival date right now — the courier's system is down. It is normally 2–4 days to a metro from dispatch, and you will get the exact tracked date in your confirmation email.",
});

export type DeliveryPromiseInput = {
  readonly availabilityType: AvailabilityType;
  readonly leadTimeDays: number;
  /** `Product.leadTimeWhy` — her sentence or null. NEVER generated (phase 9a §2.2). */
  readonly leadTimeWhy: string | null;
  /** PRE_ORDER only — the calendar date, as a UTC-midnight Date. */
  readonly releaseDate: Date | null;
  /**
   * MADE_TO_ORDER only — the same `monthStart` the badge and the CTA read (§2.3):
   * `today` while the current month has slots; the first dispatchable day of the promised
   * month when the current one is full.
   */
  readonly capacity: { readonly monthStart: Date } | null;
  /** From `resolveAvailability` — false (or SOLD_ARCHIVED) ⇒ `NONE`, no delivery line. */
  readonly isPurchasable: boolean;
  /** Injected. Asia/Kolkata civil date. */
  readonly today: Date;
  /** `Setting.studioClosureDates`. */
  readonly closures: readonly StudioClosure[];
  /** `Setting.deliveryBufferDays` (2). */
  readonly bufferDays: number;
  /**
   * The transit read, resolved by the caller through the `TransitEstimator` port:
   * a range · null (destination unknown → SHIP_DATE_ONLY) · 'UNAVAILABLE' (the estimator
   * failed → CARRIER_DEGRADED).
   */
  readonly transit: TransitRange | 'UNAVAILABLE' | null;
};

export function composeDeliveryPromise(input: DeliveryPromiseInput): DeliveryPromise {
  // Canon §5.1: SOLD_ARCHIVED has no delivery line — and nothing unpurchasable may promise
  // a date (a promise nobody can act on is theatre).
  if (input.availabilityType === 'SOLD_ARCHIVED' || !input.isPurchasable) {
    return { kind: 'NONE' };
  }

  const today = istEpochDay(input.today);

  // ── startDate — the §2.2 trap ─────────────────────────────────────────────────────────
  let start: EpochDay = today;
  let leadTimeDays = input.leadTimeDays;
  let monthFullPrefix: string | null = null;

  if (input.availabilityType === 'PRE_ORDER') {
    // Canon §5.1: PRE_ORDER lead time is 0 FROM releaseDate — the window starts there.
    // A PRE_ORDER without a release date is DB-impossible (chk_product_pre_order_release_date);
    // stay total: no date means no promise, never an invented one.
    if (input.releaseDate === null) return { kind: 'NONE' };
    start = istEpochDay(input.releaseDate);
    leadTimeDays = 0;
  } else if (input.availabilityType === 'MADE_TO_ORDER') {
    // The promised month's start — READ from §2.3, never computed here. When it is a later
    // month than today's, the badge said "{Month} slots", the CTA said "Add to cart ·
    // {Month}", and this line must not contradict them (a badge that says September over a
    // July made-by date is the page lying to itself).
    if (input.capacity === null) return { kind: 'NONE' };
    const monthStart = istEpochDay(input.capacity.monthStart);
    if (!sameCivilMonth(monthStart, today)) {
      start = monthStart;
      // §7.6.1 row 3, verbatim shape: "August is full." names the CURRENT month.
      monthFullPrefix = `${monthNameOf(today)} is full.`;
    }
  }

  // ── The dispatch date — never a Sunday, closures shift it (FR-PDP-010) ─────────────────
  const dispatch = dispatchDay(start, leadTimeDays, input.closures);
  const shipBy = epochDayToUtcDate(dispatch);

  // ── Destination honesty (§7.6.2) ────────────────────────────────────────────────────────
  if (input.transit === null) return { kind: 'SHIP_DATE_ONLY', shipBy };
  if (input.transit === 'UNAVAILABLE') return { kind: 'CARRIER_DEGRADED', shipBy };

  // ── The arrival RANGE: transit + buffer on both bounds (§7.6.1) ─────────────────────────
  const arriveFrom = epochDayToUtcDate(dispatch + input.transit.minDays + input.bufferDays);
  const arriveTo = epochDayToUtcDate(dispatch + input.transit.maxDays + input.bufferDays);

  switch (input.availabilityType) {
    case 'ONE_OF_A_KIND':
    case 'LIMITED_STOCK':
      return { kind: 'SHIPS_BY', shipBy, arriveFrom, arriveTo };
    case 'MADE_TO_ORDER':
      return {
        kind: 'MADE_BY',
        madeBy: shipBy,
        arriveFrom,
        arriveTo,
        // AC-PDP-07: the *why* renders whenever the lead time exceeds 5 working days AND the
        // column has a value. Null stays null — an invented reason is a lie about how the
        // object is made.
        why: leadTimeDays > 5 && input.leadTimeWhy !== null ? input.leadTimeWhy : null,
        monthFullPrefix,
      };
    case 'PRE_ORDER':
      return {
        kind: 'RELEASES',
        // The release DATE is what the line names; the dispatch roll (a Sunday release
        // dispatches Monday) lives in the arrival window, honestly.
        releasesOn: input.releaseDate as Date,
        arriveFrom,
        arriveTo,
      };
    /* v8 ignore next 3 — SOLD_ARCHIVED returned NONE above; the switch stays total. */
    default:
      return { kind: 'NONE' };
  }
}
