import type { Tx } from '@repo/core/actions';
import type { MediaRole } from '@repo/core';
import { sql } from 'drizzle-orm';

/**
 * db/repositories/media — the Media and MediaUpload write/read repository behind phase 35e's
 * actions. Raw, readable SQL; takes the caller's transaction first and opens none of its own
 * (canon §6 rule 8). `Media` is POLYMORPHIC (phase 4): a Product's media is `ownerType = 'PRODUCT'`,
 * `ownerId = productId` — there is NO `productId` column, and this file never invents one.
 *
 * **`insertMediaRow` is the ONE place a `Media` row is inserted in the whole build** (35e §2.2,
 * parent criterion 4). `actions/media.ts`'s `media.upload` handler is its only caller; the zoom
 * job, the reorder/update/softDelete actions and the staging actions all UPDATE or read, never
 * INSERT into `Media`.
 */

/** Integer columns arrive as `number` or a decimal string through this driver; normalise once. */
function toInt(value: number | string | null): number | null {
  if (value === null) return null;
  return typeof value === 'string' ? Number.parseInt(value, 10) : value;
}

/* ================================================================================================
 * Product ownership (default deny) — every media action RE-DERIVES it inside the transaction.
 * ============================================================================================== */

export type ProductMediaOwner = {
  readonly productId: string;
  readonly title: string;
};

/**
 * The live Product a media action is scoped to, or `null` when it does not exist or is soft-deleted
 * (DM-04: a soft-deleted row is not a row). The `title` is what `validateAltText` compares against
 * (AT-3) — read FRESHLY here, never a client-supplied title.
 */
export async function readProductMediaOwner(
  tx: Tx,
  productId: string,
): Promise<ProductMediaOwner | null> {
  const result = await tx.execute(sql`
    SELECT "id", "title"
    FROM "Product"
    WHERE "id" = ${productId} AND "deletedAt" IS NULL
    LIMIT 1
  `);
  const row = (result.rows as unknown as readonly { id: string; title: string }[])[0];
  if (row === undefined) return null;
  return { productId: row.id, title: row.title };
}

/* ================================================================================================
 * MediaUpload — the staging table (append-only shape: id + createdAt, no version, no soft-delete).
 * ============================================================================================== */

export type MediaUploadRow = {
  readonly id: string;
  readonly productId: string;
  readonly clientQueueId: string;
  readonly cloudinaryPublicId: string | null;
  readonly originalFilename: string;
  readonly bytes: number;
  readonly width: number;
  readonly height: number;
  readonly dominantHex: string | null;
  readonly status: 'PENDING' | 'UPLOADING' | 'UPLOADED' | 'FAILED';
  readonly errorMessage: string | null;
};

type RawMediaUploadRow = {
  id: string;
  productId: string;
  clientQueueId: string;
  cloudinaryPublicId: string | null;
  originalFilename: string;
  bytes: number | string;
  width: number | string;
  height: number | string;
  dominantHex: string | null;
  status: string;
  errorMessage: string | null;
};

function toMediaUploadRow(row: RawMediaUploadRow): MediaUploadRow {
  return {
    id: row.id,
    productId: row.productId,
    clientQueueId: row.clientQueueId,
    cloudinaryPublicId: row.cloudinaryPublicId,
    originalFilename: row.originalFilename,
    bytes: toInt(row.bytes) ?? 0,
    width: toInt(row.width) ?? 0,
    height: toInt(row.height) ?? 0,
    dominantHex: row.dominantHex,
    status: row.status as MediaUploadRow['status'],
    errorMessage: row.errorMessage,
  };
}

/** One staging row by its own id (what `media.upload` names via `uploadId`), or `null`. */
export async function readMediaUploadById(tx: Tx, id: string): Promise<MediaUploadRow | null> {
  const result = await tx.execute(sql`
    SELECT "id", "productId", "clientQueueId", "cloudinaryPublicId", "originalFilename", "bytes",
           "width", "height", "dominantHex", "status", "errorMessage"
    FROM "MediaUpload"
    WHERE "id" = ${id}
    LIMIT 1
  `);
  const row = (result.rows as unknown as readonly RawMediaUploadRow[])[0];
  return row === undefined ? null : toMediaUploadRow(row);
}

/**
 * One staging row by its FULL `(productId, clientQueueId)` key — never `clientQueueId` alone, which
 * is a hostile browser-generated string (35e §2.3). A caller who names a `productId` they do not own
 * finds no row and is refused, which is the ownership property.
 */
