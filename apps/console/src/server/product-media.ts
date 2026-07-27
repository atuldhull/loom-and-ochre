import 'server-only';

import { sql } from 'drizzle-orm';

import { consoleDatabase } from './database';

/**
 * The product editor's media read side (phase 35h §2.5). The SERVER is the system of record
 * (canon §3): it loads this Product's `MediaUpload` staging rows AND its live `Media` rows, and
 * hands both to the client so the resumable queue can RECONCILE its IndexedDB cache against them on
 * mount — letting the server win (UPLOADED is done, FAILED is retryable).
 *
 * A read: no transaction, no `AuditLog` row, through the pooled `consoleDatabase.db`, exactly as
 * `loadProductEditor` / `loadProductPanelData` do. `Media` is POLYMORPHIC — a Product's media is
 * `ownerType = 'PRODUCT'`, `ownerId = productId`; there is no `productId` column here.
 */

/** One staging row as the client's queue model consumes it. */
export type EditorServerUpload = {
  readonly clientQueueId: string;
  readonly uploadId: string;
  readonly status: 'PENDING' | 'UPLOADING' | 'UPLOADED' | 'FAILED';
  readonly originalFilename: string;
  readonly cloudinaryPublicId: string | null;
  readonly width: number;
  readonly height: number;
  readonly dominantHex: string | null;
  readonly errorMessage: string | null;
};

/** One live photograph as the gallery + role checklist consume it. */
export type EditorServerMedia = {
  readonly id: string;
  readonly role: string;
  readonly altText: string;
  readonly cloudinaryPublicId: string;
  readonly width: number;
  readonly height: number;
  readonly dominantHex: string | null;
  readonly zoomAssetPublicId: string | null;
  readonly position: number;
  readonly version: number;
};

export type ProductMediaData = {
  readonly serverUploads: readonly EditorServerUpload[];
  readonly serverMedia: readonly EditorServerMedia[];
};

function toInt(value: number | string | null): number {
  if (value === null) return 0;
  return typeof value === 'string' ? Number.parseInt(value, 10) : value;
}

/** Load the media queue + gallery for a Product. Empty arrays are normal (a brand-new draft). */
export async function loadProductMedia(productId: string): Promise<ProductMediaData> {
  const db = consoleDatabase.db;

  const uploadsResult = await db.execute(sql`
    SELECT "id", "clientQueueId", "status", "originalFilename", "cloudinaryPublicId",
           "width", "height", "dominantHex", "errorMessage"
    FROM "MediaUpload"
    WHERE "productId" = ${productId}
    ORDER BY "createdAt" ASC
  `);
  const serverUploads = (uploadsResult.rows as unknown as readonly {
    id: string;
    clientQueueId: string;
    status: string;
    originalFilename: string;
    cloudinaryPublicId: string | null;
    width: number | string;
    height: number | string;
    dominantHex: string | null;
    errorMessage: string | null;
  }[]).map((row) => ({
    uploadId: row.id,
    clientQueueId: row.clientQueueId,
    status: row.status as EditorServerUpload['status'],
    originalFilename: row.originalFilename,
    cloudinaryPublicId: row.cloudinaryPublicId,
    width: toInt(row.width),
    height: toInt(row.height),
    dominantHex: row.dominantHex,
    errorMessage: row.errorMessage,
  }));

  const mediaResult = await db.execute(sql`
    SELECT "id", "role", "altText", "cloudinaryPublicId", "width", "height", "dominantHex",
           "zoomAssetPublicId", "position", "version"
    FROM "Media"
    WHERE "ownerType" = 'PRODUCT' AND "ownerId" = ${productId} AND "deletedAt" IS NULL
    ORDER BY "position" ASC
  `);
  const serverMedia = (mediaResult.rows as unknown as readonly {
    id: string;
    role: string;
    altText: string;
    cloudinaryPublicId: string;
    width: number | string;
    height: number | string;
    dominantHex: string | null;
    zoomAssetPublicId: string | null;
    position: number | string;
    version: number | string;
  }[]).map((row) => ({
    id: row.id,
    role: row.role,
    altText: row.altText,
    cloudinaryPublicId: row.cloudinaryPublicId,
    width: toInt(row.width),
    height: toInt(row.height),
    dominantHex: row.dominantHex,
    zoomAssetPublicId: row.zoomAssetPublicId,
    position: toInt(row.position),
    version: toInt(row.version) || 1,
  }));

  return { serverUploads, serverMedia };
}
