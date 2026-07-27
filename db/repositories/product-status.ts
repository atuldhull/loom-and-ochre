import type { Tx } from '@repo/core/actions';
import { sql } from 'drizzle-orm';

/**
 * db/repositories/product-status — the status transitions behind `product.publish` /
 * `.unpublish` / `.archive` (phase 35c §2.3). Each is an OPTIMISTIC write under `expectedVersion`
 * (SM-12, FR-ADMIN-035): zero rows returned means the row moved under the caller and the action
 * turns that into `STALE_VERSION` — never a silent overwrite. Takes the caller's transaction
 * first; opens none of its own (canon §6 rule 8).
 *
 * **Inventory is never touched here** (35c §2.3): publishing lists an object, it does not stock one.
 */

export type ProductStatusRow = {
  readonly id: string;
  readonly status: string;
  readonly version: number;
};

type RawStatusRow = { id: string; status: string; version: number | string };

function toRow(row: RawStatusRow): ProductStatusRow {
  return {
    id: row.id,
    status: row.status,
    version: typeof row.version === 'string' ? Number.parseInt(row.version, 10) : row.version,
  };
}

/** Phase 35d — the state the scheduled-publish job reads FRESHLY at fire time, or `null`. */
export type ProductScheduleState = {
  readonly status: string;
  readonly version: number;
  readonly publishedAt: Date | null;
  readonly slug: string;
};

/**
 * Phase 35d — read the fields the job keys and revalidates on: the CURRENT status (so a second run
 * of the same key, finding the Product no longer `SCHEDULED`, is a no-op), the version (the
 * optimistic guard for the fire-time transition), the chosen `publishedAt` (the job fires only for
 * the instant it was scheduled) and the slug (for the sitemap/tag revalidation). `null` when the
 * Product does not exist or is soft-deleted.
 */
export async function readScheduleState(tx: Tx, id: string): Promise<ProductScheduleState | null> {
  const result = await tx.execute(sql`
    SELECT "status", "version", "publishedAt", "slug"
    FROM "Product"
    WHERE "id" = ${id} AND "deletedAt" IS NULL
    LIMIT 1
  `);
  const row = (result.rows as unknown as readonly {
    status: string;
    version: number | string;
    publishedAt: Date | string | null;
    slug: string;
  }[])[0];
  if (row === undefined) return null;
  const publishedAt =
    row.publishedAt === null
      ? null
      : row.publishedAt instanceof Date
        ? row.publishedAt
        : new Date(row.publishedAt);
  return {
    status: row.status,
    version: typeof row.version === 'string' ? Number.parseInt(row.version, 10) : row.version,
    publishedAt,
    slug: row.slug,
  };
}

/** Read one live Product's status and version, or `null` (missing or soft-deleted, DM-04). */
export async function readProductStatus(tx: Tx, id: string): Promise<ProductStatusRow | null> {
  const result = await tx.execute(sql`
    SELECT "id", "status", "version" FROM "Product"
    WHERE "id" = ${id} AND "deletedAt" IS NULL LIMIT 1
  `);
  const row = (result.rows as unknown as readonly RawStatusRow[])[0];
  return row === undefined ? null : toRow(row);
}

/**
 * Set a Product's status under its version. `setPublishedAt` stamps `publishedAt = now()` (used by
 * publish, which records first-live time); unpublish and archive leave it untouched. Returns the
 * updated row, or `null` when the version did not match (⇒ `STALE_VERSION`).
 */
export async function updateProductStatus(
  tx: Tx,
  input: {
    readonly id: string;
    readonly expectedVersion: number;
    readonly status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
    readonly setPublishedAt: boolean;
  },
): Promise<ProductStatusRow | null> {
  const result = await tx.execute(sql`
    UPDATE "Product" SET
      "status" = CAST(${input.status} AS "product_status"),
      "publishedAt" = CASE WHEN ${input.setPublishedAt} THEN now() ELSE "publishedAt" END,
      "updatedAt" = now(),
      "version" = "version" + 1
    WHERE "id" = ${input.id}
      AND "version" = ${input.expectedVersion}
      AND "deletedAt" IS NULL
    RETURNING "id", "status", "version"
  `);
  const row = (result.rows as unknown as readonly RawStatusRow[])[0];
  return row === undefined ? null : toRow(row);
}

/**
 * Phase 35d — set a Product `SCHEDULED` with an explicit future `publishedAt`, under its version.
 * Optimistic (SM-12): zero rows ⇒ the row moved under the caller ⇒ `STALE_VERSION`. Unlike publish,
 * the go-live instant is CHOSEN, not `now()`, so it is bound as a parameter. `SCHEDULED` is not
 * `DRAFT`, so 35a's `trg_variant_has_inr_price` demands the INR price row at COMMIT — intended.
 */
export async function scheduleProduct(
  tx: Tx,
  input: {
    readonly id: string;
    readonly expectedVersion: number;
    readonly publishedAt: Date;
  },
): Promise<ProductStatusRow | null> {
  const result = await tx.execute(sql`
    UPDATE "Product" SET
      "status" = CAST('SCHEDULED' AS "product_status"),
      "publishedAt" = ${input.publishedAt},
      "updatedAt" = now(),
      "version" = "version" + 1
    WHERE "id" = ${input.id}
      AND "version" = ${input.expectedVersion}
      AND "deletedAt" IS NULL
    RETURNING "id", "status", "version"
  `);
  const row = (result.rows as unknown as readonly RawStatusRow[])[0];
  return row === undefined ? null : toRow(row);
}
