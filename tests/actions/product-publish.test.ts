import { newId } from '@repo/core';
import { PgDialect } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  __setActionTransactionForTests,
  publishProduct,
  updateProduct,
} from '../../apps/console/src/actions/product';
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
} from '../console/helpers/admin-session-fixtures';

/**
 * Phase 35c §6 — `product.publish`, against a REAL Postgres, client stubbed hostile.
 *
 * SEED REALITY (35c brief): the retired toy seed products do NOT exist. Every toy and painting
 * fixture here is CONSTRUCTED by this file (a real committed graph, cleaned up by id) — nothing
 * SELECTs `tiny-rattle-bear` / `woolly-elephant-amigurumi`.
 */

const USER_AGENT = 'ProductPublishTest/1.0';
const FORTY_WORDS = Array.from({ length: 45 }, () => 'handmade').join(' ');
const dbu = consoleDatabase.dbUnpooled;
const dialect = new PgDialect();

let adminUserId: string;
let clientIp: string;
let cleanups: Array<() => Promise<void>>;

beforeEach(async () => {
  adminUserId = await insertAdminUser({ isActive: true });
  clientIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}-${adminUserId.slice(0, 8)}`;
  cleanups = [];
});

afterEach(async () => {
  __setActionTransactionForTests(null);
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

async function statusOf(productId: string): Promise<string> {
  const rows = await consoleDatabase.db.execute(
    sql`SELECT "status" FROM "Product" WHERE "id" = ${productId}`,
  );
  return (rows.rows[0] as { status: string }).status;
}

/* ---- fixture builders (committed; cleaned up by id) -------------------------------------------- */

async function addMedia(productId: string, role: string, altText: string, position: number): Promise<void> {
  const id = newId();
  await dbu.execute(sql`
    INSERT INTO "Media" ("id", "cloudinaryPublicId", "ownerType", "ownerId", "role", "altText",
      "width", "height", "position", "isVideo")
    VALUES (${id}, ${`bua/test/${id}`}, 'PRODUCT', ${productId}, CAST(${role} AS "media_role"),
      ${altText}, 1600, 2000, ${position}, false)
  `);
}

/** Create ONE typed Tag with a unique slug and link it; both the Tag and the link are cleaned up. */
async function addTag(productId: string, type: string, suffix: string): Promise<void> {
  const tagId = newId();
  const slug = `test-${type}-${suffix}`;
  await dbu.execute(sql`
    INSERT INTO "Tag" ("id", "type", "slug", "label", "isDerived")
    VALUES (${tagId}, CAST(${type} AS "tag_type"), ${slug}, ${`Test ${type}`}, false)
  `);
  await dbu.execute(sql`INSERT INTO "ProductTag" ("productId", "tagId") VALUES (${productId}, ${tagId})`);
  cleanups.push(async () => {
    await dbu.execute(sql`DELETE FROM "ProductTag" WHERE "tagId" = ${tagId}`);
    await dbu.execute(sql`DELETE FROM "Tag" WHERE "id" = ${tagId}`);
  });
}

/** The four required-type tags + the three baseline photographs + real description/story. */
async function addPublishableTrimmings(productId: string): Promise<void> {
  const suffix = productId.slice(0, 8);
  await addTag(productId, 'material', suffix);
  await addTag(productId, 'technique', suffix);
  await addTag(productId, 'colour-family', suffix);
  await addTag(productId, 'size-class', suffix);
  await addMedia(productId, 'HERO', 'A hand-dyed indigo field under a low winter sun over cotton', 1);
  await addMedia(productId, 'TEXTURE_MACRO', 'A close-up of the raised dye lines across the woven cloth', 2);
  await addMedia(productId, 'IN_ROOM_AT_SCALE', 'The framed piece hung above a low wooden bench in daylight', 3);
  await dbu.execute(sql`
    UPDATE "Product" SET "descriptionHtml" = ${`<p>${FORTY_WORDS}</p>`}, "storyHtml" = ${`<p>${FORTY_WORDS}</p>`}
    WHERE "id" = ${productId}
  `);
  cleanups.push(async () => {
    await dbu.execute(sql`DELETE FROM "Media" WHERE "ownerType" = 'PRODUCT' AND "ownerId" = ${productId}`);
  });
}

/** A complete, publishable NON-TOY painting (DRAFT). Returns its id and expected version (1). */
async function makeCompletePainting(): Promise<{ productId: string }> {
  const fixture = await makeProductFixture({ status: 'DRAFT', availabilityType: 'ONE_OF_A_KIND' });
  cleanups.push(() => fixture.cleanup());
  await addPublishableTrimmings(fixture.ids.productId);
  return { productId: fixture.ids.productId };
}

/** The shared, dormant `toys` L1 (slug must be exactly `toys` for the loader to detect it). */
async function ensureToysL1(): Promise<string> {
  await dbu.execute(sql`
    INSERT INTO "Category" ("id", "slug", "title", "parentId", "depth", "position")
    VALUES (${newId()}, 'toys', 'Toys', NULL, 1, 1) ON CONFLICT ("slug") DO NOTHING
  `);
  const rows = await dbu.execute(sql`SELECT "id" FROM "Category" WHERE "slug" = 'toys' AND "deletedAt" IS NULL`);
  return (rows.rows[0] as { id: string }).id;
}

/**
 * A toys-leaf ONE_OF_A_KIND product. `complete: false` mirrors the retired `tiny-rattle-bear` —
 * loose parts declared, no age / fill / eye / cert, zero media, no tags, no price. `complete: true`
 * is a self-consistent, publishable toy (suitable from 12 months; the under-3 warning declined with
 * a reason; embroidered eyes; wool fill; an OQ-15 decision).
 */
async function makeToy(complete: boolean): Promise<{ productId: string }> {
  const l1Id = await ensureToysL1();
  const suffix = newId().slice(0, 10);
  const leafId = newId();
  const productId = newId();
  const variantId = newId();
  const inventoryId = newId();
  const pieceId = newId();

  await dbu.transaction(async (tx) => {
    await tx.execute(sql`
      INSERT INTO "Category" ("id", "slug", "title", "parentId", "depth", "position")
      VALUES (${leafId}, ${`crochet-toys-${suffix}`}, 'Crochet Toys', ${l1Id}, 2, 1)
    `);
    await tx.execute(sql`
      INSERT INTO "Product" ("id", "slug", "title", "availabilityType", "categoryId", "leadTimeDays", "status",
        "descriptionHtml", "storyHtml", "hsCode", "countryOfOrigin", "materialsDeclaration",
        "isHandmadeDeclaration", "netWeightGrams", "customsValueUsdMinor")
      VALUES (${productId}, ${`rattle-bear-${suffix}`}, 'Rattle Bear', 'ONE_OF_A_KIND', ${leafId}, 2, 'DRAFT',
        ${complete ? `<p>${FORTY_WORDS}</p>` : null},
        ${complete ? `<p>${FORTY_WORDS}</p>` : null},
        ${complete ? '9503' : null},
        ${complete ? 'IN' : null},
        ${complete ? 'Hand-crocheted merino wool, wool stuffing' : null},
        ${complete ? true : null},
        ${complete ? 250 : null},
        ${complete ? 4500 : null})
    `);
    await tx.execute(sql`
      INSERT INTO "ProductVariant" ("id", "productId", "sku", "variantSlug", "title", "weightGrams",
        "dimensionsMmJson", "position", "isDefault")
      VALUES (${variantId}, ${productId}, ${`SKU-${suffix}`}, 'default', 'Default',
        ${complete ? 250 : 0},
        ${complete ? JSON.stringify({ w: 120, h: 150, d: 90 }) : JSON.stringify({ w: 0, h: 0, d: 0 })}::jsonb,
        1, true)
    `);
    if (complete) {
      await tx.execute(sql`
        INSERT INTO "VariantPrice" ("id", "variantId", "currency", "priceMinor")
        VALUES (${newId()}, ${variantId}, 'INR', 250000)
      `);
    }
    await tx.execute(sql`
      INSERT INTO "InventoryItem" ("id", "variantId", "quantity", "reservedQuantity")
      VALUES (${inventoryId}, ${variantId}, 1, 0)
    `);
    await tx.execute(sql`
      INSERT INTO "Piece" ("id", "variantId", "pieceCode", "uniqueDimensionsMmJson")
      VALUES (${pieceId}, ${variantId}, ${`TOY-P-${suffix}`}, ${JSON.stringify({ w: 120, h: 150, d: 90 })}::jsonb)
    `);
    // The toy-safety row. Broken: loose parts declared, everything else unrecorded (tiny-rattle-bear).
    // Complete: suitable from 12 months, no loose parts, embroidered eyes, wool fill, decision recorded.
    if (complete) {
      await tx.execute(sql`
        INSERT INTO "ProductToySafety" ("productId", "ageSuitabilityMonths", "hasLoosePartsDeclaration",
          "fillMaterial", "eyeType", "notUnder3DeclinedReason", "certificationDecision", "decisionReason")
        VALUES (${productId}, 12, false, 'WOOL_FILL', 'EMBROIDERED',
          'Suitable from 12 months: no small or loose parts, and the eyes are embroidered.',
          'NOT_CERTIFIED_INDIA_ONLY', 'Sold within India only; not independently safety-certified.')
      `);
    } else {
      await tx.execute(sql`
        INSERT INTO "ProductToySafety" ("productId", "hasLoosePartsDeclaration")
        VALUES (${productId}, true)
      `);
    }
  });

  if (complete) {
    const s = productId.slice(0, 8);
    await addTag(productId, 'material', s);
    await addTag(productId, 'technique', s);
    await addTag(productId, 'colour-family', s);
    await addTag(productId, 'size-class', s);
    await addMedia(productId, 'HERO', 'A small crocheted bear sitting upright against a plain backdrop', 1);
    await addMedia(productId, 'TEXTURE_MACRO', 'A close-up of the tight wool crochet stitches on the bear', 2);
    await addMedia(productId, 'IN_HAND_ON_BODY', 'The small bear held in one open adult hand for scale', 3);
    cleanups.push(async () => {
      await dbu.execute(sql`DELETE FROM "Media" WHERE "ownerType" = 'PRODUCT' AND "ownerId" = ${productId}`);
    });
  }

  cleanups.push(async () => {
    await dbu.transaction(async (tx) => {
      // Cleanups run in REVERSE order, so this one runs BEFORE the per-tag / media cleanups that a
      // complete toy registered — their rows still point at the Product. Remove them first, or the
      // Product DELETE fails (silently, in the best-effort loop) and a PUBLISHED toy leaks into
      // every later spec ("no toys L1 exists", the seed idempotency report, the ALL-scope walk).
      await tx.execute(sql`DELETE FROM "ProductTag" WHERE "productId" = ${productId}`);
      await tx.execute(sql`DELETE FROM "Media" WHERE "ownerType" = 'PRODUCT' AND "ownerId" = ${productId}`);
      await tx.execute(sql`DELETE FROM "ProductToySafety" WHERE "productId" = ${productId}`);
      await tx.execute(sql`DELETE FROM "Piece" WHERE "id" = ${pieceId}`);
      await tx.execute(sql`DELETE FROM "InventoryItem" WHERE "id" = ${inventoryId}`);
      await tx.execute(sql`DELETE FROM "VariantPrice" WHERE "variantId" = ${variantId}`);
      await tx.execute(sql`DELETE FROM "ProductVariant" WHERE "id" = ${variantId}`);
      await tx.execute(sql`DELETE FROM "Product" WHERE "id" = ${productId}`);
      await tx.execute(sql`DELETE FROM "Category" WHERE "id" = ${leafId}`);
      // Remove the shared toys L1 ONLY when no leaves remain under it (parallel-/rerun-safe).
      await tx.execute(sql`
        DELETE FROM "Category" WHERE "slug" = 'toys'
          AND NOT EXISTS (SELECT 1 FROM "Category" c WHERE c."parentId" = "Category"."id")
      `);
    });
  });

  return { productId };
}

/* ---- tests ------------------------------------------------------------------------------------ */

describe('product.publish — the gate refuses a broken toy, and the Product does not move (criterion 1)', () => {
  it('a constructed broken toys-leaf Product stays DRAFT with the full code set (ADM-003, assert on the SET)', async () => {
    const { productId } = await makeToy(false);
    const rawToken = await session();

    const result = await publishProduct(
      { productId, expectedVersion: 1, idempotencyKey: `pub-${productId}` },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('PUBLISH_GATE_FAILED');
    if (result.code !== 'PUBLISH_GATE_FAILED') return;

    const codes = new Set(result.failures.map((f) => f.code));
    for (const code of [
      'MISSING_HERO_IMAGE',
      'MISSING_TEXTURE_MACRO',
      'MISSING_MATERIAL_TAG',
      'MISSING_INR_PRICE',
      'MISSING_VARIANT_WEIGHT',
      'DESCRIPTION_TOO_SHORT',
      'TOY_UNDER_3_DECISION_MISSING', // 9
      'TOY_FILL_MATERIAL_MISSING', // 13
      'TOY_LOOSE_PARTS_NEEDS_AGE', // 14 (loose parts declared, no age)
      'TOY_CERTIFICATION_DECISION_MISSING', // 15
    ]) {
      expect(codes).toContain(code);
    }
    // Every per-photograph failure carries a mediaId (none here — no media — so none present); every
    // failure carries a fieldPath.
    expect(result.failures.every((f) => f.fieldPath.length > 0)).toBe(true);

    // SELECT status → still DRAFT. The Product did not move.
    expect(await statusOf(productId)).toBe('DRAFT');
  });
});

describe('product.publish — a complete Product publishes, audited in the same transaction', () => {
  it('a constructed complete painting publishes and writes exactly one product.publish AuditLog row', async () => {
    const { productId } = await makeCompletePainting();
    const rawToken = await session();

    const result = await publishProduct(
      { productId, expectedVersion: 1, idempotencyKey: `pub-${productId}` },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(true);
    expect(await statusOf(productId)).toBe('PUBLISHED');

    const auditRows = await consoleDatabase.db.execute(
      sql`SELECT "action", "entityId" FROM "AuditLog" WHERE "actorId" = ${adminUserId} AND "action" = 'product.publish'`,
    );
    expect(auditRows.rows).toHaveLength(1);
    expect((auditRows.rows[0] as { entityId: string }).entityId).toBe(productId);
  });

  it('a constructed complete TOY publishes (the woolly-elephant analogue still passes the gate)', async () => {
    const { productId } = await makeToy(true);
    const rawToken = await session();

    const result = await publishProduct(
      { productId, expectedVersion: 1, idempotencyKey: `pub-${productId}` },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(true);
    expect(await statusOf(productId)).toBe('PUBLISHED');
  });
});

describe('product.publish — a forced audit failure rolls the publish back (canon §6 rule 8, DM-05)', () => {
  it('when the AuditLog INSERT throws, the status UPDATE rolls back and the Product stays DRAFT', async () => {
    const { productId } = await makeCompletePainting();
    const rawToken = await session();

    // Inject a transaction whose tx.execute rejects the AuditLog INSERT (only): the status UPDATE
    // has already run inside the transaction, so proving it is gone proves same-transaction atomicity.
    __setActionTransactionForTests((run) =>
      dbu.transaction((tx) => {
        const proxy = new Proxy(tx, {
          get(target, prop, receiver) {
            if (prop === 'execute') {
              return (query: unknown) => {
                let compiled = '';
                try {
                  compiled = dialect.sqlToQuery(query as Parameters<typeof dialect.sqlToQuery>[0]).sql;
                } catch {
                  compiled = '';
                }
                if (compiled.includes('INSERT INTO "AuditLog"')) {
                  return Promise.reject(new Error('forced audit failure'));
                }
                return (target as { execute: (q: unknown) => Promise<unknown> }).execute(query);
              };
            }
            return Reflect.get(target, prop, receiver) as unknown;
          },
        });
        return run(proxy);
      }),
    );

    await expect(
      publishProduct({ productId, expectedVersion: 1, idempotencyKey: `pub-${productId}` }, requestFor(rawToken)),
    ).rejects.toThrow();

    expect(await statusOf(productId)).toBe('DRAFT');
  });
});

describe('product.publish / product.update — authorisation holds with the client hostile (criterion 5)', () => {
  it('an unauthenticated caller is denied and the Product stays DRAFT', async () => {
    const { productId } = await makeCompletePainting();
    const result = await publishProduct(
      { productId, expectedVersion: 1, idempotencyKey: `pub-${productId}` },
      requestFor(newId()),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_PERMITTED');
    expect(await statusOf(productId)).toBe('DRAFT');
  });

  it('a GOOGLE-only (no passkey) session is denied server-side and a denial AuditLog row is written', async () => {
    const { productId } = await makeCompletePainting();
    const { rawToken } = await insertAdminSession({
      adminUserId,
      factorsJson: { google: true, passkey: false, stepUpAt: {} },
      ip: clientIp,
      userAgent: USER_AGENT,
    });

    const result = await publishProduct(
      { productId, expectedVersion: 1, idempotencyKey: `pub-${productId}` },
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_PERMITTED');
    expect(await statusOf(productId)).toBe('DRAFT');

    // The authenticated-but-unauthorised denial is HISTORY: a row for this actor exists.
    const rows = await consoleDatabase.db.execute(
      sql`SELECT count(*)::int AS n FROM "AuditLog" WHERE "actorId" = ${adminUserId}`,
    );
    expect(Number((rows.rows[0] as { n: number }).n)).toBeGreaterThan(0);
  });

  it('a forged status:"PUBLISHED" in a product.update payload is rejected by the strict schema; the status is unchanged', async () => {
    const { productId } = await makeCompletePainting();
    const rawToken = await session();

    const result = await updateProduct(
      {
        productId,
        expectedVersion: 1,
        idempotencyKey: `upd-${productId}`,
        title: 'A new title',
        status: 'PUBLISHED',
      },
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('INVALID_INPUT');
    expect(await statusOf(productId)).toBe('DRAFT');
  });

  it('a forged gatePassed:true on product.publish is rejected by the strict schema; the Product stays DRAFT', async () => {
    const { productId } = await makeCompletePainting();
    const rawToken = await session();

    const result = await publishProduct(
      { productId, expectedVersion: 1, idempotencyKey: `pub-${productId}`, gatePassed: true },
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('INVALID_INPUT');
    expect(await statusOf(productId)).toBe('DRAFT');
  });
});

describe('product.update — a stale expectedVersion returns STALE_VERSION with both values (criterion 10)', () => {
  it('when the row moved under her, product.update refuses with STALE_VERSION and both versions', async () => {
    const { productId } = await makeCompletePainting();
    const rawToken = await session();

    // A concurrent writer bumps the version.
    await dbu.execute(sql`UPDATE "Product" SET "version" = "version" + 1 WHERE "id" = ${productId}`);

    const result = await updateProduct(
      { productId, expectedVersion: 1, idempotencyKey: `upd-${productId}`, title: 'Mine' },
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok && result.code === 'STALE_VERSION') {
      expect(result.current.version).toBe(2);
      expect(result.submitted).toBeDefined();
    } else {
      throw new Error(`expected STALE_VERSION, got ${result.ok ? 'ok' : result.code}`);
    }
  });
});
