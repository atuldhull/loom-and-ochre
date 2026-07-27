import { newId } from '@repo/core';
import type { Tx } from '@repo/core/actions';
import { sql } from 'drizzle-orm';

/**
 * db/repositories/product-delete — the soft-delete CASCADE, the restore, and the restore bin
 * (phase 32d §2.1–2.5). Raw, double-quoted SQL; every function takes the caller's transaction
 * first and opens none of its own — the whole cascade is ONE transaction (canon §6 rule 8).
 *
 * **No statement here issues a hard `DELETE`.** Delete = set `deletedAt`/`deletedBy`/
 * `deleteReason`; "remove the delete-time Redirect" on restore is itself a soft delete.
 *
 * SCHEMA TRUTH (mapped from db/schema, and it differs from the phase prompt's prose):
 *  - A `"Piece"` hangs off a `"ProductVariant"` (`"variantId"`), NOT off `"Product"` directly.
 *    A Product's pieces are therefore `WHERE "variantId" IN (its variants)`.
 *  - `"ProductTag"` and `"CollectionMember"` are JOIN tables with `createdAt` only — no
 *    `deletedAt`, so they CANNOT be soft-deleted and are deliberately NOT in the cascade. A
 *    deleted Product vanishes from its tags and collections because every read of those joins is
 *    gated on the Product's own `deletedAt` (the sweep in §2.1), not because the join row moved.
 *    On restore they are "intact" precisely because they were never touched. [ASSUMPTION, flagged]
 *  - `"Media"` is polymorphic (`ownerType`/`ownerId`); a Product's gallery is
 *    `ownerType = 'PRODUCT' AND ownerId = <productId>`. Piece-owned media is not separately
 *    cascaded here. [ASSUMPTION, flagged]
 */

/**
 * The EXACT set a delete soft-deleted, captured by `RETURNING` at delete time and replayed at
 * restore time. It is stored in the delete's `beforeJson` and read back verbatim — never
 * re-derived — so a sibling row soft-deleted separately in between is NOT resurrected (AC 5).
 */
export type ProductCascadeSet = {
  readonly productId: string;
  readonly variantIds: readonly string[];
  readonly inventoryIds: readonly string[];
  readonly pieceIds: readonly string[];
  readonly mediaIds: readonly string[];
  readonly redirectId: string | null;
};

type IdRow = { id: string };

function ids(rows: unknown): string[] {
  return (rows as readonly IdRow[]).map((row) => row.id);
}

/** What a Product delete is decided against, or `null` when the row is gone or already deleted. */
export type ProductDeleteFacts = {
  readonly version: number;
  readonly slug: string;
  readonly wasPublished: boolean;
  readonly ownsSoldPiece: boolean;
};

/** The slug of a live (not soft-deleted) Product, for building a redirect target path. */
export async function readProductSlug(tx: Tx, productId: string): Promise<string | null> {
  const result = await tx.execute(sql`
    SELECT "slug" FROM "Product" WHERE "id" = ${productId} AND "deletedAt" IS NULL LIMIT 1
  `);
  const row = (result.rows as readonly { slug: string }[])[0];
  return row === undefined ? null : row.slug;
}

export async function readProductDeleteFacts(
  tx: Tx,
  productId: string,
): Promise<ProductDeleteFacts | null> {
  const result = await tx.execute(sql`
    SELECT
      p."version" AS "version",
      p."slug"    AS "slug",
      (p."publishedAt" IS NOT NULL) AS "wasPublished",
      EXISTS (
        SELECT 1 FROM "Piece" pc
        JOIN "ProductVariant" v ON pc."variantId" = v."id"
        WHERE v."productId" = p."id" AND pc."soldOrderLineId" IS NOT NULL
      ) AS "ownsSoldPiece"
    FROM "Product" p
    WHERE p."id" = ${productId} AND p."deletedAt" IS NULL
    LIMIT 1
  `);
  const row = (result.rows as readonly { version: number | string; slug: string; wasPublished: boolean; ownsSoldPiece: boolean }[])[0];
  if (row === undefined) return null;
  return {
    version: typeof row.version === 'string' ? Number.parseInt(row.version, 10) : row.version,
    slug: row.slug,
    wasPublished: row.wasPublished,
    ownsSoldPiece: row.ownsSoldPiece,
  };
}

