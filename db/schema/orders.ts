import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { citext, joinTableColumns, universalColumns } from './_columns';
import { piece, productVariant } from './catalogue';
import { customer } from './customer';
import {
  availabilityType,
  couponAppliesTo,
  couponPurpose,
  couponType,
  fulfillmentStatus,
  holdReason,
  orderChannel,
  orderStatus,
  paymentStatus,
} from './enums';

/**
 * The six order-side tables (canon §8.2 #14, #15, #20, #21, #22; PRD §20.4.5). Phase 5c —
 * SCHEMA ONLY: no order state machine (core/orders, a later phase — the illegal transitions
 * of _context.md §4 are NOT enforced at the DB here), no coupon logic or totals (phase 22),
 * no gift-note behaviour (phase 18), no placement flow (phase 24). Nothing calls
 * `nextHumanCode(tx, 'ORDER')` but the tests.
 *
 * SQL-only, in 0014 and deliberately NOT mirrored here (phase 4's convention):
 * - `fk_<table>_deleted_by` → "AdminUser"."id" on all five soft-deletable tables (declaring
 *   it in Drizzle would need _columns.ts → admin.ts, a circular import).
 * - `fk_piece_soldorderlineid` — "Piece"."soldOrderLineId" → "OrderLine"."id" (phase 4 left
 *   the bare uuid; the FK lands by ALTER at the end of 0014). Phase 4's partial unique
 *   `uq_piece_sold_order_line_id` (NN-04 Guard 2) is untouched and MUST survive.
 * - `fk_cart_giftnoteid` — "Cart"."giftNoteId" → "GiftNote"."id" (5b's debt, paid by ALTER
 *   at the end of 0014; cart.ts keeps its bare uuid so cart.ts never imports this file).
 */

/**
 * GiftNote (canon #22) — 1:1 with a Cart, an Order or a GiftCard. Handwritten, and the
 * packing slip always hides prices; both booleans are "always true" as a BUSINESS rule —
 * the write path (phase 18) enforces the values, the DB does not (not spec'd as a CHECK).
 */
export const giftNote = pgTable(
  'GiftNote',
  {
    ...universalColumns,
    message: text('message').notNull(), // ≤300 chars — chk_gift_note_message_length
    fromName: text('fromName'),
    toName: text('toName'),
    // No FK: card designs are not an entity in v1 (nothing in canon §8.2 owns them) — a
    // later phase decides what this points at. Bare uuid, same posture as Media.ownerId.
    cardDesignId: uuid('cardDesignId'),
    isHandwritten: boolean('isHandwritten').notNull(), // always true (canon #22) — enforced by the writer, phase 18
    hidePricesOnPackingSlip: boolean('hidePricesOnPackingSlip').notNull(), // always true (canon #22)
  },
  () => [check('chk_gift_note_message_length', sql`length("message") <= 300`)],
);

/**
 * Order (canon #14) — the immutable record of a purchase, on three independent axes:
 * `status`, `paymentStatus`, `fulfillmentStatus`. Renders entirely from its own snapshots
 * (DM-02) — never from a live Product.
 */
