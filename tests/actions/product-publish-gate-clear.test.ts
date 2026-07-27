import { createIntentTokenService, type IntentBindings, type NoncePort } from '@repo/core/authz';
import { evaluatePublishGate, newId } from '@repo/core';
import { loadPublishGateInput } from '@repo/db/repositories/publish-gate';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createProduct, updateProduct } from '../../apps/console/src/actions/product';
import {
  updatePrice,
  __setIntentTokenServiceForTests,
  FIRST_PRICE_TOKEN_OLD_MINOR,
} from '../../apps/console/src/actions/price';
import { generateNonce, signIntent, timingSafeEqualHex } from '../../apps/console/src/server/crypto';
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
 * Phase 35g.1 — THE END-TO-END PROOF. A brand-new ONE_OF_A_KIND painting DRAFT is created (via
 * `product.create`, so it has weight 0, dimensions 0, no price, no tags — the real starting state),
 * and the publish gate lists its tag / price / customs / weight / dimension failures. The three new
 * write paths — tag assignment + variant shipping through `product.update`, and the first INR price
 * through `product.updatePrice` — then satisfy exactly those conditions, and `evaluatePublishGate`
 * no longer lists them: only the MEDIA failures remain (photos are 35h). This proves the writers
 * actually move the gate, not just that they write rows.
 */

const USER_AGENT = 'GateClearTest/1.0';
const FORTY_WORDS = Array.from({ length: 45 }, () => 'handmade').join(' ');
const VALID_TAGS = ['material:silk', 'technique:hand-painted', 'colour-family:indigo', 'size-class:medium'];
const dbu = consoleDatabase.dbUnpooled;

const CLEARED_BY_THE_THREE_WRITE_PATHS = [
  'MISSING_MATERIAL_TAG',
  'MISSING_TECHNIQUE_TAG',
  'COLOUR_FAMILY_TAG_COUNT',
  'SIZE_CLASS_TAG_COUNT',
  'MISSING_INR_PRICE',
  'MISSING_HS_CODE',
  'MISSING_COUNTRY_OF_ORIGIN',
  'MISSING_MATERIALS_DECLARATION',
  'MISSING_HANDMADE_DECLARATION',
  'MISSING_NET_WEIGHT',
  'MISSING_CUSTOMS_VALUE',
  'MISSING_VARIANT_WEIGHT',
  'MISSING_VARIANT_DIMENSIONS',
];
const REMAINING_MEDIA_ONLY = new Set([
  'MISSING_HERO_IMAGE',
  'MISSING_TEXTURE_MACRO',
  'MISSING_SCALE_OR_BODY_SHOT',
]);

let adminUserId: string;
let clientIp: string;
let burned: Set<string>;
let cleanups: Array<() => Promise<void>>;

function inMemoryPort(): NoncePort {
  return {
    burn(nonce) {
      if (burned.has(nonce)) return Promise.resolve('ALREADY_USED');
      burned.add(nonce);
      return Promise.resolve('BURNED');
    },
  };
}

