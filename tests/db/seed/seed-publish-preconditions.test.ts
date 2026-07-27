import { db, pools } from '@repo/db';
import { category, media, product } from '@repo/db/schema';
import { SEED_PRODUCTS, seedProductId } from '@repo/db/seed/data/products';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runSeedScript } from './run-seed-script';

/**
 * Phase 06c AC 6 — every PUBLISHED Product passes the publish preconditions; exactly one
 * Product (the DRAFT `kohbar-study-in-red-ochre`) fails, on exactly one named count: no
 * Media, hence no HERO.
 *
 * The predicate below is TEST-SIDE ONLY (phase 06c §3): phase 35 implements the real
 * publish gate as application code; the seed merely satisfies it. The toy half (TSG-01/
 * TSG-02) is vacuously satisfied — AMENDMENT-02 §4 seeds no `toys` Category, which the
 * first test proves rather than assumes.
 */

const PRODUCT_IDS = SEED_PRODUCTS.map((fixture) => seedProductId(fixture.slug));

type ProductDbRow = {
  id: string;
  slug: string;
  title: string;
  status: string;
  hsCode: string | null;
  countryOfOrigin: string | null;
  materialsDeclaration: string | null;
  isHandmadeDeclaration: boolean | null;
  netWeightGrams: number | null;
  customsValueUsdMinor: bigint | null;
};
type HeroDbRow = { ownerId: string; altText: string };

let productRows: ProductDbRow[] = [];
let heroRows: HeroDbRow[] = [];

/** The one named reason a Product may fail today. */
type PublishFailure = 'NO_HERO_MEDIA' | 'CUSTOMS_INCOMPLETE' | 'HERO_ALT_TEXT_INVALID';

/** Test-side publish predicate — returns every failing count by name. */
function publishFailures(row: ProductDbRow): PublishFailure[] {
  const failures: PublishFailure[] = [];
  const heroes = heroRows.filter((hero) => hero.ownerId === row.id);
  if (heroes.length === 0) {
    failures.push('NO_HERO_MEDIA');
  } else if (
    heroes.some((hero) => hero.altText.trim().length === 0 || hero.altText === row.title)
  ) {
    failures.push('HERO_ALT_TEXT_INVALID');
  }
  if (
    row.hsCode === null ||
    row.countryOfOrigin === null ||
    row.materialsDeclaration === null ||
    row.isHandmadeDeclaration === null ||
    row.netWeightGrams === null ||
    row.customsValueUsdMinor === null
  ) {
    failures.push('CUSTOMS_INCOMPLETE');
  }
  return failures;
}

beforeAll(async () => {
  const result = runSeedScript('index.ts');
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);

  productRows = await db
    .select({
      id: product.id,
      slug: product.slug,
      title: product.title,
      status: product.status,
      hsCode: product.hsCode,
      countryOfOrigin: product.countryOfOrigin,
      materialsDeclaration: product.materialsDeclaration,
      isHandmadeDeclaration: product.isHandmadeDeclaration,
      netWeightGrams: product.netWeightGrams,
      customsValueUsdMinor: product.customsValueUsdMinor,
    })
    .from(product)
    .where(and(inArray(product.id, PRODUCT_IDS), isNull(product.deletedAt)));

  heroRows = await db
    .select({ ownerId: media.ownerId, altText: media.altText })
    .from(media)
    .where(
      and(
        eq(media.ownerType, 'PRODUCT'),
        inArray(media.ownerId, PRODUCT_IDS),
        eq(media.role, 'HERO'),
        isNull(media.deletedAt),
      ),
    );
}, 120_000);

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('seed publish preconditions (AC 6)', () => {
  it('given AMENDMENT-02 §4, when live Categories are searched for the toys L1, then none exists — the toy half of the gate is vacuously satisfied', async () => {
    const toys = await db
      .select({ id: category.id })
      .from(category)
      .where(and(eq(category.slug, 'toys'), isNull(category.deletedAt)));
    expect(toys).toEqual([]);
  });

  it('given every PUBLISHED Product, when the publish predicate runs, then all 41 pass with zero failing counts', () => {
    const published = productRows.filter((row) => row.status === 'PUBLISHED');
    expect(published).toHaveLength(42);
    for (const row of published) {
      expect(publishFailures(row), row.slug).toEqual([]);
    }
  });

  it('given the DRAFT kohbar study, when the publish predicate runs, then it fails on exactly one named count — no HERO Media — and no other', () => {
    const draft = productRows.find((row) => row.slug === 'kohbar-study-in-red-ochre');
    expect(draft).toBeDefined();
    expect(draft?.status).toBe('DRAFT');
    if (draft !== undefined) {
      expect(publishFailures(draft)).toEqual(['NO_HERO_MEDIA']);
    }
  });

  it('given the whole catalogue, when failing Products are collected, then the DRAFT is the only one', () => {
    const failing = productRows.filter((row) => publishFailures(row).length > 0);
    expect(failing.map((row) => row.slug)).toEqual(['kohbar-study-in-red-ochre']);
  });
});