export async function readMediaUploadByKey(
  tx: Tx,
  input: { readonly productId: string; readonly clientQueueId: string },
): Promise<MediaUploadRow | null> {
  const result = await tx.execute(sql`
    SELECT "id", "productId", "clientQueueId", "cloudinaryPublicId", "originalFilename", "bytes",
           "width", "height", "dominantHex", "status", "errorMessage"
    FROM "MediaUpload"
    WHERE "productId" = ${input.productId} AND "clientQueueId" = ${input.clientQueueId}
    LIMIT 1
  `);
  const row = (result.rows as unknown as readonly RawMediaUploadRow[])[0];
  return row === undefined ? null : toMediaUploadRow(row);
}

/** Insert a PENDING staging row. The caller has already read-first for idempotency (35e §2.3). */
export async function insertMediaUpload(
  tx: Tx,
  input: {
    readonly id: string;
    readonly productId: string;
    readonly clientQueueId: string;
    readonly originalFilename: string;
    readonly bytes: number;
  },
): Promise<MediaUploadRow> {
  const result = await tx.execute(sql`
    INSERT INTO "MediaUpload"
      ("id", "productId", "clientQueueId", "originalFilename", "bytes", "width", "height", "status")
    VALUES
      (${input.id}, ${input.productId}, ${input.clientQueueId}, ${input.originalFilename},
       ${input.bytes}, ${0}, ${0}, ${'PENDING'})
    RETURNING "id", "productId", "clientQueueId", "cloudinaryPublicId", "originalFilename", "bytes",
              "width", "height", "dominantHex", "status", "errorMessage"
  `);
  return toMediaUploadRow((result.rows as unknown as readonly RawMediaUploadRow[])[0]!);
}

/** Move a staging row to UPLOADED with the facts Cloudinary returned. Located by the full key. */
export async function markMediaUploadUploaded(
  tx: Tx,
  input: {
    readonly productId: string;
    readonly clientQueueId: string;
    readonly cloudinaryPublicId: string;
    readonly width: number;
    readonly height: number;
    readonly dominantHex: string | null;
  },
): Promise<MediaUploadRow | null> {
  const result = await tx.execute(sql`
    UPDATE "MediaUpload"
    SET "status" = ${'UPLOADED'},
        "cloudinaryPublicId" = ${input.cloudinaryPublicId},
        "width" = ${input.width},
        "height" = ${input.height},
        "dominantHex" = ${input.dominantHex},
        "errorMessage" = NULL
    WHERE "productId" = ${input.productId} AND "clientQueueId" = ${input.clientQueueId}
    RETURNING "id", "productId", "clientQueueId", "cloudinaryPublicId", "originalFilename", "bytes",
              "width", "height", "dominantHex", "status", "errorMessage"
  `);
  const row = (result.rows as unknown as readonly RawMediaUploadRow[])[0];
  return row === undefined ? null : toMediaUploadRow(row);
}

/** Mark a staging row FAILED (retryable — the row is never cleared). Located by the full key. */
export async function markMediaUploadFailed(
  tx: Tx,
  input: {
    readonly productId: string;
    readonly clientQueueId: string;
    readonly errorMessage: string;
  },
): Promise<MediaUploadRow | null> {
  const result = await tx.execute(sql`
    UPDATE "MediaUpload"
    SET "status" = ${'FAILED'}, "errorMessage" = ${input.errorMessage}
    WHERE "productId" = ${input.productId} AND "clientQueueId" = ${input.clientQueueId}
    RETURNING "id", "productId", "clientQueueId", "cloudinaryPublicId", "originalFilename", "bytes",
              "width", "height", "dominantHex", "status", "errorMessage"
  `);
  const row = (result.rows as unknown as readonly RawMediaUploadRow[])[0];
  return row === undefined ? null : toMediaUploadRow(row);
}

/* ================================================================================================
 * Media — the polymorphic row (ownerType = 'PRODUCT', ownerId = productId).
 * ============================================================================================== */

export type MediaRow = {
  readonly id: string;
  readonly ownerId: string;
  readonly role: MediaRole;
  readonly altText: string;
  readonly cloudinaryPublicId: string;
  readonly originalFilename: string | null;
  readonly width: number;
  readonly height: number;
  readonly dominantHex: string | null;
  readonly zoomAssetPublicId: string | null;
  readonly position: number;
  readonly version: number;
};

type RawMediaRow = {
  id: string;
  ownerId: string;
  role: string;
  altText: string;
  cloudinaryPublicId: string;
  originalFilename: string | null;
  width: number | string;
  height: number | string;
  dominantHex: string | null;
  zoomAssetPublicId: string | null;
  position: number | string;
  version: number | string;
};

