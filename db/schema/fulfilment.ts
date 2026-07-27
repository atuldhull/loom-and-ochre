import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { joinTableColumns, universalColumns } from './_columns';
import { piece } from './catalogue';
import { commissionRequest } from './engagement';
import { returnReason, returnResolution, returnStatus } from './enums';
import { order, orderLine } from './orders';

/**
 * The five fulfilment tables (canon §8.2 #18, #19, #31, #32; PRD §20.4.5–20.4.6). Phase 5d
 * — SCHEMA ONLY: no Shiprocket, no adapters/shiprocket, no rate lookup, no label, no
 * tracking poll (phases 21/29); no returns/RMA flow or refund call (phase 25 owns the
 * AMENDMENT-01 auto-refund); no COA document generation, no PDF, no signed URL (phase 28).
 * Nothing calls nextHumanCode(tx, 'COA') but the tests.
 *
 * SQL-only, in 0016 and deliberately NOT mirrored here (phase 4's convention):
 * - `fk_<table>_deleted_by` → "AdminUser"."id" on the four soft-deletable tables
 *   (ShipmentLine is a join table — no deletedBy at all).
 * - `fk_piece_coaid` — "Piece"."coaId" → "COA"."id" (phase 4 left the bare uuid; the FK
 *   lands by ALTER at the end of 0016; catalogue.ts keeps its bare uuid — importing this
 *   file from catalogue.ts would be a circular import). Phase 4's partial unique
 *   `uq_piece_sold_order_line_id` (NN-04 Guard 2) is untouched and MUST survive.
 */

/**
 * Shipment (canon #18) — n:1 Order; an Order may have several (a mixed in-stock + MTO Order
 * ships in two parcels by default, at our cost). Every piece is insured (insuredValueMinor
 * NOT NULL). Canon #18 / PRD §20.4.5 #18 define NO status column on Shipment — the phase
 * file's "index (status)" cannot exist here (canon wins; flagged in the phase report).
 */
export const shipment = pgTable(
  'Shipment',
  {
    ...universalColumns,
    orderId: uuid('orderId').notNull(),
    carrier: text('carrier').notNull(),
    service: text('service').notNull(),
    trackingNumber: text('trackingNumber'),
    trackingUrl: text('trackingUrl'),
    shippedAt: timestamp('shippedAt', { withTimezone: true }),
    deliveredAt: timestamp('deliveredAt', { withTimezone: true }),
    insuredValueMinor: bigint('insuredValueMinor', { mode: 'bigint' }).notNull(), // DM-01: bigint minor units
    parcelWeightGrams: integer('parcelWeightGrams').notNull(),
    customsDeclarationJson: jsonb('customsDeclarationJson'), // hsCode, origin, materials, handmade declaration, value
  },
  (table) => [
    foreignKey({
      name: 'fk_shipment_order_id',
      columns: [table.orderId],
      foreignColumns: [order.id],
    }),
    index('idx_shipment_order_id').on(table.orderId),
  ],
);

/**
 * ShipmentLine (canon #18, PRD §20.4.3/§20.4.5) — a JOIN TABLE: createdAt only, NO id, NO
 * soft-delete columns. It does NOT cascade from Shipment (DM-04): deleting a Shipment that
 * still has a ShipmentLine is refused.
 */
export const shipmentLine = pgTable(
  'ShipmentLine',
  {
    shipmentId: uuid('shipmentId').notNull(),
    orderLineId: uuid('orderLineId').notNull(),
    quantity: integer('quantity').notNull(),
    ...joinTableColumns,
  },
  (table) => [
    primaryKey({ columns: [table.shipmentId, table.orderLineId] }),
    check('chk_shipment_line_quantity_positive', sql`"quantity" > 0`),
    foreignKey({
      name: 'fk_shipment_line_shipment_id',
      columns: [table.shipmentId],
      foreignColumns: [shipment.id],
    }),
    index('idx_shipment_line_shipment_id').on(table.shipmentId),
    foreignKey({
      name: 'fk_shipment_line_order_line_id',
      columns: [table.orderLineId],
      foreignColumns: [orderLine.id],
    }),
    index('idx_shipment_line_order_line_id').on(table.orderLineId),
  ],
);

/**
 * Return (canon #19) — n:1 Order. `orderLineIds` and `photoMediaIds` are uuid[] exactly as
 * canon prints them — no invented join table, no FK (the polymorphic-uuid convention,
 * §2.2). `returnShippingPaidBy` is TEXT, not an enum (PRD §20.4.5 #19 — canon and the
 * phase file agree; STUDIO always for damage is the writer's rule, phase 25).
 *
 * The Drizzle binding is `returnTable` only because `return` is a reserved word in
 * TypeScript — the entity, the table and every identifier stay "Return".
 */
