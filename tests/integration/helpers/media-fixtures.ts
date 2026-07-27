import { newId } from '@repo/core';
import { pools as repoDbPools } from '@repo/db';
import { sql } from 'drizzle-orm';

import type { AdminActionRequest } from '../../../apps/console/src/actions/_guard';
import { env } from '../../../apps/console/src/env';
import { consoleDatabase } from '../../../apps/console/src/server/database';
import {
  closeConsolePools,
  cookieHeader,
  insertAdminCredentials,
  insertAdminSession,
} from '../../console/helpers/admin-session-fixtures';

/**
 * Shared fixtures for phase 35e's integration specs. They talk to the REAL Postgres through the
 * CONSOLE's own pool (the module instance the actions use), so a row written here is a row the
 * kernel can see. The admin-session and product graphs are the same ones the 31b/35c suites use —
 * reused, never forked.
 */

/**
 * A fully set-up admin session (two passkeys, recovery codes acknowledged, both factors), plus the
 * fresh per-class step-ups a caller names. This is what a NON-guarded media action needs; a guarded
 * one (`media.softDelete`) additionally names `{ DELETION: <now> }`.
 */
export async function fullyAuthedSession(
  adminUserId: string,
  stepUpAt: Record<string, string> = {},
): Promise<{ sessionId: string; rawToken: string }> {
  await insertAdminCredentials(adminUserId, 2);
  await consoleDatabase.db.execute(
    sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
  );
  return insertAdminSession({
    adminUserId,
    factorsJson: { google: true, passkey: true, stepUpAt },
  });
}

/** The four-field request the write path reads, on the ADMIN origin, carrying the session cookie. */
export function requestFor(
  rawToken: string | null,
  overrides: Partial<AdminActionRequest> = {},
): AdminActionRequest {
  return {
    origin: env.ADMIN_ORIGIN,
    cookieHeader: rawToken === null ? null : cookieHeader(rawToken),
    ip: '203.0.113.10',
    userAgent: 'Integration/1.0',
    ...overrides,
  };
}

/** A `Request` for the signing ROUTE — the route reads `origin`/`cookie` off real headers. */
export function signRouteRequest(input: {
  readonly rawToken: string | null;
  readonly origin?: string;
  readonly body: unknown;
}): Request {
  const headers: Record<string, string> = {
    origin: input.origin ?? env.ADMIN_ORIGIN,
    'content-type': 'application/json',
  };
  if (input.rawToken !== null) headers.cookie = cookieHeader(input.rawToken);
  return new Request(`${env.ADMIN_ORIGIN}/api/cloudinary/sign`, {
    method: 'POST',
    headers,
    body: JSON.stringify(input.body),
  });
}

/**
 * Insert a `MediaUpload` row straight to Postgres in the status a spec wants — the browser half of
 * the pipeline is 35h, so specs seed the staging table directly rather than driving a fake upload.
 */
export async function insertStagingRow(input: {
  readonly productId: string;
  readonly clientQueueId: string;
  readonly status: 'PENDING' | 'UPLOADING' | 'UPLOADED' | 'FAILED';
  readonly originalFilename: string;
  readonly cloudinaryPublicId?: string | null;
  readonly width?: number;
  readonly height?: number;
  readonly dominantHex?: string | null;
  readonly bytes?: number;
}): Promise<string> {
  const id = newId();
  await consoleDatabase.dbUnpooled.execute(sql`
    INSERT INTO "MediaUpload"
      ("id", "productId", "clientQueueId", "cloudinaryPublicId", "originalFilename", "bytes",
       "width", "height", "dominantHex", "status")
    VALUES
      (${id}, ${input.productId}, ${input.clientQueueId}, ${input.cloudinaryPublicId ?? null},
       ${input.originalFilename}, ${input.bytes ?? 1024}, ${input.width ?? 0}, ${input.height ?? 0},
       ${input.dominantHex ?? null}, ${input.status})
  `);
  return id;
}

/**
 * Insert a `Media` row straight to Postgres for a spec's SETUP (e.g. the zoom job, which is
 * exercised standalone). Production has exactly one Media insert — `media.upload` — and the grep
 * spec proves it; a TEST seeding a row directly is not that call site and does not weaken it.
 * `zoomAssetPublicId` starts NULL so the job's WRITE path is what fills it.
 */
