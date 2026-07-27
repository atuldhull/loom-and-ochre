import { CurrencyUnpricedError, formatPriceRange, money, priceMajorToMinor } from '@repo/core';
import { pools } from '@repo/db';
import { createCatalogListingRepository } from '@repo/db/repositories/catalog-listing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { inRollbackTx, listingQuery, makeListingWorld } from './helpers/listing-world';
import { runSeedScript } from './seed/run-seed-script';

/**
 * Phase 7B AC 10 + AC 13 + AC 16 — the price path against a real Postgres: bands and
 * min/max read the DEFAULT variant's row in the display currency (DM-12 — there is no
 * ProductVariant.priceMinor to read), a missing row is a NAMED `CURRENCY_UNPRICED`, and the
 * struck compare-at can never stage a saving (NN-01/NN-02).
 */

const LONG = 120_000;

beforeAll(() => {
  // The worlds link price-band ProductTags to the SEEDED closed vocabulary.
  const result = runSeedScript('index.ts');
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
}, LONG);

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('price bands and the range (AC 10)', () => {
  it(
    'given a multi-variant Product whose DEFAULT is Rs 5,000 and second variant Rs 100,000, when price-band and price-min filter, then both read the DEFAULT variant row only',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          {
            key: 'two-sizes',
            priceMinor: 500000n, // the default variant: band 3000-7500
            secondVariantPriceMinor: 10000000n, // the larger sheet: Rs 1,00,000
            tags: [{ type: 'price-band', slug: '3000-7500' }],
          },
          {
            key: 'dear-piece',
            priceMinor: 2000000n, // band 15000-30000
            tags: [{ type: 'price-band', slug: '15000-30000' }],
          },
        ]);
        const repo = createCatalogListingRepository(tx);
        const scope = { kind: 'SUBCATEGORY', categoryId: world.leafAId } as const;

        // The derived band tag filters (the display-currency band, §2.4).
        const banded = await repo.listProducts(
          listingQuery(scope, { facetValues: { 'price-band': ['3000-7500'] } }),
        );
        expect(banded.cards.map((card) => card.slug)).toEqual([world.slugOf('two-sizes')]);

        // price-min Rs 20,000 excludes two-sizes even though its SECOND variant is
        // Rs 1,00,000 — the range reads the DEFAULT variant's row (DM-12).
        const ranged = await repo.listProducts(
          listingQuery(scope, { priceMinMinor: priceMajorToMinor(20_000) }),
        );
        expect(ranged.cards.map((card) => card.slug)).toEqual([world.slugOf('dear-piece')]);

        // And the range card renders as the en-dash min-max over the LIVE variants' prices.
        const unfiltered = await repo.listProducts(listingQuery(scope));
        const twoSizes = unfiltered.cards.find((card) => card.slug === world.slugOf('two-sizes'));
        expect(twoSizes?.price).toBe(
          formatPriceRange(money(500000n, 'INR'), money(10000000n, 'INR')),
        );
        expect(twoSizes?.price).toContain('–'); // the en dash, never a hyphen
      });
    },
  );

  it(
    'given price-min AND price-max, when listed, then the closed interval filters on priceMinor in the display currency',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          { key: 'below', priceMinor: 150000n },
          { key: 'inside', priceMinor: 500000n },
          { key: 'above', priceMinor: 900000n },
        ]);
        const repo = createCatalogListingRepository(tx);
        const result = await repo.listProducts(
          listingQuery(
            { kind: 'SUBCATEGORY', categoryId: world.leafAId },
            { priceMinMinor: priceMajorToMinor(3_000), priceMaxMinor: priceMajorToMinor(7_500) },
          ),
        );
        expect(result.cards.map((card) => card.slug)).toEqual([world.slugOf('inside')]);
      });
    },
  );
});

describe('CURRENCY_UNPRICED (AC 13 — D1)', () => {
  it(
    'given an INR-only Product, when listed in USD, then the repository rejects with the NAMED error — never a silent zero',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [{ key: 'inr-only', priceMinor: 500000n }]);
        const repo = createCatalogListingRepository(tx);
        await expect(
          repo.listProducts(
            listingQuery({ kind: 'SUBCATEGORY', categoryId: world.leafAId }, { currency: 'USD' }),
          ),
        ).rejects.toMatchObject({ code: 'CURRENCY_UNPRICED' });
      });
    },
  );

  it(
    'given a default variant with NO price row at all, when listed in INR, then CurrencyUnpricedError is raised — no ?? 0, no !',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        // Legal mid-transaction only: trg_variant_has_inr_price is deferred to COMMIT, which
        // this rolled-back transaction never reaches.
        const world = await makeListingWorld(tx, [{ key: 'unpriced', unpriced: true }]);
        const repo = createCatalogListingRepository(tx);
        await expect(
          repo.listProducts(listingQuery({ kind: 'SUBCATEGORY', categoryId: world.leafAId })),
        ).rejects.toBeInstanceOf(CurrencyUnpricedError);
      });
    },
  );
});

describe('no fake discount (AC 16 — NN-01/NN-02)', () => {
  it(
    'given compare-at above, equal to and below the live price, when the cards render, then only STRICTLY ABOVE returns a formatted string — the other two are null',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          { key: 'reduced', priceMinor: 500000n, compareAtPriceMinor: 600000n },
          { key: 'same', priceMinor: 500000n, compareAtPriceMinor: 500000n },
          { key: 'cheaper-before', priceMinor: 500000n, compareAtPriceMinor: 400000n },
          { key: 'never-compared', priceMinor: 500000n, compareAtPriceMinor: null },
        ]);
        const repo = createCatalogListingRepository(tx);
        const result = await repo.listProducts(
          listingQuery({ kind: 'SUBCATEGORY', categoryId: world.leafAId }),
        );
        const byKey = (key: string) => result.cards.find((card) => card.slug === world.slugOf(key));

        const reduced = byKey('reduced');
        expect(typeof reduced?.compareAtPrice).toBe('string');
        expect(reduced?.compareAtPrice).not.toBe(reduced?.price);
        // Equal or below the live price is not a reduction; rendering it struck would stage
        // a saving that does not exist. The decision is made HERE, once — ui/ never compares.
        expect(byKey('same')?.compareAtPrice).toBeNull();
        expect(byKey('cheaper-before')?.compareAtPrice).toBeNull();
        expect(byKey('never-compared')?.compareAtPrice).toBeNull();
      });
    },
  );
});
