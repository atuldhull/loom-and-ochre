import { newId } from '@repo/core';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createProduct } from '../../apps/console/src/actions/product';
import { env } from '../../apps/console/src/env';
import { consoleDatabase } from '../../apps/console/src/server/database';
import {
  closeConsolePools,
  cookieHeader,
  deleteAdminFixtures,
  insertAdminCredentials,
  insertAdminSession,
  insertAdminUser,
} from '../console/helpers/admin-session-fixtures';

/**
 * Phase 35c §6 — `product.create`, against a REAL Postgres, client stubbed hostile (criterion 4 /
 * ADM-004). The ONE_OF_A_KIND three-question start commits a Product (DRAFT) + one Variant + one
 * InventoryItem (quantity = 1) + one Piece with a system-issued pieceCode — and NO VariantPrice row
 * (35a's DRAFT trigger exemption is what lets it commit without one).
 *
 * SEED REALITY (phase 35c brief): the retired toy seed products (`tiny-rattle-bear` /
 * `woolly-elephant-amigurumi`) DO NOT EXIST. This test CONSTRUCTS its own category + product via
 * the real action; it never SELECTs a seeded toy.
 */

const USER_AGENT = 'ProductCreateTest/1.0';
let adminUserId: string;
let clientIp: string;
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
      // best-effort
    }
  }
  await deleteAdminFixtures(adminUserId);
});

afterAll(async () => {
  await closeConsolePools();
});

/** A fully-authenticated OWNER_CONSOLE session (catalogue.write is unguarded — no step-up needed). */
async function session(): Promise<string> {
  await insertAdminCredentials(adminUserId, 2);
  await consoleDatabase.db.execute(
    sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
  );
  const { rawToken } = await insertAdminSession({
    adminUserId,
    factorsJson: { google: true, passkey: true, stepUpAt: {} },
    ip: clientIp,
    userAgent: USER_AGENT,
  });
  return rawToken;
}

function requestFor(rawToken: string) {
  return { origin: env.ADMIN_ORIGIN, cookieHeader: cookieHeader(rawToken), ip: clientIp, userAgent: USER_AGENT };
}

/** A fresh leaf Category (depth-2 under an L1) to file the new Product under; cleaned up by id. */
async function makeLeafCategory(): Promise<string> {
  const l1 = newId();
  const leaf = newId();
  const suffix = newId().slice(0, 8);
  await consoleDatabase.dbUnpooled.execute(sql`
    INSERT INTO "Category" ("id", "slug", "title", "parentId", "depth", "position")
    VALUES (${l1}, ${`paintings-${suffix}`}, 'Paintings', NULL, 1, 1)
  `);
  await consoleDatabase.dbUnpooled.execute(sql`
    INSERT INTO "Category" ("id", "slug", "title", "parentId", "depth", "position")
    VALUES (${leaf}, ${`canvas-${suffix}`}, 'Canvas', ${l1}, 2, 1)
  `);
  cleanups.push(async () => {
    await consoleDatabase.dbUnpooled.execute(sql`DELETE FROM "Category" WHERE "id" IN (${leaf}, ${l1})`);
  });
  return leaf;
}

