import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { updateProduct } from '../../apps/console/src/actions/product';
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
 * Phase 35g.1 §A/§B — `product.update` now assigns closed-vocabulary TAGS and the default variant's
 * SHIPPING weight/dimensions, against a REAL Postgres with the client stubbed hostile. The tag write
 * path is `db/repositories/product-tags.ts` (the ONE tag writer); the variant write path is
 * `db/repositories/product-variant.ts`. Both run in the SAME transaction as the text write, through
 * the EXISTING action — no new registered action.
 *
 * The seed's closed Tag vocabulary (62 rows) is present (the db is seeded), so these use REAL keys
 * (`material:silk`, …). Fixtures are CONSTRUCTED and cleaned up in FK order.
 */

const USER_AGENT = 'ProductUpdateTagsTest/1.0';
const VALID_TAGS = ['material:silk', 'technique:hand-painted', 'colour-family:indigo', 'size-class:medium'];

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

async function seedFixture() {
  const fixture = await makeProductFixture({ status: 'DRAFT', availabilityType: 'ONE_OF_A_KIND' });
  cleanups.push(() => fixture.cleanup());
  return fixture;
}

/** Non-derived tag keys assigned to a Product, as `type:slug`, sorted. */
async function assignedTagKeys(productId: string): Promise<string[]> {
  const result = await consoleDatabase.db.execute(sql`
    SELECT t."type" AS "type", t."slug" AS "slug"
    FROM "ProductTag" pt JOIN "Tag" t ON t."id" = pt."tagId"
    WHERE pt."productId" = ${productId} AND t."isDerived" = false AND t."deletedAt" IS NULL
    ORDER BY t."type", t."slug"
  `);
  return (result.rows as unknown as readonly { type: string; slug: string }[])
    .map((r) => `${r.type}:${r.slug}`)
    .sort();
}

async function variantShipping(variantId: string): Promise<{ weightGrams: number; dims: { w: number; h: number; d: number } }> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT "weightGrams", "dimensionsMmJson" FROM "ProductVariant" WHERE "id" = ${variantId}`,
  );
  const row = (result.rows as unknown as readonly { weightGrams: number | string; dimensionsMmJson: { w: number; h: number; d: number } }[])[0]!;
  return {
    weightGrams: typeof row.weightGrams === 'string' ? Number.parseInt(row.weightGrams, 10) : row.weightGrams,
    dims: row.dimensionsMmJson,
  };
}

async function versionOf(productId: string): Promise<number> {
  const result = await consoleDatabase.db.execute(sql`SELECT "version" FROM "Product" WHERE "id" = ${productId}`);
  const v = (result.rows as unknown as readonly { version: number | string }[])[0]!.version;
  return typeof v === 'string' ? Number.parseInt(v, 10) : v;
}

describe('product.update — closed-vocabulary tag assignment (§A)', () => {
  it('assigns a valid subset, syncing the ProductTag join table', async () => {
    const fixture = await seedFixture();
    const rawToken = await session();

    const result = await updateProduct(
      { productId: fixture.ids.productId, expectedVersion: 1, idempotencyKey: `t-${fixture.ids.productId}`, tags: VALID_TAGS },
      requestFor(rawToken),
    );
    expect(result.ok).toBe(true);
    expect(await assignedTagKeys(fixture.ids.productId)).toEqual([...VALID_TAGS].sort());
  });

  it('re-assigning REMOVES the absent and ADDS the new (a true sync, not an append)', async () => {
    const fixture = await seedFixture();
    const rawToken = await session();

    await updateProduct(
      { productId: fixture.ids.productId, expectedVersion: 1, idempotencyKey: `t1-${fixture.ids.productId}`, tags: VALID_TAGS },
      requestFor(rawToken),
    );

    const next = ['material:canvas', 'technique:hand-painted', 'colour-family:ochre', 'size-class:large'];
    const result = await updateProduct(
      {
        productId: fixture.ids.productId,
        expectedVersion: await versionOf(fixture.ids.productId),
        idempotencyKey: `t2-${fixture.ids.productId}`,
        tags: next,
      },
      requestFor(rawToken),
    );
    expect(result.ok).toBe(true);
    // silk, indigo, medium removed; canvas, ochre, large added; hand-painted kept.
    expect(await assignedTagKeys(fixture.ids.productId)).toEqual([...next].sort());
  });

  it('rejects an unknown tag key (UNKNOWN_TAG) and writes nothing', async () => {
    const fixture = await seedFixture();
    const rawToken = await session();

    const result = await updateProduct(
      {
        productId: fixture.ids.productId,
        expectedVersion: 1,
        idempotencyKey: `bad-${fixture.ids.productId}`,
        tags: ['material:silk', 'material:not-a-real-material'],
      },
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('UNKNOWN_TAG');
    // The whole edit rolled back — no half-tagged Product.
    expect(await assignedTagKeys(fixture.ids.productId)).toEqual([]);
  });

  it('rejects a DERIVED-type key (price-band is never hand-set)', async () => {
    const fixture = await seedFixture();
    const rawToken = await session();

    const result = await updateProduct(
      {
        productId: fixture.ids.productId,
        expectedVersion: 1,
        idempotencyKey: `d-${fixture.ids.productId}`,
        tags: ['price-band:under-3000'],
      },
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('UNKNOWN_TAG');
    expect(await assignedTagKeys(fixture.ids.productId)).toEqual([]);
  });
});

describe('product.update — the default variant’s shipping fields (§B)', () => {
  it('sets weightGrams and dimensionsMm on the hidden default variant', async () => {
    const fixture = await seedFixture();
    const rawToken = await session();

    const result = await updateProduct(
      {
        productId: fixture.ids.productId,
        expectedVersion: 1,
        idempotencyKey: `v-${fixture.ids.productId}`,
        weightGrams: 1500,
        dimensionsMm: { w: 700, h: 1000, d: 50 },
      },
      requestFor(rawToken),
    );
    expect(result.ok).toBe(true);
    const shipping = await variantShipping(fixture.ids.variantId);
    expect(shipping.weightGrams).toBe(1500);
    expect(shipping.dims).toEqual({ w: 700, h: 1000, d: 50 });
  });

  it('rejects a non-positive weight at the strict schema (INVALID_INPUT), variant unchanged', async () => {
    const fixture = await seedFixture();
    const rawToken = await session();

    const result = await updateProduct(
      { productId: fixture.ids.productId, expectedVersion: 1, idempotencyKey: `vz-${fixture.ids.productId}`, weightGrams: 0 },
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('INVALID_INPUT');
    // The fixture's seeded weight (1200) is untouched.
    expect((await variantShipping(fixture.ids.variantId)).weightGrams).toBe(1200);
  });
});

describe('product.update — a forged unknown field is still rejected (.strict stays)', () => {
  it('rejects an unknown top-level key with INVALID_INPUT', async () => {
    const fixture = await seedFixture();
    const rawToken = await session();
    const result = await updateProduct(
      { productId: fixture.ids.productId, expectedVersion: 1, idempotencyKey: `s-${fixture.ids.productId}`, quantity: 5 },
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('INVALID_INPUT');
  });
});
