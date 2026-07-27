import { db, pools } from '@repo/db';
import { productTag, variantPrice } from '@repo/db/schema';
import {
  SEED_PRODUCTS,
  defaultVariant,
  seedProductId,
  seedVariantId,
} from '@repo/db/seed/data/products';
import { SEED_TAGS, seedTagId } from '@repo/db/seed/data/tags';
import { priceBandSlug } from '@repo/db/seed/derive-tags';
import { and, inArray, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runSeedScript } from './run-seed-script';

/**
 * Phase 06b AC 7 + AC 11 — MONEY. bigint minor units end to end (DM-01): every seeded price
 * comes back from Drizzle as a real bigint, every variant has its INR row (D1), the derived
 * price-band tag matches the §2.4 boundary table on BOTH sides of every boundary, the
 * ₹1,20,000 lakh fixture is exactly 12000000n, and every INR costFloorMinor sits strictly
 * inside (0, priceMinor).
 */

const VARIANT_IDS = SEED_PRODUCTS.flatMap((fixture) =>
  fixture.variants.map((variant) => seedVariantId(fixture.slug, variant.variantSlug)),
);

beforeAll(() => {
  const result = runSeedScript('index.ts');
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
}, 120_000);

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

async function loadSeedPrices() {
  return db
    .select({
      variantId: variantPrice.variantId,
      currency: variantPrice.currency,
      priceMinor: variantPrice.priceMinor,
      costFloorMinor: variantPrice.costFloorMinor,
    })
    .from(variantPrice)
    .where(and(inArray(variantPrice.variantId, VARIANT_IDS), isNull(variantPrice.deletedAt)));
}

describe('the price-band boundary table (§2.4) — both sides of every boundary', () => {
  it('given the six INR bands, when each boundary is probed one paisa either side, then the lower bound is inclusive and the upper bound exclusive', () => {
    // under-3000 | 3000-7500 boundary at ₹3,000.
    expect(priceBandSlug(299999n)).toBe('under-3000');
    expect(priceBandSlug(300000n)).toBe('3000-7500');
    // 3000-7500 | 7500-15000 boundary at ₹7,500.
    expect(priceBandSlug(749999n)).toBe('3000-7500');
    expect(priceBandSlug(750000n)).toBe('7500-15000');
    // 7500-15000 | 15000-30000 boundary at ₹15,000.
    expect(priceBandSlug(1499999n)).toBe('7500-15000');
    expect(priceBandSlug(1500000n)).toBe('15000-30000');
    // 15000-30000 | 30000-60000 boundary at ₹30,000.
    expect(priceBandSlug(2999999n)).toBe('15000-30000');
    expect(priceBandSlug(3000000n)).toBe('30000-60000');
    // 30000-60000 | above-60000 boundary at ₹60,000.
    expect(priceBandSlug(5999999n)).toBe('30000-60000');
    expect(priceBandSlug(6000000n)).toBe('above-60000');
    // The ends of the seeded spread.
    expect(priceBandSlug(150000n)).toBe('under-3000');
    expect(priceBandSlug(12000000n)).toBe('above-60000');
  });
});

describe('every seeded price is a positive bigint with a mandatory INR row (AC 7, AC 11 — DM-01, D1)', () => {
  it('given the 46 variants, when their prices are read, then every variant has an INR row and every priceMinor is a bigint > 0 that round-trips exactly', async () => {
    const rows = await loadSeedPrices();
    const inrVariants = new Set(
      rows.filter((row) => row.currency === 'INR').map((row) => row.variantId),
    );
    for (const variantId of VARIANT_IDS) {
      expect(inrVariants.has(variantId), `variant ${variantId} has no INR row`).toBe(true);
    }
    for (const row of rows) {
      // The Drizzle column is mode 'bigint': a price that came back as a JS number would
      // have been through Number() somewhere — the one thing DM-01 forbids.
      expect(typeof row.priceMinor).toBe('bigint');
      expect(row.priceMinor > 0n).toBe(true);
      expect(BigInt(row.priceMinor.toString())).toBe(row.priceMinor);
    }
    // bigint arithmetic over the whole set — a float anywhere would break exact equality.
    const dbSum = rows.reduce((sum, row) => sum + row.priceMinor, 0n);
    const fixtureSum = SEED_PRODUCTS.reduce(
      (sum, fixture) =>
        sum +
        fixture.variants.reduce(
          (variantSum, variant) =>
            variantSum +
            variant.prices.reduce((priceSum, price) => priceSum + price.priceMinor, 0n),
          0n,
        ),
      0n,
    );
    expect(dbSum).toBe(fixtureSum);
  });

  it('given the INR rows, when costFloorMinor is read, then every floor is a bigint strictly inside (0, priceMinor) — no fixture trips the phase 33 price guard on day one', async () => {
    const rows = await loadSeedPrices();
    const inrRows = rows.filter((row) => row.currency === 'INR');
    expect(inrRows).toHaveLength(46);
    for (const row of inrRows) {
      expect(row.costFloorMinor, `INR row for ${row.variantId} has no cost floor`).not.toBeNull();
      if (row.costFloorMinor === null) continue;
      expect(typeof row.costFloorMinor).toBe('bigint');
      expect(row.costFloorMinor > 0n).toBe(true);
      expect(row.costFloorMinor < row.priceMinor).toBe(true);
    }
  });

  it('given the multi-currency fixtures, when currencies are grouped, then at least 8 Products carry USD, GBP and EUR rows beside INR', async () => {
    const rows = await loadSeedPrices();
    const byVariant = new Map<string, Set<string>>();
    for (const row of rows) {
      byVariant.set(row.variantId, (byVariant.get(row.variantId) ?? new Set()).add(row.currency));
    }
    const fullCurrencyProducts = SEED_PRODUCTS.filter((fixture) =>
      fixture.variants.some((variant) => {
        const currencies = byVariant.get(seedVariantId(fixture.slug, variant.variantSlug));
        return (
          currencies !== undefined &&
          ['INR', 'USD', 'GBP', 'EUR'].every((currency) => currencies.has(currency))
        );
      }),
    );
    expect(fullCurrencyProducts.length).toBeGreaterThanOrEqual(8);
    expect(fullCurrencyProducts).toHaveLength(9);
  });
});

