import {
  bigint,
  boolean,
  char,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  type PgTableExtraConfigValue,
} from 'drizzle-orm/pg-core';

import { citext, universalColumns } from './_columns';
import { product } from './catalogue';
import { sessionSubjectType } from './enums';

/**
 * The five customer/identity tables (canon §8.2 #23–#26, PRD §20.4.6). Phase 5b — TABLES
 * ONLY: no auth, no session minting, no OTP, no passkeys, no wishlist behaviour. Phases 16,
 * 30–31 and 41 own the writers.
 *
 * SQL-only, in 0012 and deliberately NOT mirrored here (phase 4's convention for partial
 * uniques and for the deletedBy FKs — see db/migrations/0011_deleted_by_fks.sql):
 * - `uq_address_customerid_default` — partial UNIQUE ("customerId") WHERE "isDefault":
 *   a customer has at most one default address.
 * - `fk_<table>_deleted_by` → "AdminUser"."id" on all five tables (declaring it in Drizzle
 *   would need _columns.ts → admin.ts, a circular import).
 */

/**
 * Customer (canon #23) — NULL `customerId` elsewhere ⇒ Guest; guest checkout is never
 * blocked, never nagged. The DPDP/GDPR erasure job anonymises PII in place (`anonymisedAt`)
 * and leaves the financial record intact (DM-04).
 */
export const customer = pgTable(
  'Customer',
  {
    ...universalColumns,
    email: citext('email').notNull(), // citext: Meera@ and meera@ are the same customer
    firstName: text('firstName'),
    lastName: text('lastName'),
    phone: text('phone'),
    acceptsMarketing: boolean('acceptsMarketing').notNull().default(false), // never pre-ticked (NN-01)
    marketingConsentAt: timestamp('marketingConsentAt', { withTimezone: true }),
    locale: text('locale').notNull(),
    preferredCurrency: char('preferredCurrency', { length: 3 }).notNull().default('INR'), // D1
    defaultAddressId: uuid('defaultAddressId'),
    isTrade: boolean('isTrade').notNull(), // Priya (B2B)
    gstin: text('gstin'),
    // DM-01: bigint minor units. Derived — recomputed by JOB-16; INR-denominated (D1:
    // settlement currency), so no sibling currency column.
    lifetimeValueMinor: bigint('lifetimeValueMinor', { mode: 'bigint' }).notNull(),
    lastOrderAt: timestamp('lastOrderAt', { withTimezone: true }),
    anonymisedAt: timestamp('anonymisedAt', { withTimezone: true }), // DPDP/GDPR erasure marker
  },
  // The explicit return type breaks the Customer ↔ Address type-inference cycle (TS7022) —
  // the runtime circularity is fine, the callbacks are evaluated lazily.
  (table): PgTableExtraConfigValue[] => [
    unique('uq_customer_email').on(table.email),
    // Circular pair with fk_address_customer_id, on purpose: defaultAddressId is nullable,
    // so there is no chicken-and-egg at insert time.
    foreignKey({
      name: 'fk_customer_default_address_id',
      columns: [table.defaultAddressId],
      foreignColumns: [address.id],
    }),
    index('idx_customer_default_address_id').on(table.defaultAddressId),
  ],
);

/**
 * Address (canon #24) — Orders snapshot addresses (DM-02): editing an address never
 * rewrites history. Only `line2` and `phone` are nullable (PRD §20.4.6 #24).
 */
export const address = pgTable(
  'Address',
  {
    ...universalColumns,
    customerId: uuid('customerId').notNull(),
    label: text('label').notNull(), // "Home", "Studio", "Mum's place"
    name: text('name').notNull(),
    line1: text('line1').notNull(),
    line2: text('line2'),
    city: text('city').notNull(),
    stateOrProvince: text('stateOrProvince').notNull(),
    postalCode: text('postalCode').notNull(),
    countryCode: char('countryCode', { length: 2 }).notNull(),
    phone: text('phone'),
    isDefault: boolean('isDefault').notNull(), // uq_address_customerid_default (0012, SQL-only): at most one per customer
    isRecipientAddress: boolean('isRecipientAddress').notNull(), // gift — Meera ships to the recipient
  },
  (table) => [
    foreignKey({
      name: 'fk_address_customer_id',
      columns: [table.customerId],
      foreignColumns: [customer.id],
    }),
    index('idx_address_customer_id').on(table.customerId),
  ],
);