/** Tear down a created Product graph (children first). AuditLog is append-only and stays. */
function registerProductCleanup(productId: string): void {
  cleanups.push(async () => {
    await consoleDatabase.dbUnpooled.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM "Piece" WHERE "variantId" IN (SELECT "id" FROM "ProductVariant" WHERE "productId" = ${productId})`);
      await tx.execute(sql`DELETE FROM "InventoryItem" WHERE "variantId" IN (SELECT "id" FROM "ProductVariant" WHERE "productId" = ${productId})`);
      await tx.execute(sql`DELETE FROM "VariantPrice" WHERE "variantId" IN (SELECT "id" FROM "ProductVariant" WHERE "productId" = ${productId})`);
      await tx.execute(sql`DELETE FROM "ProductVariant" WHERE "productId" = ${productId}`);
      await tx.execute(sql`DELETE FROM "Product" WHERE "id" = ${productId}`);
    });
  });
}

describe('product.create — the ONE_OF_A_KIND three-question start (ADM-004)', () => {
  it('commits Product(DRAFT) + Variant + InventoryItem(quantity=1) + Piece(pieceCode), and NO VariantPrice', async () => {
    const categoryId = await makeLeafCategory();
    const rawToken = await session();

    const result = await createProduct(
      {
        title: 'Indigo Fields No. 9',
        availabilityType: 'ONE_OF_A_KIND',
        categoryId,
        idempotencyKey: `create-${newId()}`,
      },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    registerProductCleanup(result.entity.id);

    // The Product is DRAFT.
    const productRows = await consoleDatabase.db.execute(
      sql`SELECT "status" FROM "Product" WHERE "id" = ${result.entity.id}`,
    );
    expect((productRows.rows[0] as { status: string }).status).toBe('DRAFT');

    // Exactly one Variant (the hidden Default).
    const variantRows = await consoleDatabase.db.execute(
      sql`SELECT "id", "isDefault" FROM "ProductVariant" WHERE "productId" = ${result.entity.id}`,
    );
    expect(variantRows.rows).toHaveLength(1);
    const variantId = (variantRows.rows[0] as { id: string }).id;
    expect((variantRows.rows[0] as { isDefault: boolean }).isDefault).toBe(true);

    // Exactly one InventoryItem, quantity = 1 (DM-08).
    const invRows = await consoleDatabase.db.execute(
      sql`SELECT "quantity" FROM "InventoryItem" WHERE "variantId" = ${variantId}`,
    );
    expect(invRows.rows).toHaveLength(1);
    expect(Number((invRows.rows[0] as { quantity: number | string }).quantity)).toBe(1);

    // Exactly one Piece with a non-empty, system-issued pieceCode.
    const pieceRows = await consoleDatabase.db.execute(
      sql`SELECT "pieceCode" FROM "Piece" WHERE "variantId" = ${variantId}`,
    );
    expect(pieceRows.rows).toHaveLength(1);
    const pieceCode = (pieceRows.rows[0] as { pieceCode: string }).pieceCode;
    expect(pieceCode.length).toBeGreaterThan(0);
    expect(result.entity.pieceCode).toBe(pieceCode);

    // And NO VariantPrice row at all — the price path is phase 33's, not create's.
    const priceRows = await consoleDatabase.db.execute(
      sql`SELECT count(*)::int AS n FROM "VariantPrice" WHERE "variantId" = ${variantId}`,
    );
    expect(Number((priceRows.rows[0] as { n: number }).n)).toBe(0);

    // Exactly one AuditLog row for the create, on the Product.
    const auditRows = await consoleDatabase.db.execute(
      sql`SELECT "action", "entityType", "entityId" FROM "AuditLog" WHERE "actorId" = ${adminUserId} AND "action" = 'product.create'`,
    );
    expect(auditRows.rows).toHaveLength(1);
    expect((auditRows.rows[0] as { entityId: string }).entityId).toBe(result.entity.id);
  });

  it('refuses MADE_TO_ORDER from the three-question start (AVAILABILITY_NOT_YET_CREATABLE), nothing written', async () => {
    const categoryId = await makeLeafCategory();
    const rawToken = await session();

    const result = await createProduct(
      {
        title: 'A Commission Slot',
        availabilityType: 'MADE_TO_ORDER',
        categoryId,
        idempotencyKey: `create-${newId()}`,
      },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('AVAILABILITY_NOT_YET_CREATABLE');
    const productRows = await consoleDatabase.db.execute(
      sql`SELECT count(*)::int AS n FROM "Product" WHERE "categoryId" = ${categoryId}`,
    );
    expect(Number((productRows.rows[0] as { n: number }).n)).toBe(0);
  });

  it('an unauthenticated caller is denied and writes nothing', async () => {
    const categoryId = await makeLeafCategory();
    const result = await createProduct(
      { title: 'Nope', availabilityType: 'ONE_OF_A_KIND', categoryId, idempotencyKey: `create-${newId()}` },
      requestFor(newId()),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_PERMITTED');
    const productRows = await consoleDatabase.db.execute(
      sql`SELECT count(*)::int AS n FROM "Product" WHERE "categoryId" = ${categoryId}`,
    );
    expect(Number((productRows.rows[0] as { n: number }).n)).toBe(0);
  });
});
