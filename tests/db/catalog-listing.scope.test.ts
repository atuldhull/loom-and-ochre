import type { ListingQuery, ProductCardView } from '@repo/core';
import { pools } from '@repo/db';
import { createCatalogListingRepository } from '@repo/db/repositories/catalog-listing';
import { SEED_CATEGORIES, seedCategoryId } from '@repo/db/seed/data/categories';
import { SEED_PRODUCTS } from '@repo/db/seed/data/products';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { listingQuery } from './helpers/listing-world';
import { runSeedScript } from './seed/run-seed-script';

/**
 * Phase 7B AC 1 — scope, against the SEED (no mocked database). Expected counts are computed
 * from `SEED_PRODUCTS` (the fixture truth), never hardcoded.
 *
 * The seed's Categories are used ONLY by seed Products (every parallel test fixture mints
 * its own uuid-suffixed Category graph), so CATEGORY/SUBCATEGORY totals are exact and
 * parallel-safe. `ALL` is a bare catalogue-wide read that other files' transient PUBLISHED
 * fixtures can leak into mid-suite, so it is asserted as: every seed card present exactly
 * once, the DRAFT absent, totalCount self-consistent with the pages — and >= the seed's 41.
 */

const LONG = 120_000;
const repo = createCatalogListingRepository();

const LEAVES_BY_L1 = new Map<string, Set<string>>();
for (const row of SEED_CATEGORIES) {
  if (row.parentSlug !== null) {
    const set = LEAVES_BY_L1.get(row.parentSlug) ?? new Set<string>();
    set.add(row.slug);
    LEAVES_BY_L1.set(row.parentSlug, set);
  }
}

const publishedSlugsIn = (leafSlugs: ReadonlySet<string>): string[] =>
  SEED_PRODUCTS.filter(
    (fixture) => fixture.status === 'PUBLISHED' && leafSlugs.has(fixture.categorySlug),
  ).map((fixture) => fixture.slug);

async function collectAllPages(base: ListingQuery): Promise<ProductCardView[]> {
  const first = await repo.listProducts(base);
  const cards = [...first.cards];
  for (let page = 2; page <= first.pageCount; page += 1) {
    const next = await repo.listProducts({ ...base, page });
    cards.push(...next.cards);
  }
  return cards;
}

beforeAll(() => {
  const result = runSeedScript('index.ts');
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
}, LONG);

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('listProducts scope (AC 1)', () => {
  it(
    'given the SUBCATEGORY scope gond-birds-and-beasts, when listed, then only Products on that leaf return and totalCount matches the seed',
    { timeout: LONG },
    async () => {
      const expected = publishedSlugsIn(new Set(['gond-birds-and-beasts'])).sort();
      const result = await repo.listProducts(
        listingQuery({ kind: 'SUBCATEGORY', categoryId: seedCategoryId('gond-birds-and-beasts') }),
      );
      expect(result.totalCount).toBe(expected.length);
      expect(result.cards.map((card) => card.slug).sort()).toEqual(expected);
    },
  );

  it(
    'given the CATEGORY scope madhubani-mithila, when listed, then the L1 returns all of its leaves and totalCount matches the seed',
    { timeout: LONG },
    async () => {
      const leaves = LEAVES_BY_L1.get('madhubani-mithila');
      expect(leaves).toBeDefined();
      if (leaves === undefined) return;
      const expected = publishedSlugsIn(leaves).sort();
      const base = listingQuery({
        kind: 'CATEGORY',
        categoryId: seedCategoryId('madhubani-mithila'),
      });
      const first = await repo.listProducts(base);
      expect(first.totalCount).toBe(expected.length);
      const cards = await collectAllPages(base);
      expect(cards.map((card) => card.slug).sort()).toEqual(expected);
    },
  );

  it(
    'given the ALL scope, when every page is walked, then the whole published seed catalogue appears exactly once and the DRAFT never does',
    { timeout: LONG },
    async () => {
      const seedPublished = SEED_PRODUCTS.filter((f) => f.status === 'PUBLISHED').map(
        (f) => f.slug,
      );
      const base = listingQuery({ kind: 'ALL' });
      const first = await repo.listProducts(base);
      // Parallel test files may have transient PUBLISHED fixtures committed mid-suite, so the
      // bare total is >=, never ==; on a quiet database it is exactly 41.
      expect(first.totalCount).toBeGreaterThanOrEqual(seedPublished.length);
      const cards = await collectAllPages(base);
      expect(cards).toHaveLength(first.totalCount);
      const bySlug = new Map<string, number>();
      for (const card of cards) bySlug.set(card.slug, (bySlug.get(card.slug) ?? 0) + 1);
      for (const slug of seedPublished) {
        expect(bySlug.get(slug), slug).toBe(1);
      }
      expect(bySlug.has('kohbar-study-in-red-ochre')).toBe(false); // the DRAFT
    },
  );

  it(
    'given the seed L2 gond-birds-and-beasts, when its cards render, then the 7B badge fixture reads available 4 of 12 — quantity 6 minus reservedQuantity 2, never raw quantity',
    { timeout: LONG },
    async () => {
      const result = await repo.listProducts(
        listingQuery({ kind: 'SUBCATEGORY', categoryId: seedCategoryId('gond-birds-and-beasts') }),
      );
      const fixture = result.cards.find((card) => card.slug === 'gond-birds-giclee-run');
      expect(fixture).toBeDefined();
      expect(fixture?.badge).toBe('Small batch · 4 of 12 remaining');
    },
  );
});
