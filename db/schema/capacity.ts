import { foreignKey, index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

import { appendOnlyColumns } from './_columns';
import { capacityBookingSource } from './enums';
import { product } from './catalogue';
import { orderLine } from './orders';

/**
 * CapacityBooking (PRD §11.5.5.1 — proposed canon entity X-22; created EARLY by phase 9a
 * §2.3, Lead-PM flag). A slot of the maker's month, taken by money or by a written promise —
 * never by browsing. Exactly the PRD's column list: id, orderLineId, productId, isoWeek,
 * isoMonth, source, createdAt, releasedAt — NOT `universalColumns`: bookings are RELEASED,
 * never soft-deleted (`releasedAt` set; every count in the PRD means `releasedAt IS NULL`),
 * so the ledger carries no update/delete machinery and no `set_updated_at` trigger.
 *
 * THIS PHASE ONLY READS IT (slotsRemaining = capacitySlotsPerMonth − open bookings for the
 * month). Deliberately NOT built here, by order of the phase file: the weekly-WIP CHECK/
 * trigger (§11.5.5.1's constraint table — phase 24's transaction is what needs it), the
 * §11.5.2 scheduler, and every writer (phases 20 / 24 / 36). Phase 36 expects to find the
 * table already here.
 */
export const capacityBooking = pgTable(
  'CapacityBooking',
  {
    ...appendOnlyColumns,
    // One line, one booking, forever — the UNIQUE below is what makes the phase-24 insert
    // idempotent under a webhook replay or a double-submit (07 §9.16). Nullable: a QUOTE
    // booking backs a DRAFT Order's line that may not exist yet, and the seed's fixture
    // bookings carry no line.
    orderLineId: uuid('orderLineId'),
    // Denormalised deliberately (PRD §11.5.5.1): the per-product monthly cap counts on it.
    productId: uuid('productId').notNull(),
    /** The scheduled start week, `'2026-W32'` (§11.5.2's output — phase 24 computes it). */
    isoWeek: text('isoWeek').notNull(),
    /** Derived from isoWeek's start date; STORED, not computed at read time (§11.5.5.1). */
    isoMonth: text('isoMonth').notNull(),
    source: capacityBookingSource('source').notNull(),
    /** Null = open. Bookings are released, never deleted — DM-04; the history is evidence. */
    releasedAt: timestamp('releasedAt', { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'fk_capacity_booking_order_line_id',
      columns: [table.orderLineId],
      foreignColumns: [orderLine.id],
    }),
    foreignKey({
      name: 'fk_capacity_booking_product_id',
      columns: [table.productId],
      foreignColumns: [product.id],
    }),
    index('idx_capacity_booking_order_line_id').on(table.orderLineId),
    index('idx_capacity_booking_product_id').on(table.productId),
    unique('uq_capacity_booking_order_line_id').on(table.orderLineId),
    // The one hot read this phase adds: open bookings per (product, month) — the buy box's
    // slotsRemaining count (§2.3). Partial: released bookings are history, not capacity.
    index('idx_capacity_booking_product_id_iso_month')
      .on(table.productId, table.isoMonth)
      .where(sql`"releasedAt" IS NULL`),
  ],
);