/**
 * Soft-delete the Product and its own rows in one pass, returning the EXACT cascaded set. The
 * Product row is written under its `expectedVersion`: zero rows back ⇒ `null` (stale or already
 * gone), and the caller turns that into `STALE_VERSION` without having touched a child.
 *
 * `redirectToPath` is resolved by the caller (the action looked the target slug up), so this
 * function never decides the redirect — it only writes the row when handed one.
 */
export async function cascadeSoftDeleteProduct(
  tx: Tx,
  args: {
    readonly productId: string;
    readonly expectedVersion: number;
    readonly deletedBy: string;
    readonly reason: string;
    readonly fromPath: string;
    readonly redirectToPath: string | null;
  },
): Promise<ProductCascadeSet | null> {
  const del = sql`"deletedAt" = now(), "deletedBy" = ${args.deletedBy}, "deleteReason" = ${args.reason}, "updatedAt" = now(), "version" = "version" + 1`;

  // 1. The Product itself, under its version. Zero rows ⇒ refuse before any child is touched.
  const product = await tx.execute(sql`
    UPDATE "Product" SET ${del}
    WHERE "id" = ${args.productId} AND "version" = ${args.expectedVersion} AND "deletedAt" IS NULL
    RETURNING "id"
  `);
  if ((product.rows as readonly IdRow[])[0] === undefined) return null;

  // 2. Its own children, capturing exactly what changed (subqueries, so no id-array round-trip).
  const variants = await tx.execute(sql`
    UPDATE "ProductVariant" SET ${del}
    WHERE "productId" = ${args.productId} AND "deletedAt" IS NULL RETURNING "id"
  `);
  const inventory = await tx.execute(sql`
    UPDATE "InventoryItem" SET ${del}
    WHERE "variantId" IN (SELECT "id" FROM "ProductVariant" WHERE "productId" = ${args.productId})
      AND "deletedAt" IS NULL RETURNING "id"
  `);
  const pieces = await tx.execute(sql`
    UPDATE "Piece" SET ${del}
    WHERE "variantId" IN (SELECT "id" FROM "ProductVariant" WHERE "productId" = ${args.productId})
      AND "deletedAt" IS NULL RETURNING "id"
  `);
  const media = await tx.execute(sql`
    UPDATE "Media" SET ${del}
    WHERE "ownerType" = 'PRODUCT' AND "ownerId" = ${args.productId} AND "deletedAt" IS NULL
    RETURNING "id"
  `);

  // 3. The 301, in the SAME transaction, only when the caller resolved a target (§2.2). GONE
  //    writes nothing (the 410 page is a later phase). The row's id is captured so restore can
  //    remove exactly it.
  let redirectId: string | null = null;
  if (args.redirectToPath !== null) {
    // `"Redirect"."id"` carries universalColumns but no DB default — mint it here (uuidv7, as the
    // rest of the schema does), never rely on a default that does not exist.
    const redirect = await tx.execute(sql`
      INSERT INTO "Redirect" ("id", "fromPath", "toPath", "statusCode", "reason")
      VALUES (${newId()}, ${args.fromPath}, ${args.redirectToPath}, 301, ${args.reason})
      ON CONFLICT ("fromPath") DO UPDATE SET
        "toPath" = EXCLUDED."toPath", "statusCode" = 301, "reason" = EXCLUDED."reason",
        "deletedAt" = NULL, "updatedAt" = now()
      RETURNING "id"
    `);
    redirectId = (redirect.rows as readonly IdRow[])[0]?.id ?? null;
  }

  return {
    productId: args.productId,
    variantIds: ids(variants.rows),
    inventoryIds: ids(inventory.rows),
    pieceIds: ids(pieces.rows),
    mediaIds: ids(media.rows),
    redirectId,
  };
}