function toMediaRow(row: RawMediaRow): MediaRow {
  return {
    id: row.id,
    ownerId: row.ownerId,
    role: row.role as MediaRole,
    altText: row.altText,
    cloudinaryPublicId: row.cloudinaryPublicId,
    originalFilename: row.originalFilename,
    width: toInt(row.width) ?? 0,
    height: toInt(row.height) ?? 0,
    dominantHex: row.dominantHex,
    zoomAssetPublicId: row.zoomAssetPublicId,
    position: toInt(row.position) ?? 0,
    version: toInt(row.version) ?? 1,
  };
}

const MEDIA_COLUMNS = sql`"id", "ownerId", "role", "altText", "cloudinaryPublicId", "originalFilename",
  "width", "height", "dominantHex", "zoomAssetPublicId", "position", "version"`;

/** One live Media row by id (for update / reorder / softDelete), or `null` when missing/deleted. */
export async function readMediaRow(tx: Tx, id: string): Promise<MediaRow | null> {
  const result = await tx.execute(sql`
    SELECT ${MEDIA_COLUMNS}
    FROM "Media"
    WHERE "id" = ${id} AND "ownerType" = 'PRODUCT' AND "deletedAt" IS NULL
    LIMIT 1
  `);
  const row = (result.rows as unknown as readonly RawMediaRow[])[0];
  return row === undefined ? null : toMediaRow(row);
}

/** The next gallery position for a Product's media — `max(position) + 1`, 0 for the first shot. */
export async function nextMediaPosition(tx: Tx, productId: string): Promise<number> {
  const result = await tx.execute(sql`
    SELECT COALESCE(max("position") + 1, 0)::int AS "next"
    FROM "Media"
    WHERE "ownerType" = 'PRODUCT' AND "ownerId" = ${productId} AND "deletedAt" IS NULL
  `);
  return (result.rows[0] as { next: number }).next;
}

/**
 * **THE ONE AND ONLY `Media` INSERT IN THE BUILD** (35e §2.2, parent criterion 4). Inserts with
 * `ownerType = 'PRODUCT'`, `ownerId = productId`, the copied `originalFilename` (so 35c's gate and
 * `media.update` keep re-validating alt text against it), and `dominantHex` as the persisted LQIP
 * placeholder (base64 LQIP is deferred again — 35e §3). `zoomAssetPublicId` starts NULL; the job
 * fills it. Images only (`isVideo = false`) — video is a later phase.
 */
export async function insertMediaRow(
  tx: Tx,
  input: {
    readonly id: string;
    readonly productId: string;
    readonly role: MediaRole;
    readonly altText: string;
    readonly cloudinaryPublicId: string;
    readonly originalFilename: string | null;
    readonly width: number;
    readonly height: number;
    readonly dominantHex: string | null;
    readonly position: number;
  },
): Promise<MediaRow> {
  const result = await tx.execute(sql`
    INSERT INTO "Media"
      ("id", "ownerType", "ownerId", "role", "altText", "cloudinaryPublicId", "originalFilename",
       "width", "height", "dominantHex", "position", "isVideo")
    VALUES
      (${input.id}, 'PRODUCT', ${input.productId}, ${input.role}, ${input.altText},
       ${input.cloudinaryPublicId}, ${input.originalFilename}, ${input.width}, ${input.height},
       ${input.dominantHex}, ${input.position}, ${false})
    RETURNING ${MEDIA_COLUMNS}
  `);
  return toMediaRow((result.rows as unknown as readonly RawMediaRow[])[0]!);
}

/**
 * OPTIMISTIC update of a Media row's alt text and role under `expectedVersion` (SM-12). Zero rows
 * ⇒ `null` (the row moved under the caller, or was deleted) — the action turns that into
 * `STALE_VERSION`, never a silent overwrite.
 */
export async function updateMediaAltAndRole(
  tx: Tx,
  input: {
    readonly id: string;
    readonly expectedVersion: number;
    readonly altText: string;
    readonly role: MediaRole;
  },
): Promise<MediaRow | null> {
  const result = await tx.execute(sql`
    UPDATE "Media"
    SET "altText" = ${input.altText}, "role" = ${input.role}, "version" = "version" + 1
    WHERE "id" = ${input.id} AND "ownerType" = 'PRODUCT' AND "deletedAt" IS NULL
      AND "version" = ${input.expectedVersion}
    RETURNING ${MEDIA_COLUMNS}
  `);
  const row = (result.rows as unknown as readonly RawMediaRow[])[0];
  return row === undefined ? null : toMediaRow(row);
}

