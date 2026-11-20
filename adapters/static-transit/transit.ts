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

/**
 * The same honest, wide ranges for a studio that ships FROM the United States (the US-facing
 * build): domestic ground/priority 3–7 days, international lanes from the US.
 */
const TRANSIT_DAYS_FROM_US: Readonly<Record<string, TransitRange>> = Object.freeze({
  US: { minDays: 3, maxDays: 7 },
  CA: { minDays: 6, maxDays: 12 },
  GB: { minDays: 7, maxDays: 14 },
  AU: { minDays: 8, maxDays: 16 },
  DE: { minDays: 7, maxDays: 14 },
  FR: { minDays: 7, maxDays: 14 },
  IT: { minDays: 8, maxDays: 15 },
  ES: { minDays: 8, maxDays: 15 },
  NL: { minDays: 7, maxDays: 14 },
  IN: { minDays: 8, maxDays: 16 },
});

/** `shipsFrom` is the studio's country: 'IN' (the original India-first table) or 'US'. */
export function createStaticTransitEstimator(shipsFrom: 'IN' | 'US' = 'IN'): TransitEstimator {
  const table = shipsFrom === 'US' ? TRANSIT_DAYS_FROM_US : TRANSIT_DAYS_BY_COUNTRY;
  return {
    estimateTransit(destinationCountry: string): TransitRange | null {
      return table[destinationCountry.toUpperCase()] ?? null;
    },
  };
}
