import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  index,
  integer,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { universalColumns } from './_columns';
import { mediaOwnerType, mediaRole } from './enums';

/**
 * Media (PRD §20.4.4 #9) — the row is ours, the bytes are Cloudinary's. Declared before
 * Category/Collection so their `heroMediaId` FKs can reference it.
 *
 * `ownerId` is polymorphic — a plain uuid with NO FK: `ownerType` spans PRODUCT…RETURN and
 * half of those entities are later phases.
 */
export const media = pgTable(
  'Media',
  {
    ...universalColumns,
    cloudinaryPublicId: text('cloudinaryPublicId').notNull(),
    ownerType: mediaOwnerType('ownerType').notNull(),
    ownerId: uuid('ownerId').notNull(), // polymorphic — deliberately no FK
    role: mediaRole('role').notNull(), // the locked 8-shot recipe
    // NN-03: NOT NULL, non-empty, never the product title. Length is checked below;
    // "never the title" is asserted in the domain layer, not the DB.
    altText: text('altText').notNull(),
    width: integer('width').notNull(), // every <img> carries width/height (CLS)
    height: integer('height').notNull(),
    dominantHex: char('dominantHex', { length: 7 }),
    zoomAssetPublicId: text('zoomAssetPublicId'), // the separate 2,000–4,000 px sRGB zoom asset
    position: integer('position').notNull(),
    isVideo: boolean('isVideo').notNull(),
    videoDurationSec: integer('videoDurationSec'), // 8–15 s, silent
    // Phase 35a §2.5 / ADM-095: the file's original name, copied from
    // MediaUpload.originalFilename by 35e's media.upload. NULL on every seeded and
    // pre-existing row (never backfilled with a guess); a NULL simply SKIPS the filename rule
    // (35b), it does not fail it.
    originalFilename: text('originalFilename'),
  },
  (table) => [
    // 4b — NN-03: alt text is a real, human sentence; '' and 'photo' are refused by the DB.
    // Phase 35a §2.4(d) / ADM-095: floor raised 10 → 15 (35b raises the domain validator to match).
    check('chk_media_alt_text_min_length', sql`length(trim("altText")) >= 15`),
    // 4b — PRD §18.12 Q-1: an owner's gallery reads in position order.
    index('idx_media_owner_type_owner_id_position').on(
      table.ownerType,
      table.ownerId,
      table.position,
    ),
  ],
);

/**
 * Redirect (PRD §20.4.4 #10) — a published slug is immutable; every change writes one of
 * these. Sold PDPs never 404 (canon §5.2).
 *
 * Carries the FULL universalColumns set: PRD §20.4.3 lists only AuditLog and WebhookEvent as
 * soft-delete exceptions, and the PRD outranks the phase prompt's earlier draft (_context.md §9).
 */
export const redirect = pgTable(
  'Redirect',
  {
    ...universalColumns,
    fromPath: text('fromPath').notNull(), // plain text, not citext (PRD §20.4.4)
    toPath: text('toPath').notNull(),
    statusCode: integer('statusCode').notNull().default(301),
    reason: text('reason').notNull(),
  },
  (table) => [
    // 4b — one permanent answer per old path.
    unique('uq_redirect_from_path').on(table.fromPath),
  ],
);
