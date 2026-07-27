import { sql } from 'drizzle-orm';
import {
  bigint,
  char,
  check,
  boolean,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { citext, universalColumns } from './_columns';
import { piece, productVariant } from './catalogue';
import { customer } from './customer';
import { availabilityType, reservationStatus } from './enums';

/**
 * The three cart tables (canon §8.2 #11–#13, PRD §20.4.5). Phase 5b — TABLES ONLY: no cart
 * logic (phases 17/18), no coupon application (phase 22), and NO reservation engine — no
 * FOR UPDATE, no decrement, no expiry sweep, no re-anchoring to sessionExpiresAt +
 * reservationGraceMinutes (AMENDMENT-01 §6). Phase 20 owns every line of that; 5b gives it
 * the tables and the partial unique index it will lean on, and stops.
 *
 * SQL-only, in 0013 and deliberately NOT mirrored here (phase 4's convention):
 * - `uq_reservation_pieceid_active` — partial UNIQUE ("pieceId") WHERE "status" = 'ACTIVE':
 *   one live reservation per Piece — the guard the whole reservation engine leans on.
 * - `fk_<table>_deleted_by` → "AdminUser"."id" on all three tables.
 */

/**
 * Cart (canon #11) — persists 30 days (Setting.cartExpiryDays). Totals are recomputed
 * server-side on every read — never trusted from the client.
 */
export const cart = pgTable(
  'Cart',
  {
    ...universalColumns,
    // The opaque HttpOnly; Secure; SameSite=Lax cookie value — never rendered, never in a
    // URL, never customer-facing. The one deliberate uuid in the "identifiers" family
    // (phase 5b §2.2); 5d's test asserts it stays uuid.
    token: uuid('token').notNull(),
    customerId: uuid('customerId'), // NULL ⇒ GUEST — guest checkout is never blocked, never nagged
    currency: char('currency', { length: 3 }).notNull(), // ISO-4217; v1 domain INR | USD | GBP | EUR (D1)
    isGift: boolean('isGift').notNull(), // hides prices, opens the Gift Note, relabels shipping "Recipient's address"
    // FK to GiftNote.id is `fk_cart_giftnoteid`, declared SQL-only in 0014 (phase 5c — the
    // name is the 5c phase file's, verbatim). The column stays a bare uuid in Drizzle so
    // cart.ts never imports orders.ts (phase 5c §2.4's sanctioned option).
    giftNoteId: uuid('giftNoteId'),
    couponCode: citext('couponCode'), // citext: SUMMER10 and summer10 are the same code
    expiresAt: timestamp('expiresAt', { withTimezone: true }).notNull(), // +30 days
  },
  (table) => [
    unique('uq_cart_token').on(table.token),
    foreignKey({
      name: 'fk_cart_customer_id',
      columns: [table.customerId],
      foreignColumns: [customer.id],
    }),
    index('idx_cart_customer_id').on(table.customerId),
    index('idx_cart_expires_at').on(table.expiresAt),
  ],
);

/**
 * CartLine (canon #12) — n:1 Cart, n:1 ProductVariant. `unitPriceMinorAtAdd` is for change
 * detection ONLY — the authoritative price is re-read at checkout (§14.6 step 9).
 */
export const cartLine = pgTable(
  'CartLine',
  {
    ...universalColumns,
    cartId: uuid('cartId').notNull(),
    variantId: uuid('variantId').notNull(),
    quantity: integer('quantity').notNull(), // forced to 1 for ONE_OF_A_KIND — cart logic, phase 17
    // DM-01: bigint minor units. The name is canon's own (§8.2 #12) — the currency is the
    // Cart's. Change detection only; never the price that is charged.
    unitPriceMinorAtAdd: bigint('unitPriceMinorAtAdd', { mode: 'bigint' }).notNull(),
    personalisationText: text('personalisationText'), // [BLOCKED: OQ-12] — column only, NO behaviour behind it
    lineAvailabilityType: availabilityType('lineAvailabilityType').notNull(), // snapshot at add-time
  },
  (table) => [
    check('chk_cartline_quantity_positive', sql`"quantity" > 0`),
    foreignKey({
      name: 'fk_cart_line_cart_id',
      columns: [table.cartId],
      foreignColumns: [cart.id],
    }),
    index('idx_cart_line_cart_id').on(table.cartId),
    foreignKey({
      name: 'fk_cart_line_variant_id',
      columns: [table.variantId],
      foreignColumns: [productVariant.id],
    }),
    index('idx_cart_line_variant_id').on(table.variantId),
  ],
);

/**
 * Reservation (canon #13, AMENDMENT-01 §6) — created at CHECKOUT START (+20 min), never at
 * add-to-cart; re-anchored at hand-off to sessionExpiresAt + reservationGraceMinutes (max
 * 35 min from the redirect). Those lifetimes are NOT enforced at the DB in 5b — the engine
 * (phase 20) owns them; only a gateway-confirmed "no payment" may release an ACTIVE row.
 * Expiry is belt-and-braces: an Inngest job AND a WHERE expiresAt > now() read guard.
 */
export const reservation = pgTable(
  'Reservation',
  {
    ...universalColumns,
    cartId: uuid('cartId').notNull(),
    variantId: uuid('variantId').notNull(),
    pieceId: uuid('pieceId'), // set for ONE_OF_A_KIND — uq_reservation_pieceid_active (0013, SQL-only)
    quantity: integer('quantity').notNull(),
    expiresAt: timestamp('expiresAt', { withTimezone: true }).notNull(),
    status: reservationStatus('status').notNull(), // ACTIVE | CONSUMED | EXPIRED | RELEASED
  },
  (table) => [
    foreignKey({
      name: 'fk_reservation_cart_id',
      columns: [table.cartId],
      foreignColumns: [cart.id],
    }),
    index('idx_reservation_cart_id').on(table.cartId),
    foreignKey({
      name: 'fk_reservation_variant_id',
      columns: [table.variantId],
      foreignColumns: [productVariant.id],
    }),
    index('idx_reservation_variant_id').on(table.variantId),
    foreignKey({
      name: 'fk_reservation_piece_id',
      columns: [table.pieceId],
      foreignColumns: [piece.id],
    }),
    index('idx_reservation_piece_id').on(table.pieceId),
    // The expiry sweep's scan (phase 20) and the read guard's filter.
    index('idx_reservation_expires_at_status').on(table.expiresAt, table.status),
  ],
);
