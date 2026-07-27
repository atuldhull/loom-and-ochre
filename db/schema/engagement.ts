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
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { citext, universalColumns } from './_columns';
import { product } from './catalogue';
import { customer } from './customer';
import {
  commissionStatus,
  enquiryAuthorType,
  enquiryDirection,
  enquiryThreadType,
  reviewStatus,
  waitlistType,
} from './enums';
import { order } from './orders';
import { collection } from './taxonomy';

/**
 * The four engagement tables (canon §8.2 #27, #28, #29, #30; PRD §20.4.6). Phase 5d —
 * SCHEMA ONLY: no waitlist notification job (phase 42), no review moderation or publish
 * gate (phase 41), no enquiry threading logic or email (phase 27), no commission state
 * machine (core/commissions — phases 38/43; not one of commission_status's fourteen
 * transitions is validated at the DB here). Nothing calls nextHumanCode(tx, 'COMMISSION')
 * but the tests.
 *
 * SQL-only, in 0016/0017 and deliberately NOT mirrored here (phase 4's convention):
 * - `fk_<table>_deleted_by` → "AdminUser"."id" on all four tables (declaring it in Drizzle
 *   would need _columns.ts → admin.ts, a circular import).
 * - `uq_waitlist_entry_email_product_id_type` — partial UNIQUE ("email","productId","type")
 *   WHERE "notifiedAt" IS NULL (0016; a partial unique with a WHERE is beyond a Drizzle
 *   unique() declaration — the migration is the source of truth).
 * - The Order ↔ CommissionRequest cycle (0017): fk_commissionrequest_depositorderid and
 *   fk_commissionrequest_balanceorderid here, fk_order_commissionrequestid on "Order" —
 *   the cycle cannot be expressed with .references() in both directions without a circular
 *   import, so ALL THREE land by ALTER TABLE after both tables exist (phase 5d §2.4).
 */

/**
 * WaitlistEntry (canon #27) — our replacement for fake scarcity (NN-02). The partial unique
 * (SQL-only, see above) allows the same (email, productId, type) to re-join AFTER being
 * notified — the un-notified window is what is unique.
 */
export const waitlistEntry = pgTable(
  'WaitlistEntry',
  {
    ...universalColumns,
    // Plain text, not citext: canon §8.2 #27 types it untyped and phase 5's citext set is
    // closed at four columns, all in earlier slices (phase 5d §2.2).
    email: text('email').notNull(),
    customerId: uuid('customerId'), // NULL ⇒ a guest joined the waitlist
    productId: uuid('productId'), // BACK_IN_STOCK / SIMILAR_PIECE / PRE_ORDER_RELEASE
    collectionId: uuid('collectionId'), // NEW_DROP watches a Collection
    type: waitlistType('type').notNull(),
    consentSource: text('consentSource').notNull(), // DPDP/GDPR: where the consent came from
    notifiedAt: timestamp('notifiedAt', { withTimezone: true }),
    convertedOrderId: uuid('convertedOrderId'), // the Order the notification converted into
  },
  (table) => [
    foreignKey({
      name: 'fk_waitlist_entry_customer_id',
      columns: [table.customerId],
      foreignColumns: [customer.id],
    }),
    index('idx_waitlist_entry_customer_id').on(table.customerId),
    foreignKey({
      name: 'fk_waitlist_entry_product_id',
      columns: [table.productId],
      foreignColumns: [product.id],
    }),
    index('idx_waitlist_entry_product_id').on(table.productId),
    foreignKey({
      name: 'fk_waitlist_entry_collection_id',
      columns: [table.collectionId],
      foreignColumns: [collection.id],
    }),
    index('idx_waitlist_entry_collection_id').on(table.collectionId),
    foreignKey({
      name: 'fk_waitlist_entry_converted_order_id',
      columns: [table.convertedOrderId],
      foreignColumns: [order.id],
    }),
    index('idx_waitlist_entry_converted_order_id').on(table.convertedOrderId),
    // PRD §20.4.6 #27's read index — "who is waiting on this product and not yet notified".
    index('idx_waitlist_entry_product_id_type_notified_at').on(
      table.productId,
      table.type,
      table.notifiedAt,
    ),
  ],
);

/**
 * Review (canon #28) — verified purchase REQUIRED: orderId is NOT NULL and (orderId,
 * productId) is unique (PRD §20.4.8 — "two reviews from one purchase"). Low ratings are
 * displayed, never suppressed (NN-10). Moderation is phase 41's.
 */
