import { sql } from 'drizzle-orm';
import {
  bigint,
  char,
  check,
  foreignKey,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { universalColumns } from './_columns';
import { adminUser } from './admin';
import { paymentGateway, paymentKind, paymentMethod, paymentStatus } from './enums';
import { order } from './orders';

/**
 * Payment and Refund (canon §8.2 #16/#17, PRD §20.4.5, AMENDMENT-01). Phase 5c — SCHEMA
 * ONLY: no gateway client, no Razorpay, no Stripe, no adapters/, no checkout session, no
 * webhook handler, no jobs/payment-verify.ts, no refund call (NFR-SEC-270/272 — phases
 * 23/24/25/26 build the flow). This slice gives them the two tables and the two NOT NULL
 * idempotency keys (DM-11: a retry that cannot reuse its key must not be made), and stops.
 *
 * NO PAN, EVER. NO CVV. No card-number fragment beyond the gateway's own last4 + network
 * display fields — and neither of those is even a column yet.
 *
 * SQL-only, in 0015 and deliberately NOT mirrored here (phase 4's convention):
 * - `fk_<table>_deleted_by` → "AdminUser"."id" on both tables.
 * - `trg_refund_not_exceeding_payment` — the over-refund guard (PRD §20.4.5 #17): the sum
 *   of a Payment's counted refunds may never exceed its amountMinor.
 */

/** Payment (canon #16) — n:1 Order. The gateway is chosen server-side from Order.currency. */
export const payment = pgTable(
  'Payment',
  {
    ...universalColumns,
    orderId: uuid('orderId').notNull(),
    gateway: paymentGateway('gateway').notNull(), // RAZORPAY | STRIPE — no UI, email or state machine ever branches on this
    gatewayIntentId: text('gatewayIntentId').notNull(),
    gatewayPaymentId: text('gatewayPaymentId'),
    kind: paymentKind('kind').notNull(), // DEPOSIT | BALANCE | FULL
    method: paymentMethod('method').notNull(), // COD is in the enum but [BLOCKED: OQ-05] — modelled, not enabled
    amountMinor: bigint('amountMinor', { mode: 'bigint' }).notNull(), // DM-01: bigint minor units
    currency: char('currency', { length: 3 }).notNull(),
    status: paymentStatus('status').notNull(),
    // A rate, not money — with OrderLine.taxRatePct, one of the only two numeric columns in phase 5.
    fxRate: numeric('fxRate', { precision: 18, scale: 8 }),
    settlementCurrency: char('settlementCurrency', { length: 3 }).notNull(), // this field, and only this field, selects the gateway
    // DM-11: server-generated and PERSISTED BEFORE the first gateway call; covers capture
    // and void; passed to the gateway's own idempotency header on EVERY attempt, unchanged.
    idempotencyKey: text('idempotencyKey').notNull(),
    authorizedAt: timestamp('authorizedAt', { withTimezone: true }),
    capturedAt: timestamp('capturedAt', { withTimezone: true }), // written ONLY after a server-side verified capture (NFR-SEC-272)
    failureCode: text('failureCode'),
  },
  (table) => [
    // DM-11 — the capture/void dedupe. The name is the phase file's, verbatim.
    unique('uq_payment_orderid_idempotencykey').on(table.orderId, table.idempotencyKey),
    unique('uq_payment_gateway_gateway_intent_id').on(table.gateway, table.gatewayIntentId),
    check('chk_payment_amount_minor_positive', sql`"amountMinor" > 0`),
    foreignKey({
      name: 'fk_payment_order_id',
      columns: [table.orderId],
      foreignColumns: [order.id],
    }),
    index('idx_payment_order_id').on(table.orderId),
  ],
);

/**
 * Refund (canon #17) — n:1 Payment. A double refund is, financially, the mirror image of
 * NN-04 — and the easier mistake to make (DM-11). The oversell auto-refund (AMENDMENT-01
 * §3/§7.4) writes this row, key first, BEFORE the gateway call.
 */
export const refund = pgTable(
  'Refund',
  {
    ...universalColumns,
    orderId: uuid('orderId').notNull(),
    paymentId: uuid('paymentId').notNull(),
    amountMinor: bigint('amountMinor', { mode: 'bigint' }).notNull(), // DM-01; trg_refund_not_exceeding_payment caps the sum
    currency: char('currency', { length: 3 }).notNull(),
    reason: text('reason').notNull(), // required — every refund says why
    gatewayRefundId: text('gatewayRefundId'),
    status: paymentStatus('status').notNull(), // deliberately payment_status — there is NO refund_status type
    initiatedBy: uuid('initiatedBy').notNull(), // the admin actor — every refund is stepped-up, audited and alerted (D5)
    // DM-11: generated and persisted BEFORE the first gateway call, reused on every retry.
    idempotencyKey: text('idempotencyKey').notNull(),
  },
  (table) => [
    // DM-11 — the refund dedupe. The name is the phase file's, verbatim.
    unique('uq_refund_orderid_paymentid_idempotencykey').on(
      table.orderId,
      table.paymentId,
      table.idempotencyKey,
    ),
    check('chk_refund_amount_minor_positive', sql`"amountMinor" > 0`),
    foreignKey({
      name: 'fk_refund_order_id',
      columns: [table.orderId],
      foreignColumns: [order.id],
    }),
    index('idx_refund_order_id').on(table.orderId),
    foreignKey({
      name: 'fk_refund_payment_id',
      columns: [table.paymentId],
      foreignColumns: [payment.id],
    }),
    index('idx_refund_payment_id').on(table.paymentId),
    foreignKey({
      name: 'fk_refund_initiated_by',
      columns: [table.initiatedBy],
      foreignColumns: [adminUser.id],
    }),
    index('idx_refund_initiated_by').on(table.initiatedBy),
  ],
);