export async function insertMediaDirect(input: {
  readonly productId: string;
  readonly role: string;
  readonly width: number;
  readonly height: number;
  readonly cloudinaryPublicId?: string;
}): Promise<string> {
  const id = newId();
  await consoleDatabase.dbUnpooled.execute(sql`
    INSERT INTO "Media"
      ("id", "ownerType", "ownerId", "role", "altText", "cloudinaryPublicId", "width", "height",
       "position", "isVideo")
    VALUES
      (${id}, 'PRODUCT', ${input.productId}, ${input.role},
       ${'A real, human-written description of the piece in this photograph.'},
       ${input.cloudinaryPublicId ?? `products/${input.productId}/${id}`},
       ${input.width}, ${input.height}, ${0}, ${false})
  `);
  return id;
}

/** Count live Media rows for a Product (ownerType = 'PRODUCT', ownerId = productId). */
export async function countMedia(productId: string): Promise<number> {
  const result = await consoleDatabase.db.execute(sql`
    SELECT count(*)::int AS "n"
    FROM "Media"
    WHERE "ownerType" = 'PRODUCT' AND "ownerId" = ${productId} AND "deletedAt" IS NULL
  `);
  return (result.rows[0] as { n: number }).n;
}

/** Read one Media row's facts (or null) — for asserting altText NOT NULL, role, zoom asset, etc. */
export async function readMedia(mediaId: string): Promise<{
  altText: string;
  role: string;
  width: number;
  height: number;
  zoomAssetPublicId: string | null;
  deletedAt: string | null;
  originalFilename: string | null;
} | null> {
  const result = await consoleDatabase.db.execute(sql`
    SELECT "altText", "role", "width", "height", "zoomAssetPublicId", "deletedAt", "originalFilename"
    FROM "Media" WHERE "id" = ${mediaId} LIMIT 1
  `);
  const row = (result.rows as unknown as readonly {
    altText: string;
    role: string;
    width: number | string;
    height: number | string;
    zoomAssetPublicId: string | null;
    deletedAt: string | null;
    originalFilename: string | null;
  }[])[0];
  if (row === undefined) return null;
  return {
    altText: row.altText,
    role: row.role,
    width: typeof row.width === 'string' ? Number.parseInt(row.width, 10) : row.width,
    height: typeof row.height === 'string' ? Number.parseInt(row.height, 10) : row.height,
    zoomAssetPublicId: row.zoomAssetPublicId,
    deletedAt: row.deletedAt,
    originalFilename: row.originalFilename,
  };
}

/** Read one MediaUpload row's status + facts (or null). */
export async function readStaging(
  productId: string,
  clientQueueId: string,
): Promise<{ status: string; errorMessage: string | null; cloudinaryPublicId: string | null } | null> {
  const result = await consoleDatabase.db.execute(sql`
    SELECT "status", "errorMessage", "cloudinaryPublicId"
    FROM "MediaUpload"
    WHERE "productId" = ${productId} AND "clientQueueId" = ${clientQueueId} LIMIT 1
  `);
  const row = (result.rows as unknown as readonly {
    status: string;
    errorMessage: string | null;
    cloudinaryPublicId: string | null;
  }[])[0];
  return row ?? null;
}

/** Count MediaUpload rows for a (productId, clientQueueId) — the enqueue-idempotency assertion. */
export async function countStaging(productId: string, clientQueueId: string): Promise<number> {
  const result = await consoleDatabase.db.execute(sql`
    SELECT count(*)::int AS "n"
    FROM "MediaUpload"
    WHERE "productId" = ${productId} AND "clientQueueId" = ${clientQueueId}
  `);
  return (result.rows[0] as { n: number }).n;
}

/**
 * Remove every Media and MediaUpload row a spec created for a Product (children of the product
 * graph, but with no FK from Media — it is polymorphic — so they must be deleted explicitly BEFORE
 * the product fixture's own cleanup, in FK-dependency order). `AuditLog` rows are immutable and are
 * left in place, scoped to the fresh per-test ids.
 */
export async function deleteMediaData(productId: string): Promise<void> {
  await consoleDatabase.dbUnpooled.execute(
    sql`DELETE FROM "Media" WHERE "ownerType" = 'PRODUCT' AND "ownerId" = ${productId}`,
  );
  await consoleDatabase.dbUnpooled.execute(
    sql`DELETE FROM "MediaUpload" WHERE "productId" = ${productId}`,
  );
}

/** Close BOTH pools this suite opens: the console's own, and `@repo/db`'s (product fixture). */
export async function closeAllPools(): Promise<void> {
  await closeConsolePools();
  await repoDbPools.poolUnpooled.end();
  await repoDbPools.pool.end();
}
