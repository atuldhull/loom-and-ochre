/**
 * core/shipping — the PORTS (phase 9a §2.2). `core/` defines the interface; a vendor (or a
 * static table, which is not a vendor) implements it under `adapters/`. Phase 21's real rate
 * engine implements THIS SAME interface — do not fork a second transit port there.
 */

/** Carrier transit to a destination, in calendar days from dispatch — a range, never a point. */
export type TransitRange = {
  readonly minDays: number;
  readonly maxDays: number;
};

/**
 * Estimates carrier transit for a destination country (ISO 3166-1 alpha-2).
 * `null` = the destination is unknown to the estimator — the promise degrades to
 * `SHIP_DATE_ONLY` (PRD §7.6.2 row 4: never invent a date you cannot stand behind).
 * A thrown error = the estimator itself is unavailable — `CARRIER_DEGRADED` (§7.6.2's
 * DEGRADED state, the one permitted place a speed may appear).
 */
export type TransitEstimator = {
  estimateTransit(destinationCountry: string): TransitRange | null;
};