/**
 * Session (canon #25) — the table and NOTHING else in 5b: no token minting, no hashing, no
 * KDF, no rate limiting (phases 16 and 30–31). Admin sessions are separate rows on a
 * separate origin with a separate cookie name and a shorter TTL (§13.4).
 */
export const session = pgTable(
  'Session',
  {
    ...universalColumns,
    subjectType: sessionSubjectType('subjectType').notNull(), // CUSTOMER | ADMIN
    // Polymorphic — points at a Customer or an AdminUser, so no FK; same convention as
    // phase 4's Media.ownerId. Deliberately NOT two nullable FK columns.
    subjectId: uuid('subjectId').notNull(),
    tokenHash: text('tokenHash').notNull(), // a hash — the raw token is NEVER stored
    // text, deliberately NOT an enum (PRD §20.4.6 #25): canon §13's mode names,
    // unconstrained at the DB. Do not create a session_mode type.
    mode: text('mode').notNull(),
    factorsJson: jsonb('factorsJson').notNull(), // {google, passkey, stepUpAt}
    ip: text('ip').notNull(),
    userAgent: text('userAgent').notNull(),
    expiresAt: timestamp('expiresAt', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revokedAt', { withTimezone: true }),
    // Phase 30b §2.2: the IDLE timeout is tracked as a LAST-SEEN INSTANT, never as a second
    // expiry column. `expiresAt` is the absolute ceiling (SEC-230, 8 h); idleness is
    // `now() - lastSeenAt > ADMIN_SESSION_IDLE_MINUTES` (SEC-ADM-03, 60 min), computed at read
    // time. Two expiry columns would be two clocks to keep in step and one of them would
    // eventually lie. Phases 30d and 31 expect this exact name.
    lastSeenAt: timestamp('lastSeenAt', { withTimezone: true }).notNull().defaultNow(),
    // Phase 31a §2.1: the coarse, city-level location shown in SEC-230's device list, resolved
    // from the request at sign-in (`x-vercel-ip-city`) and NULL whenever the host does not
    // supply one. A canon-compatible extension of entity #25: `ip` alone is not something a
    // non-technical owner can recognise as "that was me, from home, on Tuesday". Never finer
    // than a city, and never used in any decision.
    city: text('city'),
  },
  (table) => [
    unique('uq_session_token_hash').on(table.tokenHash),
    index('idx_session_subject_type_subject_id').on(table.subjectType, table.subjectId),
    index('idx_session_expires_at').on(table.expiresAt),
  ],
);

/**
 * Wishlist (canon #26) — one list per Customer at v1 (OQ-09). The shared list is `noindex`.
 * `shareToken` is plain text (an opaque share handle), not citext, not uuid.
 */
export const wishlist = pgTable(
  'Wishlist',
  {
    ...universalColumns,
    customerId: uuid('customerId').notNull(),
    shareToken: text('shareToken').notNull(),
    isPublic: boolean('isPublic').notNull(),
  },
  (table) => [
    unique('uq_wishlist_customer_id').on(table.customerId), // one list per Customer (OQ-09)
    unique('uq_wishlist_share_token').on(table.shareToken),
    foreignKey({
      name: 'fk_wishlist_customer_id',
      columns: [table.customerId],
      foreignColumns: [customer.id],
    }),
    index('idx_wishlist_customer_id').on(table.customerId),
  ],
);

/**
 * WishlistItem (canon #26) — a real entity with its own id, NOT one of the two composite-PK
 * join tables (those are ShipmentLine and CouponRedemption, both 5c/5d). "Item" here is
 * canon's own name — the one sanctioned use of the word.
 */
export const wishlistItem = pgTable(
  'WishlistItem',
  {
    ...universalColumns,
    wishlistId: uuid('wishlistId').notNull(),
    productId: uuid('productId').notNull(),
    // When the piece was wishlisted; createdAt is the row write (the ConsentRecord.at pattern).
    addedAt: timestamp('addedAt', { withTimezone: true }).notNull().defaultNow(),
    noteToSelf: text('noteToSelf'),
  },
  (table) => [
    unique('uq_wishlist_item_wishlist_id_product_id').on(table.wishlistId, table.productId),
    foreignKey({
      name: 'fk_wishlist_item_wishlist_id',
      columns: [table.wishlistId],
      foreignColumns: [wishlist.id],
    }),
    index('idx_wishlist_item_wishlist_id').on(table.wishlistId),
    foreignKey({
      name: 'fk_wishlist_item_product_id',
      columns: [table.productId],
      foreignColumns: [product.id],
    }),
    index('idx_wishlist_item_product_id').on(table.productId),
  ],
);
