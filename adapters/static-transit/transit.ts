import type { TransitEstimator, TransitRange } from '@repo/core';

/**
 * adapters/static-transit — the `core/shipping` `TransitEstimator` port over a static
 * per-country day-range table (phase 9a §2.2). A static table is not a vendor, so no vendor
 * name appears anywhere here; phase 21's real rate engine (Shiprocket-fed zones, weight
 * bands) implements the SAME port and replaces this file's table — do not grow a rate, a
 * zone or a weight band into it.
 *
 * The ranges are deliberately wide, honest estimates in calendar days from dispatch —
 * PLACEHOLDER-REALISTIC like the seed's prices, and flagged in the 9a report. India's 3–7
 * is the range the delivery-promise tests pin (canon §5.1's worked example: made by 24 Jul
 * → arrives 29 Jul – 2 Aug, with the 2-day buffer on both bounds). A country not in the
 * table returns null and the buy box degrades to SHIP_DATE_ONLY (§7.6.2 row 4) — we do not
 * invent a date we cannot stand behind.
 */
const TRANSIT_DAYS_BY_COUNTRY: Readonly<Record<string, TransitRange>> = Object.freeze({
  IN: { minDays: 3, maxDays: 7 },
  // The D1 international lanes, wide until phase 21 has real carrier data:
  US: { minDays: 8, maxDays: 16 },
  GB: { minDays: 7, maxDays: 14 },
  CA: { minDays: 9, maxDays: 18 },
  AU: { minDays: 9, maxDays: 18 },
  SG: { minDays: 5, maxDays: 10 },
  AE: { minDays: 5, maxDays: 10 },
  DE: { minDays: 8, maxDays: 15 },
  FR: { minDays: 8, maxDays: 15 },
  IT: { minDays: 8, maxDays: 16 },
  ES: { minDays: 8, maxDays: 16 },
  NL: { minDays: 8, maxDays: 15 },
});

export function createStaticTransitEstimator(): TransitEstimator {
  return {
    estimateTransit(destinationCountry: string): TransitRange | null {
      return TRANSIT_DAYS_BY_COUNTRY[destinationCountry.toUpperCase()] ?? null;
    },
  };
}
