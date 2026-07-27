import type { ZeroResultsCandidate } from '@repo/core';
import { PRICE_PARAM, relaxationCandidateParams, zeroResultsLadder } from '@repo/core';
import { pools } from '@repo/db';
import { createCatalogListingRepository } from '@repo/db/repositories/catalog-listing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { inRollbackTx, listingQuery, makeListingWorld } from './helpers/listing-world';
import { runSeedScript } from './seed/run-seed-script';

/**
 * Phase 7B §2.5 — the "drop one param" count map, against a real Postgres, fed UNCHANGED
 * into `core/catalog/zero-results.ts` (the ladder and the blocker live THERE, FR-SRCH-005).
 * Dropping a param removes the WHOLE param — every value of it; `price-min`+`price-max`
 * drop together as one `price` param.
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

describe('countWithFacetParamDropped (§2.5, FLOW-02.6)', () => {
  it(
    'given a zero-result filter set, when each active param is dropped in turn, then the true counts return and zeroResultsLadder names the blocker',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          {
            key: 'canvas-indigo',
            priceMinor: 500000n, // Rs 5,000
            tags: [
              { type: 'material', slug: 'canvas' },
              { type: 'colour-family', slug: 'indigo' },
            ],
          },
          {
            key: 'silk-indigo',
            priceMinor: 200000n, // Rs 2,000
            tags: [
              { type: 'material', slug: 'silk' },
              { type: 'colour-family', slug: 'indigo' },
            ],
          },
          {
            key: 'canvas-ochre',
            priceMinor: 800000n, // Rs 8,000
            tags: [
              { type: 'material', slug: 'canvas' },
              { type: 'colour-family', slug: 'ochre' },
            ],
          },
        ]);
        const repo = createCatalogListingRepository(tx);
        // (canvas OR silk) AND ochre AND price <= Rs 6,000 ⇒ zero results: the only ochre
        // piece is Rs 8,000.
        const query = listingQuery(
          { kind: 'SUBCATEGORY', categoryId: world.leafAId },
          {
            facetValues: { material: ['canvas', 'silk'], 'colour-family': ['ochre'] },
            priceMaxMinor: 600000n,
          },
        );
        expect((await repo.listProducts(query)).totalCount).toBe(0);

        const counts = await repo.countWithFacetParamDropped(query);
        // The keys line up with core's candidate list (band/range collapsed into `price`).
        expect(Object.keys(counts).sort()).toEqual(
          [...relaxationCandidateParams(query.facets)].sort(),
        );
        expect(counts).toEqual({
          material: 0, // ochre AND <= 6,000 — still nothing
          'colour-family': 2, // (canvas|silk) AND <= 6,000 — both indigo pieces
          [PRICE_PARAM]: 1, // (canvas|silk) AND ochre — the Rs 8,000 canvas-ochre
        });

        // Fed straight into core's ladder: options ascending, the blocker is the largest.
        const candidates: ZeroResultsCandidate[] = [
          {
            param: 'material',
            facetLabel: 'Material',
            valueLabels: ['Canvas', 'Silk'],
            countWithoutParam: counts.material ?? -1,
          },
          {
            param: 'colour-family',
            facetLabel: 'Colour family',
            valueLabels: ['Ochre'],
            countWithoutParam: counts['colour-family'] ?? -1,
          },
          {
            param: PRICE_PARAM,
            facetLabel: 'Price',
            valueLabels: ['Under Rs 6,000'],
            countWithoutParam: counts[PRICE_PARAM] ?? -1,
          },
        ];
        const plan = zeroResultsLadder(candidates);
        expect(plan.blocker?.param).toBe('colour-family');
        expect(plan.options.map((option) => option.param)).toEqual([PRICE_PARAM, 'colour-family']);
      });
    },
  );

  it(
    'given material=canvas,silk, when the material param is dropped, then BOTH values go — the count is the whole scope, not a one-value relaxation',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          { key: 'c1', tags: [{ type: 'material', slug: 'canvas' }] },
          { key: 'c2', tags: [{ type: 'material', slug: 'canvas' }] },
          { key: 's1', tags: [{ type: 'material', slug: 'silk' }] },
          { key: 'untagged' },
        ]);
        const repo = createCatalogListingRepository(tx);
        const query = listingQuery(
          { kind: 'SUBCATEGORY', categoryId: world.leafAId },
          { facetValues: { material: ['canvas', 'silk'] } },
        );
        const counts = await repo.countWithFacetParamDropped(query);
        // All four world Products — a partial (one-value) drop would report at most 3.
        expect(counts).toEqual({ material: 4 });
      });
    },
  );

  it(
    'given price-min AND price-max, when the price param is dropped, then both bounds go together under the single `price` key',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          { key: 'cheap', priceMinor: 100000n },
          { key: 'mid', priceMinor: 500000n },
          { key: 'dear', priceMinor: 900000n },
        ]);
        const repo = createCatalogListingRepository(tx);
        const query = listingQuery(
          { kind: 'SUBCATEGORY', categoryId: world.leafAId },
          { priceMinMinor: 1200000n, priceMaxMinor: 1500000n }, // excludes everything
        );
        expect((await repo.listProducts(query)).totalCount).toBe(0);
        const counts = await repo.countWithFacetParamDropped(query);
        expect(counts).toEqual({ [PRICE_PARAM]: 3 });
      });
    },
  );
});