/**
 * Restore EXACTLY the recorded set: the Product comes back as `DRAFT` (never straight to sale),
 * the captured children are un-deleted by id, and the delete-time `Redirect` is soft-deleted.
 * Returns `false` when the Product is not currently deleted (nothing to restore).
 */
export async function restoreProductCascade(
  tx: Tx,
  args: {
    readonly set: ProductCascadeSet;
    readonly restoredBy: string;
    readonly expectedVersion: number;
  },
): Promise<boolean> {
  const undel = sql`"deletedAt" = NULL, "deletedBy" = NULL, "deleteReason" = NULL, "updatedAt" = now(), "version" = "version" + 1`;

  const product = await tx.execute(sql`
    UPDATE "Product"
    SET "deletedAt" = NULL, "deletedBy" = NULL, "deleteReason" = NULL, "status" = 'DRAFT',
        "updatedAt" = now(), "version" = "version" + 1
    WHERE "id" = ${args.set.productId} AND "deletedAt" IS NOT NULL
      AND "version" = ${args.expectedVersion}
    RETURNING "id"
  `);
  if ((product.rows as readonly IdRow[])[0] === undefined) return false;

  // Un-delete ONLY the ids the delete recorded. An `IN (...)` list built with `sql.join` binds
  // each id as its OWN parameter — robust across drivers, where a bound JS array is not (the
  // neon driver reads `= ANY($1::uuid[])` as a malformed array literal). Empty ⇒ no-op.
  const restoreByIds = async (table: string, idList: readonly string[]): Promise<void> => {
    if (idList.length === 0) return;
    const inList = sql.join(
      idList.map((id) => sql`${id}`),
      sql`, `,
    );
    await tx.execute(sql`
      UPDATE ${sql.raw(`"${table}"`)} SET ${undel}
      WHERE "id" IN (${inList}) AND "deletedAt" IS NOT NULL
    `);
  };
  await restoreByIds('ProductVariant', args.set.variantIds);
  await restoreByIds('InventoryItem', args.set.inventoryIds);
  await restoreByIds('Piece', args.set.pieceIds);
  await restoreByIds('Media', args.set.mediaIds);

  if (args.set.redirectId !== null) {
    await tx.execute(sql`
      UPDATE "Redirect"
      SET "deletedAt" = now(), "deletedBy" = ${args.restoredBy}, "deleteReason" = 'product restored', "updatedAt" = now()
      WHERE "id" = ${args.set.redirectId} AND "deletedAt" IS NULL
    `);
  }
  return true;
}

/**
 * The cascaded set the LATEST `product.softDelete` recorded for this Product, read back from its
 * ledger row's `afterJson` (§2.2/§2.3, AC 5). Restore replays exactly this — it never re-derives
 * the set — so a sibling soft-deleted separately in between is not resurrected. `null` when there
 * is no delete on record.
 */
export async function findLatestDeleteCascade(
  tx: Tx,
  productId: string,
): Promise<ProductCascadeSet | null> {
  const result = await tx.execute(sql`
    SELECT "afterJson" FROM "AuditLog"
    WHERE "entityType" = 'Product' AND "entityId" = ${productId} AND "action" = 'product.softDelete'
    ORDER BY "at" DESC, "createdAt" DESC
    LIMIT 1
  `);
  const row = (result.rows as readonly { afterJson: unknown }[])[0];
  if (row === undefined || row.afterJson === null || typeof row.afterJson !== 'object') return null;
  const cascade = (row.afterJson as { cascade?: unknown }).cascade;
  if (cascade === undefined || cascade === null || typeof cascade !== 'object') return null;
  const set = cascade as ProductCascadeSet;
  // Trust the shape but coerce the arrays defensively — a ledger row is data, and a malformed one
  // must not crash a restore into a 500.
  return {
    productId,
    variantIds: Array.isArray(set.variantIds) ? set.variantIds : [],
    inventoryIds: Array.isArray(set.inventoryIds) ? set.inventoryIds : [],
    pieceIds: Array.isArray(set.pieceIds) ? set.pieceIds : [],
    mediaIds: Array.isArray(set.mediaIds) ? set.mediaIds : [],
    redirectId: typeof set.redirectId === 'string' ? set.redirectId : null,
  };
}

