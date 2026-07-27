import { SORT_KEYS } from '@repo/core';
import { pools } from '@repo/db';
import { createCatalogListingRepository } from '@repo/db/repositories/catalog-listing';
import { seedCategoryId } from '@repo/db/seed/data/categories';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { inRollbackTx, listingQuery, makeListingWorld } from './helpers/listing-world';
import { runSeedScript } from './seed/run-seed-script';

/**
 * Phase 7B AC 3 + AC 11 — sold-in-the-listing-and-last under every key (canon §5.2,
 * FR-PLP-006, resolution (f)), the tie-break, and §6.6.3 scoped pinning. World-based tests
 * run in rolled-back transactions; the pinning criteria also run against the seed's pinned
 * fixture (`sita-in-the-grove`).
 */

const LONG = 120_000;

beforeAll(() => {
  const result = runSeedScript('index.ts');
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
}, LONG);

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('sold is IN the listing and sorts last (AC 3)', () => {
  it(
    'given a mixed set with no availability facet, when listed under all five keys, then every available card precedes every sold card, and sold cards stay key-ordered among themselves',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          { key: 'avail-cheap', priceMinor: 100000n, featuredScore: 30, publishedDaysAgo: 3 },
          { key: 'avail-mid', priceMinor: 300000n, featuredScore: 20, publishedDaysAgo: 2 },
          { key: 'avail-dear', priceMinor: 900000n, featuredScore: 10, publishedDaysAgo: 1 },
          {
            key: 'sold-dear',
            availabilityType: 'SOLD_ARCHIVED',
            priceMinor: 5000000n,
            featuredScore: -1000,
            publishedDaysAgo: 40,
          },
          {
            key: 'sold-cheap',
            availabilityType: 'SOLD_ARCHIVED',
            priceMinor: 50000n,
            featuredScore: -1000,
            publishedDaysAgo: 50,
          },
        ]);
        const repo = createCatalogListingRepository(tx);
        const scope = { kind: 'SUBCATEGORY', categoryId: world.leafAId } as const;
        const soldSlugs = new Set([world.slugOf('sold-dear'), world.slugOf('sold-cheap')]);

        for (const sort of SORT_KEYS) {
          const result = await repo.listProducts(listingQuery(scope, { sort }));
          // Sold is IN the listing (resolution (f) — never filtered out by default)…
          expect(result.totalCount, sort).toBe(5);
          const slugs = result.cards.map((card) => card.slug);
          // …and every sold card sorts last (canon §5.2 "within any listing").
          expect(
            slugs.slice(3).every((slug) => soldSlugs.has(slug)),
            sort,
          ).toBe(true);
          expect(
            slugs.slice(0, 3).every((slug) => !soldSlugs.has(slug)),
            sort,
          ).toBe(true);
        }

        // Under price-desc the ₹500 sold piece must not outrank the ₹9,000 available one,
        // and the two sold pieces stay price-ordered among THEMSELVES (FR-PLP-006's AC).
        const priceDesc = await repo.listProducts(listingQuery(scope, { sort: 'price-desc' }));
        expect(priceDesc.cards.map((card) => card.slug)).toEqual([
          world.slugOf('avail-dear'),
          world.slugOf('avail-mid'),
          world.slugOf('avail-cheap'),
          world.slugOf('sold-dear'),
          world.slugOf('sold-cheap'),
        ]);
        const priceAsc = await repo.listProducts(listingQuery(scope, { sort: 'price-asc' }));
        expect(priceAsc.cards.map((card) => card.slug)).toEqual([
          world.slugOf('avail-cheap'),
          world.slugOf('avail-mid'),
          world.slugOf('avail-dear'),
          world.slugOf('sold-cheap'),
          world.slugOf('sold-dear'),
        ]);
      });
    },
  );

  it(
    'given ?availability=sold-archived, when listed, then ONLY sold Pieces return (filtering TO them, resolution (f))',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          { key: 'available' },
          { key: 'sold', availabilityType: 'SOLD_ARCHIVED', featuredScore: -1000 },
        ]);
        const repo = createCatalogListingRepository(tx);
        const result = await repo.listProducts(
          listingQuery(
            { kind: 'SUBCATEGORY', categoryId: world.leafAId },
            { facetValues: { availability: ['sold-archived'] } },
          ),
        );
        expect(result.cards.map((card) => card.slug)).toEqual([world.slugOf('sold')]);
      });
    },
  );

  it(
    'given two identical-score same-instant Products, when listed under featured, then the §6.5.2 #9 tie-break lands on id ASC — the same order on every reload',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const publishedDaysAgo = 5;
        const world = await makeListingWorld(tx, [
          { key: 'twin-a', featuredScore: 25, publishedDaysAgo },
          { key: 'twin-b', featuredScore: 25, publishedDaysAgo },
        ]);
        // Same score; publishedAt differs by sub-second insert timing, so pin them equal.
        const ids = [...world.productIdByKey.values()];
        await tx.execute(sql`
          UPDATE "Product" SET "publishedAt" = '2026-07-01T00:00:00Z'
          WHERE "id" IN (${ids[0] ?? ''}, ${ids[1] ?? ''})
        `);
        const repo = createCatalogListingRepository(tx);
        const scope = { kind: 'SUBCATEGORY', categoryId: world.leafAId } as const;
        const expected = [
          [world.slugOf('twin-a'), world.productIdByKey.get('twin-a') ?? ''] as const,
          [world.slugOf('twin-b'), world.productIdByKey.get('twin-b') ?? ''] as const,
        ]
          .sort((a, b) => (a[1] < b[1] ? -1 : 1))
          .map(([slug]) => slug);

        const first = await repo.listProducts(listingQuery(scope, { sort: 'featured' }));
        const second = await repo.listProducts(listingQuery(scope, { sort: 'featured' }));
        expect(first.cards.map((card) => card.slug)).toEqual(expected);
        expect(second.cards.map((card) => card.slug)).toEqual(expected);
      });
    },
  );
});

