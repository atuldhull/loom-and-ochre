import { newId } from '@repo/core';
import { PIECE_SOLD_NOT_DELETABLE_MESSAGE } from '@repo/core/soft-delete';
import { readPieceDeleteFacts } from '@repo/db/repositories/product-delete';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { softDeletePieceAction } from '../../apps/console/src/actions/piece';
import { restoreProduct, softDeleteProduct } from '../../apps/console/src/actions/product';
import { env } from '../../apps/console/src/env';
import { consoleDatabase } from '../../apps/console/src/server/database';
import { makeProductFixture } from '../db/helpers/product-fixture';
import {
  closeConsolePools,
  cookieHeader,
  deleteAdminFixtures,
  insertAdminCredentials,
  insertAdminSession,
  insertAdminUser,
  readAlertRows,
  readAuditRows,
} from '../console/helpers/admin-session-fixtures';

// `softDeletePieceAction` is imported for its registration side effect and asserted-on below.
void softDeletePieceAction;

/**
 * Phase 32d §6 — the CASCADE, the restore, the redirect and the 30-day bin, against a REAL
 * Postgres. Given/When/Then; no mocked database (canon §8). The pure sold/reserved refusals live
 * in `tests/core/soft-delete.test.ts`; here we prove the mechanism they gate.
 *
 * [DEFERRED, flagged] The sold-Piece END-TO-END refusal needs a real `OrderLine`
 * (`soldOrderLineId` carries `fk_piece_soldorderlineid`, 0014) and the reserved refusal a real
 * `Cart`+`Reservation` graph; no fixture builds either yet. The DECISION is covered by the pure
 * test; here we assert `readPieceDeleteFacts` reads a not-sold/not-reserved Piece correctly, so
 * the fact the refusal reads is proven, and the end-to-end refusal is left for verification.
 */

const USER_AGENT = 'SoftDeleteTest/1.0';
let adminUserId: string;
let clientIp: string;
/** Fixture teardown runs BEFORE the admin is deleted (rows carry `deletedBy` → AdminUser). */
let cleanups: Array<() => Promise<void>>;

beforeEach(async () => {
  adminUserId = await insertAdminUser({ isActive: true });
  clientIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}-${adminUserId.slice(0, 8)}`;
  cleanups = [];
});

afterEach(async () => {
  for (const cleanup of cleanups.reverse()) {
    try {
      await cleanup();
    } catch {
      // A best-effort teardown must not mask the test's own failure.
    }
  }
  await deleteAdminFixtures(adminUserId);
});

afterAll(async () => {
  await closeConsolePools();
});

/** A fully-authenticated admin with a FRESH `DELETION` step-up — mirrors the adversarial suite. */
async function deletionSession(): Promise<{ rawToken: string }> {
  await insertAdminCredentials(adminUserId, 2);
  await consoleDatabase.db.execute(
    sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
  );
  const { rawToken } = await insertAdminSession({
    adminUserId,
    factorsJson: { google: true, passkey: true, stepUpAt: { DELETION: new Date().toISOString() } },
    ip: clientIp,
    userAgent: USER_AGENT,
  });
  return { rawToken };
}

function requestFor(rawToken: string) {
  return {
    origin: env.ADMIN_ORIGIN,
    cookieHeader: cookieHeader(rawToken),
    ip: clientIp,
    userAgent: USER_AGENT,
  };
}

/**
 * Seed a Product graph and register its teardown. Fixtures are DRAFT deliberately: a PUBLISHED
 * fixture created and deleted mid-test churns the catalogue-wide `ALL` listing that
 * `catalog-listing.scope.test.ts` walks in parallel, shifting its pagination offsets. The
 * redirect path is still exercised — the handler writes the 301 on `mode: 'REDIRECT'` regardless
 * of whether the Product was published (a redirect to a draft is harmless; the "published ⇒
 * redirect required" gate is a `redirectDecisionRequired` unit in the pure test).
 */
async function seedProduct(status: 'DRAFT' | 'PUBLISHED') {
  const fixture = await makeProductFixture({ status });
  cleanups.push(() => fixture.cleanup());
  return fixture;
}

/** Insert one PRODUCT-owned Media row (register teardown) so the media cascade has something to move. */
async function insertProductMedia(productId: string): Promise<string> {
  const id = newId();
  await consoleDatabase.db.execute(sql`
    INSERT INTO "Media" ("id", "cloudinaryPublicId", "ownerType", "ownerId", "role", "altText",
      "width", "height", "position", "isVideo")
    VALUES (${id}, ${`bua/test/${id}`}, 'PRODUCT', ${productId}, 'HERO',
      'A hand-painted indigo field under a low winter sun', 1600, 2000, 0, false)
  `);
  cleanups.push(async () => {
    await consoleDatabase.db.execute(sql`DELETE FROM "Media" WHERE "id" = ${id}`);
  });
  return id;
}

function registerRedirectCleanup(fromPath: string): void {
  cleanups.push(async () => {
    await consoleDatabase.db.execute(sql`DELETE FROM "Redirect" WHERE "fromPath" = ${fromPath}`);
  });
}

async function slugOf(productId: string): Promise<string> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT "slug" FROM "Product" WHERE "id" = ${productId}`,
  );
  return (result.rows as unknown as readonly { slug: string }[])[0]?.slug ?? '';
}