/** What a Piece delete is decided against, or `null` when the row is gone or already deleted. */
export type PieceDeleteFacts = {
  readonly version: number;
  readonly hasSoldOrderLine: boolean;
  readonly hasActiveReservation: boolean;
};

export async function readPieceDeleteFacts(
  tx: Tx,
  pieceId: string,
): Promise<PieceDeleteFacts | null> {
  const result = await tx.execute(sql`
    SELECT
      pc."version" AS "version",
      (pc."soldOrderLineId" IS NOT NULL) AS "hasSoldOrderLine",
      EXISTS (
        SELECT 1 FROM "Reservation" r WHERE r."pieceId" = pc."id" AND r."status" = 'ACTIVE'
      ) AS "hasActiveReservation"
    FROM "Piece" pc
    WHERE pc."id" = ${pieceId} AND pc."deletedAt" IS NULL
    LIMIT 1
  `);
  const row = (result.rows as readonly { version: number | string; hasSoldOrderLine: boolean; hasActiveReservation: boolean }[])[0];
  if (row === undefined) return null;
  return {
    version: typeof row.version === 'string' ? Number.parseInt(row.version, 10) : row.version,
    hasSoldOrderLine: row.hasSoldOrderLine,
    hasActiveReservation: row.hasActiveReservation,
  };
}

/** Soft-delete one Piece under its version. Zero rows ⇒ `null` (stale or already gone). */
export async function softDeletePiece(
  tx: Tx,
  args: {
    readonly pieceId: string;
    readonly expectedVersion: number;
    readonly deletedBy: string;
    readonly reason: string;
  },
): Promise<{ id: string } | null> {
  const result = await tx.execute(sql`
    UPDATE "Piece"
    SET "deletedAt" = now(), "deletedBy" = ${args.deletedBy}, "deleteReason" = ${args.reason},
        "updatedAt" = now(), "version" = "version" + 1
    WHERE "id" = ${args.pieceId} AND "version" = ${args.expectedVersion} AND "deletedAt" IS NULL
    RETURNING "id"
  `);
  const row = (result.rows as readonly IdRow[])[0];
  return row === undefined ? null : { id: row.id };
}

/**
 * The 30-day restore bin (§2.5): everything soft-deleted within the window, newest first, with
 * what it was, who deleted it, when and why. After 30 days a row LEAVES the bin but the row
 * remains — the window is a `WHERE`, never a delete.
 */
export type RecentlyDeleted = {
  readonly entityType: string;
  readonly id: string;
  readonly label: string;
  readonly deletedAt: Date;
  readonly deletedBy: string | null;
  readonly deleteReason: string | null;
};

export async function listRecentlyDeleted(
  tx: Tx,
  args: { readonly within?: string } = {},
): Promise<readonly RecentlyDeleted[]> {
  const within = args.within ?? '30 days';
  const result = await tx.execute(sql`
    SELECT 'Product' AS "entityType", "id", "title" AS "label", "deletedAt", "deletedBy", "deleteReason"
    FROM "Product"
    WHERE "deletedAt" IS NOT NULL AND "deletedAt" > now() - ${within}::interval
    ORDER BY "deletedAt" DESC
  `);
  return (result.rows as readonly {
    entityType: string;
    id: string;
    label: string;
    deletedAt: string | Date;
    deletedBy: string | null;
    deleteReason: string | null;
  }[]).map((row) => ({
    entityType: row.entityType,
    id: row.id,
    label: row.label,
    deletedAt: row.deletedAt instanceof Date ? row.deletedAt : new Date(row.deletedAt),
    deletedBy: row.deletedBy,
    deleteReason: row.deleteReason,
  }));
}