export const order = pgTable(
  'Order',
  {
    ...universalColumns,
    // LO-10042 (DM-03) — produced ONLY by nextHumanCode(tx, 'ORDER') inside the placement
    // transaction (phase 24). Deliberately NO DB default: minting is the application's act.
    orderNumber: text('orderNumber').notNull(),
    customerId: uuid('customerId'), // NULL ⇒ Guest — guest checkout is never blocked, never nagged
    email: citext('email').notNull(), // citext: Meera@ and meera@ are the same buyer
    status: orderStatus('status').notNull(),
    paymentStatus: paymentStatus('paymentStatus').notNull(),
    fulfillmentStatus: fulfillmentStatus('fulfillmentStatus').notNull(),
    currency: char('currency', { length: 3 }).notNull(), // ISO-4217; the gateway is chosen from this (AMENDMENT-01)
    // DM-01: bigint minor units, arithmetic only inside core/money.
    subtotalMinor: bigint('subtotalMinor', { mode: 'bigint' }).notNull(),
    shippingMinor: bigint('shippingMinor', { mode: 'bigint' }).notNull(),
    taxMinor: bigint('taxMinor', { mode: 'bigint' }).notNull(),
    discountMinor: bigint('discountMinor', { mode: 'bigint' }).notNull(),
    totalMinor: bigint('totalMinor', { mode: 'bigint' }).notNull(), // >= 0 — a fully discounted order is legal, a negative one is not
    taxBreakdownJson: jsonb('taxBreakdownJson').notNull(), // CGST/SGST/IGST or VAT
    gstin: text('gstin'), // Priya's B2B invoice
    placeOfSupply: text('placeOfSupply'), // drives the CGST/SGST vs IGST split
    // DM-02: an Order never joins to a live Product to render itself.
    billingAddressSnapshotJson: jsonb('billingAddressSnapshotJson').notNull(),
    shippingAddressSnapshotJson: jsonb('shippingAddressSnapshotJson').notNull(),
    isGift: boolean('isGift').notNull(),
    giftNoteId: uuid('giftNoteId'),
    orderNote: text('orderNote'), // buyer→studio instructions — internal, distinct from the Gift Note
    promisedShipDate: date('promisedShipDate'),
    promisedDeliveryFrom: date('promisedDeliveryFrom'), // NN-05: a date, never a speed
    promisedDeliveryTo: date('promisedDeliveryTo'),
    queuePosition: integer('queuePosition'), // set at CONFIRMED for MTO/Commission
    holdReason: holdReason('holdReason'), // required when ON_HOLD; always customer-visible
    cancellationReason: text('cancellationReason'), // required when CANCELLED
    // FK to CommissionRequest.id is `fk_order_commissionrequestid`, declared in
    // db/migrations/0017 (the Order ↔ CommissionRequest cycle cannot be expressed with
    // .references() in both directions without a circular import — phase 5d §2.4). Its
    // index `idx_order_commissionrequestid` lives there too, replacing 0014's
    // idx_order_commission_request_id (same column; renamed to the FK-derived name).
    commissionRequestId: uuid('commissionRequestId'),
    channel: orderChannel('channel').notNull(), // WEB | CONSOLE | STUDIO
    placedAt: timestamp('placedAt', { withTimezone: true }),
    completedAt: timestamp('completedAt', { withTimezone: true }),
  },
  (table) => [
    unique('uq_order_order_number').on(table.orderNumber),
    check('chk_order_total_minor_non_negative', sql`"totalMinor" >= 0`),
    // An ON_HOLD order always tells the customer why (canon §6.1); same for a cancellation.
    check('chk_order_on_hold_has_reason', sql`"status" <> 'ON_HOLD' OR "holdReason" IS NOT NULL`),
    check(
      'chk_order_cancelled_has_reason',
      sql`"status" <> 'CANCELLED' OR "cancellationReason" IS NOT NULL`,
    ),
    foreignKey({
      name: 'fk_order_customer_id',
      columns: [table.customerId],
      foreignColumns: [customer.id],
    }),
    // The single-column index satisfies the mechanical fk_* → idx_* rule (every FK gets a
    // same-suffix index); the composite below is PRD §20.4.5 #14's own query index.
    index('idx_order_customer_id').on(table.customerId),
    index('idx_order_customer_id_placed_at').on(table.customerId, table.placedAt),
    foreignKey({
      name: 'fk_order_gift_note_id',
      columns: [table.giftNoteId],
      foreignColumns: [giftNote.id],
    }),
    index('idx_order_gift_note_id').on(table.giftNoteId),
    index('idx_order_status').on(table.status),
    index('idx_order_payment_status').on(table.paymentStatus),
    index('idx_order_fulfillment_status').on(table.fulfillmentStatus),
    index('idx_order_email').on(table.email),
  ],
);

/**
 * OrderLine (canon #15) — the snapshot table. Editing a price, a title or a photo tomorrow
 * must not alter what a Customer bought yesterday (DM-02).
 */