async function isDeleted(table: string, id: string): Promise<boolean> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT "deletedAt" FROM ${sql.raw(`"${table}"`)} WHERE "id" = ${id}`,
  );
  const row = (result.rows as unknown as readonly { deletedAt: unknown }[])[0];
  return row !== undefined && row.deletedAt !== null;
}

async function productStatus(id: string): Promise<string | null> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT "status" FROM "Product" WHERE "id" = ${id}`,
  );
  return (result.rows as unknown as readonly { status: string }[])[0]?.status ?? null;
}

async function redirectFor(fromPath: string): Promise<{ toPath: string; deletedAt: unknown } | null> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT "toPath", "deletedAt" FROM "Redirect" WHERE "fromPath" = ${fromPath}`,
  );
  return (result.rows as unknown as readonly { toPath: string; deletedAt: unknown }[])[0] ?? null;
}

describe('product.softDelete — the cascade, the redirect, and the ledger', () => {
  it('given a Product (draft) with a redirect target, when it is soft-deleted, then the whole graph moves, a 301 is written, and the ledger records it (FR-STUDIO-050/052)', async () => {
    const target = await seedProduct('DRAFT');
    const victim = await seedProduct('DRAFT');
    const mediaId = await insertProductMedia(victim.ids.productId);
    const victimSlug = await slugOf(victim.ids.productId);
    registerRedirectCleanup(`/products/${victimSlug}`);
    const { rawToken } = await deletionSession();

    const result = await softDeleteProduct(
      {
        productId: victim.ids.productId,
        expectedVersion: 1,
        idempotencyKey: `del-${victim.ids.productId}`,
        reason: 'Removing this piece from the shop.',
        redirect: { mode: 'REDIRECT', targetProductId: target.ids.productId },
      },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(true);
    expect(await isDeleted('Product', victim.ids.productId)).toBe(true);
    expect(await isDeleted('ProductVariant', victim.ids.variantId)).toBe(true);
    expect(await isDeleted('InventoryItem', victim.ids.inventoryItemId)).toBe(true);
    expect(await isDeleted('Piece', victim.ids.pieceId)).toBe(true);
    expect(await isDeleted('Media', mediaId)).toBe(true);

    const redirect = await redirectFor(`/products/${victimSlug}`);
    expect(redirect).not.toBeNull();
    expect(redirect?.toPath).toBe(`/products/${await slugOf(target.ids.productId)}`);
    expect(redirect?.deletedAt).toBeNull();

    // FR-STUDIO-052: one ledger row PER cascaded entity (Product + variant + inventory + piece +
    // media = 5), and exactly ONE DELETION alert.
    const deleteRows = (await readAuditRows(adminUserId)).filter(
      (row) => row.action === 'product.softDelete',
    );
    expect(deleteRows.length).toBe(5);
    expect((await readAlertRows(adminUserId)).filter((a) => a.type === 'DELETION').length).toBe(1);
  });

  it('given a never-published draft with GONE, when it is soft-deleted, then NO redirect is written', async () => {
    const victim = await seedProduct('DRAFT');
    const victimSlug = await slugOf(victim.ids.productId);
    const { rawToken } = await deletionSession();

    const result = await softDeleteProduct(
      {
        productId: victim.ids.productId,
        expectedVersion: 1,
        idempotencyKey: `del-${victim.ids.productId}`,
        reason: 'Removing this draft.',
        redirect: { mode: 'GONE' },
      },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(true);
    expect(await redirectFor(`/products/${victimSlug}`)).toBeNull();
  });
});

describe('product.restore — back as DRAFT, the recorded set, the redirect removed', () => {
  it('given a soft-deleted Product, when it is restored, then it returns as DRAFT, its graph is back, and the delete-time Redirect is removed (§2.3)', async () => {
    const target = await seedProduct('DRAFT');
    const victim = await seedProduct('DRAFT');
    const victimSlug = await slugOf(victim.ids.productId);
    registerRedirectCleanup(`/products/${victimSlug}`);
    const { rawToken } = await deletionSession();

    await softDeleteProduct(
      {
        productId: victim.ids.productId,
        expectedVersion: 1,
        idempotencyKey: `del-${victim.ids.productId}`,
        reason: 'Removing this piece from the shop.',
        redirect: { mode: 'REDIRECT', targetProductId: target.ids.productId },
      },
      requestFor(rawToken),
    );

    // The delete bumped the version 1 -> 2; restore is a versioned action.
    const restore = await restoreProduct(
      { productId: victim.ids.productId, expectedVersion: 2, idempotencyKey: `res-${victim.ids.productId}` },
      requestFor(rawToken),
    );

    expect(restore.ok).toBe(true);
    expect(await productStatus(victim.ids.productId)).toBe('DRAFT');
    expect(await isDeleted('Product', victim.ids.productId)).toBe(false);
    expect(await isDeleted('ProductVariant', victim.ids.variantId)).toBe(false);
    expect(await isDeleted('InventoryItem', victim.ids.inventoryItemId)).toBe(false);
    expect(await isDeleted('Piece', victim.ids.pieceId)).toBe(false);
    const redirect = await redirectFor(`/products/${victimSlug}`);
    expect(redirect?.deletedAt).not.toBeNull();
  });
});

describe('the 30-day restore bin (§2.5)', () => {
  it('given a Product deleted 31 days ago, when the bin is read, then it is absent — but the row still exists (data test, not UI)', async () => {
    const victim = await seedProduct('DRAFT');
    const { rawToken } = await deletionSession();

    await softDeleteProduct(
      {
        productId: victim.ids.productId,
        expectedVersion: 1,
        idempotencyKey: `del-${victim.ids.productId}`,
        reason: 'Removing this draft.',
        redirect: { mode: 'GONE' },
      },
      requestFor(rawToken),
    );

    await consoleDatabase.db.execute(
      sql`UPDATE "Product" SET "deletedAt" = now() - interval '31 days' WHERE "id" = ${victim.ids.productId}`,
    );

    const bin = await consoleDatabase.db.execute(sql`
      SELECT "id" FROM "Product"
      WHERE "deletedAt" IS NOT NULL AND "deletedAt" > now() - interval '30 days' AND "id" = ${victim.ids.productId}
    `);
    expect(bin.rows.length).toBe(0);

    const stillThere = await consoleDatabase.db.execute(
      sql`SELECT "deletedAt" FROM "Product" WHERE "id" = ${victim.ids.productId}`,
    );
    expect(stillThere.rows.length).toBe(1);
    expect((stillThere.rows[0] as { deletedAt: unknown }).deletedAt).not.toBeNull();
  });
});

describe('restore replays the RECORDED set, never a re-derivation (AC 5)', () => {
  it('given a Media row added and soft-deleted AFTER the delete, when the Product is restored, then only the RECORDED media comes back', async () => {
    const victim = await seedProduct('DRAFT');
    const recordedMedia = await insertProductMedia(victim.ids.productId); // in the delete's set
    const { rawToken } = await deletionSession();

    await softDeleteProduct(
      {
        productId: victim.ids.productId,
        expectedVersion: 1,
        idempotencyKey: `del-${victim.ids.productId}`,
        reason: 'Removing this draft.',
        redirect: { mode: 'GONE' },
      },
      requestFor(rawToken),
    );

    // A media row added to the (now deleted) Product AFTER the snapshot, soft-deleted separately.
    // Media is polymorphic with no live-Product trigger, so this is a clean, valid sibling.
    const laterMedia = await insertProductMedia(victim.ids.productId);
    await consoleDatabase.db.execute(
      sql`UPDATE "Media" SET "deletedAt" = now() WHERE "id" = ${laterMedia}`,
    );

    await restoreProduct(
      { productId: victim.ids.productId, expectedVersion: 2, idempotencyKey: `res-${victim.ids.productId}` },
      requestFor(rawToken),
    );

    // The recorded media came back; the later one — not in the ledger's set — stayed deleted.
    expect(await isDeleted('Media', recordedMedia)).toBe(false);
    expect(await isDeleted('Media', laterMedia)).toBe(true);
  });
});

describe('piece delete facts — the reads the refusals are decided on (§2.4)', () => {
  it('given a fresh, unsold, unreserved Piece, when its delete facts are read, then neither refusal fires, and the FR-STUDIO-051 copy is intact', async () => {
    const fixture = await seedProduct('DRAFT');
    const facts = await readPieceDeleteFacts(consoleDatabase.db, fixture.ids.pieceId);
    expect(facts).not.toBeNull();
    expect(facts?.hasSoldOrderLine).toBe(false);
    expect(facts?.hasActiveReservation).toBe(false);
    expect(PIECE_SOLD_NOT_DELETABLE_MESSAGE.startsWith('Sold pieces stay on the site.')).toBe(true);
  });
});