/**
 * Set the gallery `position` of one Media row to `position`, scoped to its owner. The action calls
 * this once per id in the explicit ordered list (35e §2.2). Returns `true` when a row moved. No
 * version guard: a reorder is a bulk positional operation, not a single-row optimistic edit.
 */
export async function setMediaPosition(
  tx: Tx,
  input: { readonly id: string; readonly productId: string; readonly position: number },
): Promise<boolean> {
  const result = await tx.execute(sql`
    UPDATE "Media"
    SET "position" = ${input.position}
    WHERE "id" = ${input.id} AND "ownerType" = 'PRODUCT' AND "ownerId" = ${input.productId}
      AND "deletedAt" IS NULL
    RETURNING "id"
  `);
  return result.rows.length > 0;
}

/** Every live Media id for a Product, in gallery position order — the reorder action validates
 *  the client's id list against exactly this set (no id may be added, dropped or foreign). */
export async function readMediaIdsForProduct(tx: Tx, productId: string): Promise<string[]> {
  const result = await tx.execute(sql`
    SELECT "id"
    FROM "Media"
    WHERE "ownerType" = 'PRODUCT' AND "ownerId" = ${productId} AND "deletedAt" IS NULL
    ORDER BY "position" ASC
  `);
  return (result.rows as unknown as readonly { id: string }[]).map((r) => r.id);
}

/**
 * SOFT delete (DM-04) under `expectedVersion`: sets `deletedAt` + `deletedBy` + `deleteReason`,
 * never a hard delete. Zero rows ⇒ `null` (moved or already deleted). Deleting the last HERO is
 * ALLOWED here — the publish gate (35c cond 1) is what refuses the publish, not a second gate.
 */
export async function softDeleteMediaRow(
  tx: Tx,
  input: {
    readonly id: string;
    readonly expectedVersion: number;
    readonly deletedBy: string;
    readonly deleteReason: string;
    readonly at: Date;
  },
): Promise<MediaRow | null> {
  const result = await tx.execute(sql`
    UPDATE "Media"
    SET "deletedAt" = ${input.at.toISOString()}, "deletedBy" = ${input.deletedBy},
        "deleteReason" = ${input.deleteReason}, "version" = "version" + 1
    WHERE "id" = ${input.id} AND "ownerType" = 'PRODUCT' AND "deletedAt" IS NULL
      AND "version" = ${input.expectedVersion}
    RETURNING ${MEDIA_COLUMNS}
  `);
  const row = (result.rows as unknown as readonly RawMediaRow[])[0];
  return row === undefined ? null : toMediaRow(row);
}

/* ================================================================================================
 * The zoom job's reads/writes (35e §2.4).
 * ============================================================================================== */

export type MediaZoomFacts = {
  readonly id: string;
  readonly role: MediaRole;
  readonly width: number;
  readonly height: number;
  readonly cloudinaryPublicId: string;
  readonly zoomAssetPublicId: string | null;
};

/** The facts the zoom job needs, or `null` when the Media row is missing/soft-deleted. */
export async function readMediaZoomFacts(tx: Tx, mediaId: string): Promise<MediaZoomFacts | null> {
  const result = await tx.execute(sql`
    SELECT "id", "role", "width", "height", "cloudinaryPublicId", "zoomAssetPublicId"
    FROM "Media"
    WHERE "id" = ${mediaId} AND "ownerType" = 'PRODUCT' AND "deletedAt" IS NULL
    LIMIT 1
  `);
  const row = (result.rows as unknown as readonly {
    id: string;
    role: string;
    width: number | string;
    height: number | string;
    cloudinaryPublicId: string;
    zoomAssetPublicId: string | null;
  }[])[0];
  if (row === undefined) return null;
  return {
    id: row.id,
    role: row.role as MediaRole,
    width: toInt(row.width) ?? 0,
    height: toInt(row.height) ?? 0,
    cloudinaryPublicId: row.cloudinaryPublicId,
    zoomAssetPublicId: row.zoomAssetPublicId,
  };
}

/** Write the derived zoom asset's public id. Idempotent: re-running for the same value is a no-op. */
export async function setMediaZoomAssetPublicId(
  tx: Tx,
  input: { readonly mediaId: string; readonly zoomAssetPublicId: string },
): Promise<void> {
  await tx.execute(sql`
    UPDATE "Media"
    SET "zoomAssetPublicId" = ${input.zoomAssetPublicId}
    WHERE "id" = ${input.mediaId} AND "ownerType" = 'PRODUCT' AND "deletedAt" IS NULL
  `);
}