beforeEach(async () => {
  adminUserId = await insertAdminUser({ isActive: true });
  clientIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}-${adminUserId.slice(0, 8)}`;
  burned = new Set();
  cleanups = [];
  __setIntentTokenServiceForTests(
    createIntentTokenService({ sign: signIntent, timingSafeEqual: timingSafeEqualHex, noncePort: inMemoryPort() }),
  );
});

afterEach(async () => {
  __setIntentTokenServiceForTests(null);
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

async function session(stepUpAt: Date | null): Promise<string> {
  await insertAdminCredentials(adminUserId, 2);
  await consoleDatabase.db.execute(
    sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
  );
  const { rawToken } = await insertAdminSession({
    adminUserId,
    factorsJson: {
      google: true,
      passkey: true,
      stepUpAt: stepUpAt === null ? {} : { PRICE: stepUpAt.toISOString() },
    },
    ip: clientIp,
    userAgent: USER_AGENT,
  });
  return rawToken;
}

function requestFor(rawToken: string) {
  return { origin: env.ADMIN_ORIGIN, cookieHeader: cookieHeader(rawToken), ip: clientIp, userAgent: USER_AGENT };
}

function mint(bindings: IntentBindings): string {
  const service = createIntentTokenService({
    sign: signIntent,
    timingSafeEqual: timingSafeEqualHex,
    noncePort: inMemoryPort(),
  });
  return service.mint(bindings, generateNonce(), new Date(Date.now() - 60_000));
}

/** A leaf (depth-2) painting Category, non-toys, cleaned up. */
async function makeLeafCategory(): Promise<string> {
  const suffix = newId().slice(0, 10);
  const l1Id = newId();
  const leafId = newId();
  await dbu.transaction(async (tx) => {
    await tx.execute(sql`
      INSERT INTO "Category" ("id", "slug", "title", "parentId", "depth", "position")
      VALUES (${l1Id}, ${`paintings-${suffix}`}, 'Paintings', NULL, 1, 1)
    `);
    await tx.execute(sql`
      INSERT INTO "Category" ("id", "slug", "title", "parentId", "depth", "position")
      VALUES (${leafId}, ${`canvas-${suffix}`}, 'Canvas', ${l1Id}, 2, 1)
    `);
  });
  cleanups.push(async () => {
    await dbu.execute(sql`DELETE FROM "Category" WHERE "id" = ${leafId}`);
    await dbu.execute(sql`DELETE FROM "Category" WHERE "id" = ${l1Id}`);
  });
  return leafId;
}

async function gateCodes(productId: string): Promise<Set<string>> {
  const facts = await loadPublishGateInput(consoleDatabase.db, productId);
  if (facts === null) throw new Error('gate facts vanished');
  return new Set(evaluatePublishGate(facts.gateInput).map((f) => f.code));
}

describe('the three write paths clear their gate failures on a fresh ONE_OF_A_KIND DRAFT', () => {
  it('creates a bare draft, applies tags + customs + variant shipping + first INR price, and only MEDIA failures remain', async () => {
    const categoryId = await makeLeafCategory();
    const rawToken = await session(null);

    // 1) A brand-new ONE_OF_A_KIND DRAFT (weight 0, dims 0, no price, no tags — the real start state).
    const created = await createProduct(
      { title: 'Indigo Fields (gate-clear)', availabilityType: 'ONE_OF_A_KIND', categoryId, idempotencyKey: `c-${categoryId}` },
      requestFor(rawToken),
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const productId = created.entity.id;
    const variantId = created.entity.variantId;
    cleanups.push(async () => {
      await dbu.transaction(async (tx) => {
        await tx.execute(sql`DELETE FROM "ProductTag" WHERE "productId" = ${productId}`);
        await tx.execute(sql`DELETE FROM "Piece" WHERE "variantId" = ${variantId}`);
        await tx.execute(sql`DELETE FROM "VariantPrice" WHERE "variantId" = ${variantId}`);
        await tx.execute(sql`DELETE FROM "InventoryItem" WHERE "variantId" = ${variantId}`);
        await tx.execute(sql`DELETE FROM "ProductVariant" WHERE "id" = ${variantId}`);
        await tx.execute(sql`DELETE FROM "Product" WHERE "id" = ${productId}`);
      });
    });

    // The bare draft fails on all thirteen tag/price/customs/weight/dimension conditions.
    const before = await gateCodes(productId);
    for (const code of CLEARED_BY_THE_THREE_WRITE_PATHS) expect(before).toContain(code);

    // 2) ONE product.update: text (copy ≥ 40 words), the six customs, the four tags, the variant
    // weight + dimensions — every field but the price and the photos.
    const updated = await updateProduct(
      {
        productId,
        expectedVersion: 1,
        idempotencyKey: `u-${productId}`,
        descriptionHtml: `<p>${FORTY_WORDS}</p>`,
        storyHtml: `<p>${FORTY_WORDS}</p>`,
        materialsDeclaration: 'Natural pigment on handmade cotton paper',
        hsCode: '9701',
        countryOfOrigin: 'IN',
        isHandmadeDeclaration: true,
        netWeightGrams: 900,
        customsValueUsdMinor: '18000',
        tags: VALID_TAGS,
        weightGrams: 1500,
        dimensionsMm: { w: 700, h: 1000, d: 50 },
      },
      requestFor(rawToken),
    );
    expect(updated.ok).toBe(true);

    // 3) The FIRST INR price, through the guarded flow (fresh PRICE step-up + reason + token).
    const priceToken = mint({
      actorId: adminUserId,
      variantId,
      currency: 'INR',
      oldPriceMinor: FIRST_PRICE_TOKEN_OLD_MINOR,
      newPriceMinor: '4200000',
    });
    const priced = await updatePrice(
      {
        variantId,
        currency: 'INR' as const,
        newPriceMinor: '4200000',
        retypedPriceMinor: '4200000',
        reason: 'Setting the first rupee price for a new piece.',
        intentToken: priceToken,
        expectedVersion: 1,
        idempotencyKey: `p-${variantId}`,
      },
      requestFor(await session(new Date())),
    );
    expect(priced.ok).toBe(true);

    // 4) The gate no longer lists ANY of the thirteen — only the three MEDIA failures remain.
    const after = await gateCodes(productId);
    for (const code of CLEARED_BY_THE_THREE_WRITE_PATHS) expect(after).not.toContain(code);
    expect(after).toEqual(REMAINING_MEDIA_ONLY);
  });
});
