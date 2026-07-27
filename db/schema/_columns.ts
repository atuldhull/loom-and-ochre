import { newId } from '@repo/core';
import { customType, integer, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * citext — Drizzle has no built-in builder for it; the extension itself ships in migration
 * 0000. Only `Product.slug`, `ProductVariant.sku` (PRD §20.4.4) and 5b's `Customer.email`,
 * `Cart.couponCode` (PRD §20.4.5/§20.4.6) use it; `Category.slug`, `Collection.slug`,
 * `Tag.slug`, `Redirect.fromPath`, `Session.tokenHash` and `Wishlist.shareToken` stay plain
 * `text` — do not upgrade them silently.
 */
export const citext = customType<{ data: string }>({ dataType: () => 'citext' });

/**
 * The universal-column convention (PRD §20.4.3), defined once and spread, so
 * `universalColumns` and `appendOnlyColumns` cannot drift apart.
 *
 * The three builders are functions, not shared instances: Drizzle column builders are
 * mutable, and sharing one instance across tables would alias their state.
 */

// DM-03: UUID v7, minted in TypeScript. `$defaultFn` is a Drizzle-side default — the
// generated SQL carries NO `DEFAULT` on `id`.
const idColumn = () => uuid('id').primaryKey().$defaultFn(newId);
const createdAtColumn = () => timestamp('createdAt', { withTimezone: true }).notNull().defaultNow();

/** AuditLog, WebhookEvent — append-only tables carry no update/delete machinery (§20.4.3). */
export const appendOnlyColumns = { id: idColumn(), createdAt: createdAtColumn() };

/** ProductTag, CollectionMember, ShipmentLine, CouponRedemption — join tables carry createdAt only. */
export const joinTableColumns = { createdAt: createdAtColumn() };

/** Every business table (Phases 4–5). */
export const universalColumns = {
  ...appendOnlyColumns,
  // trigger-maintained (DM-06) — set_updated_at() lands in migration 0003, attached in Phases 4–5
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deletedAt', { withTimezone: true }), // DM-04 soft delete
  // FK to AdminUser.id is declared in db/migrations/0011_deleted_by_fks.sql (declaring it
  // here would make _columns.ts import admin.ts — a circular import, since every schema
  // module imports _columns.ts). Tables created in 5b/5c/5d declare their own
  // fk_<table>_deleted_by in their own migration.
  deletedBy: uuid('deletedBy'),
  deleteReason: text('deleteReason'),
  version: integer('version').notNull().default(1), // SM-12 optimistic concurrency
};