describe('the derived price-band tag matches the DEFAULT variant INR price (AC 7 — §2.4)', () => {
  it('given all 42 Products, when the price-band ProductTag is compared with priceBandSlug(default INR priceMinor) read from the DB, then every one matches and all six bands appear', async () => {
    const prices = await loadSeedPrices();
    const inrByVariant = new Map(
      prices.filter((row) => row.currency === 'INR').map((row) => [row.variantId, row.priceMinor]),
    );
    const bandTagIds = new Map(
      SEED_TAGS.filter((row) => row.type === 'price-band').map((row) => [
        seedTagId(row.type, row.slug),
        row.slug,
      ]),
    );
    const links = await db
      .select({ productId: productTag.productId, tagId: productTag.tagId })
      .from(productTag)
      .where(
        inArray(
          productTag.productId,
          SEED_PRODUCTS.map((f) => seedProductId(f.slug)),
        ),
      );

    const bandsSeen = new Set<string>();
    for (const fixture of SEED_PRODUCTS) {
      const defaultInr = inrByVariant.get(
        seedVariantId(fixture.slug, defaultVariant(fixture).variantSlug),
      );
      expect(defaultInr, `${fixture.slug}: default variant INR price missing`).toBeDefined();
      if (defaultInr === undefined) continue;
      const expectedBand = priceBandSlug(defaultInr);
      const actualBands = links
        .filter((link) => link.productId === seedProductId(fixture.slug))
        .map((link) => bandTagIds.get(link.tagId))
        .filter((slug): slug is string => slug !== undefined);
      expect(actualBands, fixture.slug).toEqual([expectedBand]);
      bandsSeen.add(expectedBand);
    }
    expect([...bandsSeen].sort()).toEqual(
      ['under-3000', '3000-7500', '7500-15000', '15000-30000', '30000-60000', 'above-60000'].sort(),
    );
  });

  it('given the lakh fixture, when the statement pichwai default INR price is read, then it is exactly 12000000n — and it is the only default priced there', async () => {
    const prices = await loadSeedPrices();
    const inrByVariant = new Map(
      prices.filter((row) => row.currency === 'INR').map((row) => [row.variantId, row.priceMinor]),
    );
    const pichwai = SEED_PRODUCTS.find((f) => f.slug === 'srinathji-at-sharad-purnima');
    expect(pichwai).toBeDefined();
    if (pichwai === undefined) return;
    const price = inrByVariant.get(
      seedVariantId(pichwai.slug, defaultVariant(pichwai).variantSlug),
    );
    expect(price).toBe(12000000n);

    const lakhDefaults = SEED_PRODUCTS.filter(
      (fixture) =>
        inrByVariant.get(seedVariantId(fixture.slug, defaultVariant(fixture).variantSlug)) ===
        12000000n,
    );
    expect(lakhDefaults.map((f) => f.slug)).toEqual(['srinathji-at-sharad-purnima']);
  });

  it('given at least six gifts under ₹3,000, when PUBLISHED default INR prices are counted below 300000n, then there are exactly 6', async () => {
    const prices = await loadSeedPrices();
    const inrByVariant = new Map(
      prices.filter((row) => row.currency === 'INR').map((row) => [row.variantId, row.priceMinor]),
    );
    const underBand = SEED_PRODUCTS.filter((fixture) => {
      const price = inrByVariant.get(
        seedVariantId(fixture.slug, defaultVariant(fixture).variantSlug),
      );
      return fixture.status === 'PUBLISHED' && price !== undefined && price < 300000n;
    });
    expect(underBand.length).toBeGreaterThanOrEqual(6);
    expect(underBand).toHaveLength(6);
  });

  it('given the two-variant Kohbar, when both INR prices are read, then they differ (₹3,200 vs ₹4,800 — the phase 07 range card) and the band derives from the DEFAULT variant', async () => {
    const prices = await loadSeedPrices();
    const inrByVariant = new Map(
      prices.filter((row) => row.currency === 'INR').map((row) => [row.variantId, row.priceMinor]),
    );
    const small = inrByVariant.get(seedVariantId('a-kohbar-painted-to-order', '30x40-cm'));
    const large = inrByVariant.get(seedVariantId('a-kohbar-painted-to-order', '56x76-cm'));
    expect(small).toBe(320000n);
    expect(large).toBe(480000n);
    expect(small).not.toBe(large);
    // Both sit inside 3000-7500 here, but the derivation source is pinned: the DEFAULT one.
    expect(priceBandSlug(320000n)).toBe('3000-7500');
  });
});
