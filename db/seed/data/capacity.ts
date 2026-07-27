import { civilOf, isoDateToEpochDay, istEpochDay } from '@repo/core';
import { sql } from 'drizzle-orm';

import type { Tx } from '../../human-codes';
import { capacityBooking } from '../../schema/capacity';
import { seedToday } from '../clock';
import { seedId } from '../ids';
import { seedProductId } from './products';

/**
 * Phase 9a §2.4 — the fixture CapacityBooking rows. The ledger's WRITERS are phases 20/24/36;
 * these rows exist so the two capacity-facing badge states are seeded truths, not test-time
 * fabrications:
 *
 *   - `a-lotus-pichwai-to-order` (capacitySlotsPerMonth = 1, the fixture phase 6 marked
 *     "current month full"): ONE open booking in the current month → slotsRemainingThisMonth
 *     = 0 → the buy box promises the NEXT month (badge `Made to order · {NextMonth} slots`,
 *     WARNING).
 *   - `a-small-godna-study-to-order` (capacitySlotsPerMonth = 6): TWO open bookings in the
 *     current month → exactly 4 slots left → the `Made to order · 4 {Month} slots left`
 *     badge.
 *
 * No fixture exhausts the 3-month horizon (`mtoHorizonMonths`) — the lotus pichwai's next
 * month is always free, so `MTO_HORIZON_EXHAUSTED` stays a test-only state (§2.3).
 *
 * Idempotent AND month-following: ids are deterministic per (product, ordinal) — NOT per
 * month — and the upsert re-affirms isoWeek/isoMonth/releasedAt, so a re-seed MOVES the
 * fixture bookings into the seed-day's month rather than accreting stale ones (the 06b
 * inventory re-affirm posture: seed rows are fixtures; the phase that first writes real
 * bookings at runtime must revisit the re-seed posture). `source = 'ORDER'` with a null
 * `orderLineId`: a fixture slot, honestly line-less — the UNIQUE treats NULLs as distinct.
 *
 * The one clock read stays in clock.ts (`seedToday()`, start-of-day UTC); a UTC-midnight
 * instant maps to the SAME Asia/Kolkata civil date (+05:30), so the isoMonth here is the
 * month the PDP's IST read will count.
 */

type SeedBooking = {
  readonly productSlug: string;
  readonly ordinal: number;
};

const SEED_BOOKINGS: readonly SeedBooking[] = [
  { productSlug: 'a-lotus-pichwai-to-order', ordinal: 1 }, // fills its 1-slot month
  { productSlug: 'a-small-godna-study-to-order', ordinal: 1 }, // 6 − 2 = exactly 4 left
  { productSlug: 'a-small-godna-study-to-order', ordinal: 2 },
];

export const seedCapacityBookingId = (productSlug: string, ordinal: number): string =>
  seedId('capacity-booking', `${productSlug}:${String(ordinal)}`);

/** `'2026-W29'` — the ISO-8601 week of an epoch day (Thursday decides the week-year). */
export function isoWeekOfEpochDay(epochDay: number): string {
  const mondayIndex = (((epochDay + 3) % 7) + 7) % 7; // 1970-01-01 was a Thursday
  const thursday = epochDay - mondayIndex + 3;
  const weekYear = civilOf(thursday).year;
  const jan1 = isoDateToEpochDay(`${String(weekYear)}-01-01`);
  const week = Math.floor((thursday - jan1) / 7) + 1;
  return `${String(weekYear)}-W${String(week).padStart(2, '0')}`;
}

/** `'2026-07'` — the isoMonth key of an epoch day (PRD §11.5.5.1: stored, not computed). */
export function isoMonthOfEpochDay(epochDay: number): string {
  const { year, month } = civilOf(epochDay);
  return `${String(year)}-${String(month).padStart(2, '0')}`;
}

export async function seedCapacityBookings(tx: Tx): Promise<void> {
  const today = istEpochDay(seedToday());
  const isoWeek = isoWeekOfEpochDay(today);
  const isoMonth = isoMonthOfEpochDay(today);

  const rows = SEED_BOOKINGS.map((booking) => ({
    id: seedCapacityBookingId(booking.productSlug, booking.ordinal),
    orderLineId: null,
    productId: seedProductId(booking.productSlug),
    isoWeek,
    isoMonth,
    source: 'ORDER' as const,
    releasedAt: null,
  }));

  await tx
    .insert(capacityBooking)
    .values(rows)
    .onConflictDoUpdate({
      target: capacityBooking.id,
      set: {
        productId: sql`excluded."productId"`,
        isoWeek: sql`excluded."isoWeek"`,
        isoMonth: sql`excluded."isoMonth"`,
        source: sql`excluded."source"`,
        releasedAt: sql`excluded."releasedAt"`,
      },
    });
}