export const orderLine = pgTable(
  'OrderLine',
  {
    ...universalColumns,
    orderId: uuid('orderId').notNull(),
    // A reference for REPORTING ONLY — no read path may join through it to render an Order.
    variantId: uuid('variantId').notNull(),
    pieceId: uuid('pieceId'), // set for ONE_OF_A_KIND
    // DM-02: an Order never joins to a live Product to render itself.
    // All twelve snapshot columns, all NOT NULL. Four of them — unitPriceMinor, currency,
    // taxRatePct, taxAmountMinor — do not end in `Snapshot`: that is canon DM-02's own
    // spelling, deliberate; renaming them breaks every downstream phase and the money grep.
    titleSnapshot: text('titleSnapshot').notNull(),
    skuSnapshot: text('skuSnapshot').notNull(),
    productSlugSnapshot: text('productSlugSnapshot').notNull(),
    mediaUrlSnapshot: text('mediaUrlSnapshot').notNull(),
    unitPriceMinor: bigint('unitPriceMinor', { mode: 'bigint' }).notNull(), // CHECK (> 0) — §14.6 step 10
    currency: char('currency', { length: 3 }).notNull(),
    // A rate, not money — with Payment.fxRate, one of the only two numeric columns in phase 5.
    taxRatePct: numeric('taxRatePct', { precision: 5, scale: 2 }).notNull(),
    taxAmountMinor: bigint('taxAmountMinor', { mode: 'bigint' }).notNull(),
    availabilityTypeSnapshot: availabilityType('availabilityTypeSnapshot').notNull(),
    leadTimeDaysSnapshot: integer('leadTimeDaysSnapshot').notNull(),
    hsCodeSnapshot: text('hsCodeSnapshot').notNull(),
    countryOfOriginSnapshot: char('countryOfOriginSnapshot', { length: 2 }).notNull(),
    quantity: integer('quantity').notNull(),
    fulfillmentStatus: fulfillmentStatus('fulfillmentStatus').notNull(), // per-line — a mixed Order can be part-made
    personalisationText: text('personalisationText'), // [BLOCKED: OQ-12] — column only, NO behaviour behind it
    isFinalSale: boolean('isFinalSale').notNull(), // always true for Commissions and personalised items — disclosed before payment
    // Denormalised, TRIGGER-MAINTAINED (DM-07a): set true iff the parent Order enters
    // CANCELLED. The trigger (phase 25) is the only writer — no application code sets this.
    // DM-07a: the partial unique index that makes this column matter lands in phase 25.
    isVoided: boolean('isVoided').notNull().default(false),
    // DM-02 (phase 35a §2.3): the derived under-3 warning, SNAPSHOTTED at placement — written
    // by phase 35b, read by the packing slip, order documents and order emails (an Order never
    // joins to a live Product to render itself). Nothing writes it in 35a; `false` is the
    // correct value for every pre-existing row.
    notSuitableUnder3Snapshot: boolean('notSuitableUnder3Snapshot').notNull().default(false),
  },
  (table) => [
    check('chk_order_line_unit_price_minor_positive', sql`"unitPriceMinor" > 0`),
    check('chk_order_line_quantity_positive', sql`"quantity" > 0`),
    foreignKey({
      name: 'fk_order_line_order_id',
      columns: [table.orderId],
      foreignColumns: [order.id],
    }),
    index('idx_order_line_order_id').on(table.orderId),
    foreignKey({
      name: 'fk_order_line_variant_id',
      columns: [table.variantId],
      foreignColumns: [productVariant.id],
    }),
    index('idx_order_line_variant_id').on(table.variantId),
    foreignKey({
      name: 'fk_order_line_piece_id',
      columns: [table.pieceId],
      foreignColumns: [piece.id],
    }),
    index('idx_order_line_piece_id').on(table.pieceId),
  ],
);

/**
 * Coupon (canon #20) — no permanent site-wide discounts (NN-01): the five allowed purposes
 * are the enum. `percent` (PERCENT) and `valueMinor` (FIXED) are BOTH nullable — there is
 * deliberately no cross-field CHECK tying `type` to which one is set (not in canon or the
 * PRD; flagged in the phase report, not built).
 */
