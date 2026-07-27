import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { joinTableColumns, universalColumns } from './_columns';
import { product } from './catalogue';
import { tagType } from './enums';
import { media } from './media';

/**
 * Category (PRD §20.4.4 #5; canon §4.1) — structural, exclusive, exactly two levels.
 * The products-live-on-a-leaf trigger is 4c's; the locked tree is seeded in phase 6.
 */
export const category = pgTable(
  'Category',
  {
    ...universalColumns,
    slug: text('slug').notNull(), // plain text, not citext (PRD §20.4.4)
    title: text('title').notNull(),
    parentId: uuid('parentId'), // null for L1
    depth: integer('depth').notNull(),
    position: integer('position').notNull(),
    seoTitle: text('seoTitle'),
    seoDescription: text('seoDescription'),
    heroMediaId: uuid('heroMediaId'),
  },
  (table) => [
    foreignKey({
      name: 'fk_category_parent_id',
      columns: [table.parentId],
      foreignColumns: [table.id],
    }),
    foreignKey({
      name: 'fk_category_hero_media_id',
      columns: [table.heroMediaId],
      foreignColumns: [media.id],
    }),
    index('idx_category_parent_id').on(table.parentId),
    index('idx_category_hero_media_id').on(table.heroMediaId),
    // 4b — canon §4.1: exactly two levels, and an L1 is exactly a parentless row.
    unique('uq_category_slug').on(table.slug),
    check('chk_category_depth', sql`"depth" IN (1, 2)`),
    check('chk_category_root_iff_no_parent', sql`("depth" = 1) = ("parentId" IS NULL)`),
  ],
);

/**
 * Tag (PRD §20.4.4 #6; canon §4.2) — typed, from a CLOSED vocabulary. No free-text tags.
 * `isDerived` is true for `price-band` and `availability-type` — never hand-set.
 */
export const tag = pgTable(
  'Tag',
  {
    ...universalColumns,
    type: tagType('type').notNull(),
    slug: text('slug').notNull(), // plain text, not citext (PRD §20.4.4)
    label: text('label').notNull(),
    isDerived: boolean('isDerived').notNull(),
  },
  (table) => [
    // 4b — canon §4.2: the vocabulary is `type:value`; one row per pair.
    unique('uq_tag_type_slug').on(table.type, table.slug),
  ],
);

/** ProductTag (PRD §20.4.4 #7) — join table: composite PK + createdAt only (PRD §20.4.3). */
export const productTag = pgTable(
  'ProductTag',
  {
    productId: uuid('productId').notNull(),
    tagId: uuid('tagId').notNull(),
    ...joinTableColumns,
  },
  (table) => [
    primaryKey({ columns: [table.productId, table.tagId] }),
    foreignKey({
      name: 'fk_product_tag_product_id',
      columns: [table.productId],
      foreignColumns: [product.id],
    }),
    foreignKey({
      name: 'fk_product_tag_tag_id',
      columns: [table.tagId],
      foreignColumns: [tag.id],
    }),
    index('idx_product_tag_product_id').on(table.productId),
    // PRD §20.4.4 #7: "this is the facet index."
    index('idx_product_tag_tag_id').on(table.tagId),
  ],
);

/**
 * Collection (PRD §20.4.4 #8; canon §4.3) — editorial, hand-ordered, non-exclusive. The
 * editorial intro (≤60 words) and module order live in Sanity, keyed by this id (DM-10).
 * The launch set is seeded in phase 6.
 */
export const collection = pgTable(
  'Collection',
  {
    ...universalColumns,
    slug: text('slug').notNull(), // plain text, not citext (PRD §20.4.4)
    title: text('title').notNull(),
    heroMediaId: uuid('heroMediaId'),
    startsAt: timestamp('startsAt', { withTimezone: true }),
    endsAt: timestamp('endsAt', { withTimezone: true }),
    isFeatured: boolean('isFeatured').notNull(),
    // `the-sold-archive` is `noindex, follow` at collection level; member PDPs stay indexed.
    robots: text('robots').notNull(),
    seoTitle: text('seoTitle'),
    seoDescription: text('seoDescription'),
  },
  (table) => [
    foreignKey({
      name: 'fk_collection_hero_media_id',
      columns: [table.heroMediaId],
      foreignColumns: [media.id],
    }),
    index('idx_collection_hero_media_id').on(table.heroMediaId),
    // 4b — canon §4.4: /collections/{collection-slug}.
    unique('uq_collection_slug').on(table.slug),
  ],
);

/** CollectionMember (PRD §20.4.4 #8) — hand-sorted join table: composite PK + createdAt only. */
export const collectionMember = pgTable(
  'CollectionMember',
  {
    collectionId: uuid('collectionId').notNull(),
    productId: uuid('productId').notNull(),
    position: integer('position').notNull(), // hand-sorted — Aarti's merchandising lever
    ...joinTableColumns,
  },
  (table) => [
    primaryKey({ columns: [table.collectionId, table.productId] }),
    foreignKey({
      name: 'fk_collection_member_collection_id',
      columns: [table.collectionId],
      foreignColumns: [collection.id],
    }),
    foreignKey({
      name: 'fk_collection_member_product_id',
      columns: [table.productId],
      foreignColumns: [product.id],
    }),
    index('idx_collection_member_collection_id').on(table.collectionId),
    index('idx_collection_member_product_id').on(table.productId),
    // 4b — PRD §18.12 Q-6: collection members read hand-ordered.
    index('idx_collection_member_collection_id_position').on(table.collectionId, table.position),
  ],
);