export const review = pgTable(
  'Review',
  {
    ...universalColumns,
    productId: uuid('productId').notNull(),
    customerId: uuid('customerId').notNull(),
    orderId: uuid('orderId').notNull(), // verified purchase required (canon #28)
    rating: integer('rating').notNull(), // 1..5 — chk_review_rating_range
    title: text('title'),
    body: text('body'),
    // Polymorphic-uuid convention (Media.ownerId, phase 4): no FK, no join table (§2.2).
    photoMediaIds: uuid('photoMediaIds').array(),
    status: reviewStatus('status').notNull(), // PENDING | PUBLISHED | REJECTED
    publishedAt: timestamp('publishedAt', { withTimezone: true }),
    artisanReplyHtml: text('artisanReplyHtml'),
    repliedAt: timestamp('repliedAt', { withTimezone: true }),
  },
  (table) => [
    unique('uq_review_order_id_product_id').on(table.orderId, table.productId),
    check('chk_review_rating_range', sql`"rating" BETWEEN 1 AND 5`),
    foreignKey({
      name: 'fk_review_product_id',
      columns: [table.productId],
      foreignColumns: [product.id],
    }),
    index('idx_review_product_id').on(table.productId),
    foreignKey({
      name: 'fk_review_customer_id',
      columns: [table.customerId],
      foreignColumns: [customer.id],
    }),
    index('idx_review_customer_id').on(table.customerId),
    foreignKey({
      name: 'fk_review_order_id',
      columns: [table.orderId],
      foreignColumns: [order.id],
    }),
    index('idx_review_order_id').on(table.orderId),
    // The PDP read path: published reviews for one product, newest first (phase 5d §2.3).
    index('idx_review_product_id_status_published_at').on(
      table.productId,
      table.status,
      table.publishedAt,
    ),
  ],
);

/**
 * EnquiryMessage (canon #30) — the thread Aarti replies to from the Console AND from Studio
 * Mode, via the same server action (D4/SM-01, a later phase). `threadId` is polymorphic
 * (COMMISSION ⇒ CommissionRequest.id; TRADE/SUPPORT threads have no table of their own at
 * v1) — the same bare-uuid convention as Media.ownerId, so it carries no FK.
 */
export const enquiryMessage = pgTable(
  'EnquiryMessage',
  {
    ...universalColumns,
    threadType: enquiryThreadType('threadType').notNull(), // COMMISSION | TRADE | SUPPORT
    threadId: uuid('threadId').notNull(), // polymorphic — no FK, deliberately
    direction: enquiryDirection('direction').notNull(), // INBOUND | OUTBOUND
    authorType: enquiryAuthorType('authorType').notNull(), // CUSTOMER | OWNER | SYSTEM
    bodyText: text('bodyText').notNull(),
    mediaIds: uuid('mediaIds').array(), // polymorphic-uuid convention — no FK (§2.2)
    sentAt: timestamp('sentAt', { withTimezone: true }).notNull(),
    readAt: timestamp('readAt', { withTimezone: true }),

    // ---- Phase 14e (migration 0021) — THE CANON GAP. ESCALATION on canon §8.2 #30. --------
    // Canon #30 is exactly `id · threadType · threadId · direction · authorType · bodyText ·
    // mediaIds[] · sentAt · readAt`. There is no email, no name, no topic and no product
    // reference — so a GUEST's message (and a guest has no Customer row) would arrive with
    // NOBODY TO REPLY TO: the confirmation promises "Aarti will reply to {email}" and the
    // phase-38 inbox would have no address. That is a gap in the canon, not a licence to
    // improvise, so the most boring, most reversible option is taken ONCE, here, and phase 38
    // inherits a shape rather than undoing one (_context.md §9). ALL FIVE ARE NULLABLE —
    // every existing row stays valid and the migration is safe on a live table.
    /** The only required identity on the contact form. Without it there is nobody to reply to. */
    senderEmail: citext('senderEmail'),
    /** Optional on the form. A message from someone who would rather not say is still a message. */
    senderName: text('senderName'),
    /**
     * The seven-value §5.1.24 list, stored as TYPED TEXT. Deliberately NOT a new enum: canon's
     * enum list is closed and 14e may not touch it (phase 14e §2B / "Do NOT build").
     */
    topic: text('topic'),
    /** FLOW-12.4 — attached SERVER-SIDE from the PDP context; the visitor never types it. */
    productId: uuid('productId'),
    /**
     * FLOW-12 A1: text, not an FK, and NEVER resolved at submit time. Telling a sender "that
     * email doesn't match the order" would be an oracle; we accept the message, attach nothing,
     * and the Console shows it as an unverified reference for Aarti to handle by eye.
     */
    orderRefText: text('orderRefText'),
  },
  (table) => [
    // The thread read path (phase 5d §2.3): one thread's messages in order.
    index('idx_enquiry_message_thread_type_thread_id_sent_at').on(
      table.threadType,
      table.threadId,
      table.sentAt,
    ),
    // Phase 14e: "which piece is this about" — the Console's read, and the FK that keeps a
    // dangling productId impossible.
    foreignKey({
      name: 'fk_enquiry_message_product_id',
      columns: [table.productId],
      foreignColumns: [product.id],
    }),
    index('idx_enquiry_message_product_id').on(table.productId),
  ],
);