export const coupon = pgTable(
  'Coupon',
  {
    ...universalColumns,
    code: citext('code').notNull(), // citext: SUMMER10 and summer10 are the same code
    type: couponType('type').notNull(), // PERCENT | FIXED | FREE_SHIPPING
    percent: integer('percent'), // 1..100 when set
    valueMinor: bigint('valueMinor', { mode: 'bigint' }), // DM-01: bigint minor units
    appliesTo: couponAppliesTo('appliesTo').notNull(),
    minSubtotalMinor: bigint('minSubtotalMinor', { mode: 'bigint' }),
    usageLimit: integer('usageLimit'),
    perCustomerLimit: integer('perCustomerLimit'),
    startsAt: timestamp('startsAt', { withTimezone: true }),
    endsAt: timestamp('endsAt', { withTimezone: true }),
    purpose: couponPurpose('purpose').notNull(),
  },
  (table) => [
    unique('uq_coupon_code').on(table.code),
    check('chk_coupon_percent_range', sql`"percent" BETWEEN 1 AND 100`), // NULL passes — percent is FIXED/FREE_SHIPPING's null
  ],
);

/**
 * CouponRedemption (canon #20, PRD §20.4.3) — a join table: createdAt only, NO id, NO
 * soft-delete columns. The composite PK (couponId, orderId) IS PRD §20.4.5 #20's
 * UNIQUE (couponId, orderId).
 */
export const couponRedemption = pgTable(
  'CouponRedemption',
  {
    couponId: uuid('couponId').notNull(),
    orderId: uuid('orderId').notNull(),
    customerId: uuid('customerId'), // NULL ⇒ a Guest redeemed it
    ...joinTableColumns,
  },
  (table) => [
    primaryKey({ columns: [table.couponId, table.orderId] }),
    foreignKey({
      name: 'fk_coupon_redemption_coupon_id',
      columns: [table.couponId],
      foreignColumns: [coupon.id],
    }),
    index('idx_coupon_redemption_coupon_id').on(table.couponId),
    foreignKey({
      name: 'fk_coupon_redemption_order_id',
      columns: [table.orderId],
      foreignColumns: [order.id],
    }),
    index('idx_coupon_redemption_order_id').on(table.orderId),
    foreignKey({
      name: 'fk_coupon_redemption_customer_id',
      columns: [table.customerId],
      foreignColumns: [customer.id],
    }),
    index('idx_coupon_redemption_customer_id').on(table.customerId),
  ],
);

/**
 * GiftCard (canon #21) — [BLOCKED: OQ-14]: the TABLE exists, the flows may be WON'T for v1.
 * NO behaviour is built behind it — no purchase, no redemption, no balance movement — until
 * OQ-14 is answered. `codeHash` is a hash; the plaintext code is NEVER stored.
 */
export const giftCard = pgTable(
  'GiftCard',
  {
    ...universalColumns,
    codeHash: text('codeHash').notNull(), // plain text hash — never citext, never the code itself
    // DM-01: bigint minor units.
    initialValueMinor: bigint('initialValueMinor', { mode: 'bigint' }).notNull(),
    balanceMinor: bigint('balanceMinor', { mode: 'bigint' }).notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    purchaserCustomerId: uuid('purchaserCustomerId'), // NULL ⇒ bought by a Guest
    recipientEmail: text('recipientEmail'),
    deliverAt: timestamp('deliverAt', { withTimezone: true }),
    expiresAt: timestamp('expiresAt', { withTimezone: true }),
    giftNoteId: uuid('giftNoteId'),
  },
  (table) => [
    unique('uq_gift_card_code_hash').on(table.codeHash),
    foreignKey({
      name: 'fk_gift_card_purchaser_customer_id',
      columns: [table.purchaserCustomerId],
      foreignColumns: [customer.id],
    }),
    index('idx_gift_card_purchaser_customer_id').on(table.purchaserCustomerId),
    foreignKey({
      name: 'fk_gift_card_gift_note_id',
      columns: [table.giftNoteId],
      foreignColumns: [giftNote.id],
    }),
    index('idx_gift_card_gift_note_id').on(table.giftNoteId),
  ],
);