describe('scoped pinning (AC 11 — §6.6.3)', () => {
  it(
    'given the seed, when madhubani-mithila and its figures leaf list under featured, then the pinned sita-in-the-grove renders FIRST on both — and never first under newest or on /shop',
    { timeout: LONG },
    async () => {
      const repo = createCatalogListingRepository();

      const onLeaf = await repo.listProducts(
        listingQuery({
          kind: 'SUBCATEGORY',
          categoryId: seedCategoryId('mithila-figures-folklore'),
        }),
      );
      expect(onLeaf.cards[0]?.slug).toBe('sita-in-the-grove');

      const onL1 = await repo.listProducts(
        listingQuery({ kind: 'CATEGORY', categoryId: seedCategoryId('madhubani-mithila') }),
      );
      expect(onL1.cards[0]?.slug).toBe('sita-in-the-grove');

      // Ignored under a non-featured sort on its own page (village-women, 18d, is newer).
      const newest = await repo.listProducts(
        listingQuery(
          { kind: 'SUBCATEGORY', categoryId: seedCategoryId('mithila-figures-folklore') },
          { sort: 'newest' },
        ),
      );
      expect(newest.cards[0]?.slug).not.toBe('sita-in-the-grove');

      // Ignored on ALL — pinning never applies globally.
      const onAll = await repo.listProducts(listingQuery({ kind: 'ALL' }));
      expect(onAll.cards[0]?.slug).not.toBe('sita-in-the-grove');
    },
  );

  it(
    'given a pinned low-score Product and a pinned SOLD Product, when its leaf lists under featured, then the pin beats the score but sold-last beats the pin',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          { key: 'high-score', featuredScore: 90, priceMinor: 100000n },
          { key: 'pinned-low', featuredScore: 5, pinnedPosition: 1, priceMinor: 500000n },
          {
            // Canon §5.2 "always": a pinned sold card still sorts last (7A decision 5).
            key: 'pinned-sold',
            availabilityType: 'SOLD_ARCHIVED',
            featuredScore: -1000,
            pinnedPosition: 2,
          },
        ]);
        const repo = createCatalogListingRepository(tx);
        const featured = await repo.listProducts(
          listingQuery({ kind: 'SUBCATEGORY', categoryId: world.leafAId }),
        );
        expect(featured.cards.map((card) => card.slug)).toEqual([
          world.slugOf('pinned-low'),
          world.slugOf('high-score'),
          world.slugOf('pinned-sold'),
        ]);

        // Under price-asc the pin is ignored entirely.
        const priceAsc = await repo.listProducts(
          listingQuery({ kind: 'SUBCATEGORY', categoryId: world.leafAId }, { sort: 'price-asc' }),
        );
        expect(priceAsc.cards[0]?.slug).not.toBe(world.slugOf('pinned-low'));
      });
    },
  );
});