/**
 * CommissionRequest (canon #29) — the bespoke brief. NOT an AvailabilityType (canon §5.4);
 * it has its own fourteen-state machine (§6.4 — enforced in core/commissions, a later
 * phase) and spawns 0..2 Orders (deposit + balance), paid on the gateway's hosted page
 * (AMENDMENT-01). The quote-time fields (quotedPriceMinor, currency, quotedLeadTimeDays,
 * queuePosition) are nullable because a SUBMITTED request has no quote yet.
 */
export const commissionRequest = pgTable(
  'CommissionRequest',
  {
    ...universalColumns,
    // LO-C-0031 (DM-03) — produced ONLY by nextHumanCode(tx, 'COMMISSION') (5a).
    // Deliberately NO DB default: minting is the application's act. Never a uuid.
    commissionRef: text('commissionRef').notNull(),
    customerId: uuid('customerId'), // NULL ⇒ a guest asked
    // Plain text, not citext — same §2.2 ruling as WaitlistEntry.email.
    email: text('email').notNull(),
    status: commissionStatus('status').notNull(),
    refProductId: uuid('refProductId'), // "something like this one"
    intendedUse: text('intendedUse'),
    sizeBrief: text('sizeBrief'),
    colourBrief: text('colourBrief'),
    // Polymorphic-uuid convention — no FK, no invented join table (§2.2).
    roomPhotoMediaIds: uuid('roomPhotoMediaIds').array(),
    referenceMediaIds: uuid('referenceMediaIds').array(),
    budgetBand: text('budgetBand'),
    neededByDate: date('neededByDate'),
    quotedPriceMinor: bigint('quotedPriceMinor', { mode: 'bigint' }), // DM-01: bigint minor units
    currency: char('currency', { length: 3 }), // the quote's currency — set with the quote
    quotedLeadTimeDays: integer('quotedLeadTimeDays'),
    queuePosition: integer('queuePosition'),
    revisionsIncluded: integer('revisionsIncluded').notNull(), // 2 at v1 — the writer's rule, no DB default
    revisionsRemaining: integer('revisionsRemaining').notNull(),
    // [BLOCKED: OQ-07] — column only, NO behaviour behind it until OQ-07 is answered.
    extraRevisionPriceMinor: bigint('extraRevisionPriceMinor', { mode: 'bigint' }),
    // FK to Order.id is declared in db/migrations/0017 (the Order ↔ CommissionRequest cycle
    // cannot be expressed with .references() in both directions without a circular import).
    depositOrderId: uuid('depositOrderId'),
    balanceOrderId: uuid('balanceOrderId'),
    isFinalSale: boolean('isFinalSale').notNull(), // always true — disclosed BEFORE payment; the writer enforces the value
  },
  (table) => [
    unique('uq_commission_request_commission_ref').on(table.commissionRef),
    foreignKey({
      name: 'fk_commission_request_customer_id',
      columns: [table.customerId],
      foreignColumns: [customer.id],
    }),
    index('idx_commission_request_customer_id').on(table.customerId),
    foreignKey({
      name: 'fk_commission_request_ref_product_id',
      columns: [table.refProductId],
      foreignColumns: [product.id],
    }),
    index('idx_commission_request_ref_product_id').on(table.refProductId),
    // The Console queue reads by state; the customer looks herself up by email (§2.3).
    index('idx_commission_request_status').on(table.status),
    index('idx_commission_request_email').on(table.email),
  ],
);