export const returnTable = pgTable(
  'Return',
  {
    ...universalColumns,
    orderId: uuid('orderId').notNull(),
    orderLineIds: uuid('orderLineIds').array().notNull(),
    reason: returnReason('reason').notNull(),
    status: returnStatus('status').notNull(),
    photoMediaIds: uuid('photoMediaIds').array(), // damage, photographed within 48 h
    resolution: returnResolution('resolution'), // REPLACE | REPAIR | REFUND — set when decided
    returnShippingPaidBy: text('returnShippingPaidBy').notNull(), // text, NOT an enum (PRD §20.4.5 #19)
    openedAt: timestamp('openedAt', { withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'fk_return_order_id',
      columns: [table.orderId],
      foreignColumns: [order.id],
    }),
    index('idx_return_order_id').on(table.orderId),
    index('idx_return_status').on(table.status), // the Console queue reads by state (§2.3)
  ],
);

/**
 * ProductionUpdate (canon #31) — this is what stops long lead times becoming cancellations.
 * percentComplete is the locked 30 | 60 | 90 cadence.
 */
export const productionUpdate = pgTable(
  'ProductionUpdate',
  {
    ...universalColumns,
    orderId: uuid('orderId').notNull(),
    orderLineId: uuid('orderLineId'),
    commissionRequestId: uuid('commissionRequestId'),
    percentComplete: integer('percentComplete').notNull(), // 30 | 60 | 90 — chk_production_update_percent_complete
    note: text('note'),
    mediaIds: uuid('mediaIds').array(), // polymorphic-uuid convention — no FK (§2.2)
    sentAt: timestamp('sentAt', { withTimezone: true }).notNull(),
  },
  (table) => [
    check('chk_production_update_percent_complete', sql`"percentComplete" IN (30, 60, 90)`),
    foreignKey({
      name: 'fk_production_update_order_id',
      columns: [table.orderId],
      foreignColumns: [order.id],
    }),
    index('idx_production_update_order_id').on(table.orderId),
    foreignKey({
      name: 'fk_production_update_order_line_id',
      columns: [table.orderLineId],
      foreignColumns: [orderLine.id],
    }),
    index('idx_production_update_order_line_id').on(table.orderLineId),
    foreignKey({
      name: 'fk_production_update_commission_request_id',
      columns: [table.commissionRequestId],
      foreignColumns: [commissionRequest.id],
    }),
    index('idx_production_update_commission_request_id').on(table.commissionRequestId),
    index('idx_production_update_created_at').on(table.createdAt), // the timeline read (§2.3)
  ],
);

/**
 * COA (canon #32) — 1:1 Piece; mandatory for every ONE_OF_A_KIND Piece. That mandate is a
 * later phase's publish/fulfilment gate, NOT a constraint here (phase 5d §2.3 — noted in
 * the phase report). pdfAssetId / issuedAt / signedBy / orderId are nullable: the row can
 * exist before phase 28 generates the document and before the Piece sells.
 */
export const coa = pgTable(
  'COA',
  {
    ...universalColumns,
    pieceId: uuid('pieceId').notNull(),
    // LO-COA-0007 (DM-03) — produced ONLY by nextHumanCode(tx, 'COA') (5a). Deliberately
    // NO DB default: minting is the application's act. Never a uuid.
    coaNumber: text('coaNumber').notNull(),
    pdfAssetId: text('pdfAssetId'), // private Cloudinary asset, signed URL — phase 28 writes it
    issuedAt: timestamp('issuedAt', { withTimezone: true }),
    signedBy: text('signedBy'),
    orderId: uuid('orderId'), // the sale that the certificate accompanied
  },
  (table) => [
    unique('uq_coa_piece_id').on(table.pieceId), // one certificate per Piece
    unique('uq_coa_coa_number').on(table.coaNumber),
    foreignKey({
      name: 'fk_coa_piece_id',
      columns: [table.pieceId],
      foreignColumns: [piece.id],
    }),
    index('idx_coa_piece_id').on(table.pieceId),
    foreignKey({
      name: 'fk_coa_order_id',
      columns: [table.orderId],
      foreignColumns: [order.id],
    }),
    index('idx_coa_order_id').on(table.orderId),
  ],
);
