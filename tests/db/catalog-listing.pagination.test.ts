import { pools } from '@repo/db';
import { createCatalogListingRepository } from '@repo/db/repositories/catalog-listing';
import { afterAll, describe, expect, it } from 'vitest';

import type { WorldProductSpec } from './helpers/listing-world';
import { inRollbackTx, listingQuery, makeListingWorld } from './helpers/listing-world';

/**
 * Phase 7B AC 12 — pagination boundaries against a real Postgres: page 1, the last page,
 * past-the-end, 0, −1 and a forged non-integer all behave; the invalid ones return an EMPTY
 * result with correct totalCount/pageCount — never a throw, never a 500.
 */

const LONG = 120_000;
const WORLD_SIZE = 26; // pageSize 24 ⇒ pages of 24 + 2

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('pagination boundaries (AC 12)', () => {
  it(
    'given 26 published Products, when pages 1/2/3/0/-1/1.5/NaN are requested, then 24 + 2 + empty x4 return, every response carrying totalCount 26 and pageCount 2',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const specs: WorldProductSpec[] = Array.from({ length: WORLD_SIZE }, (_, index) => ({
          key: `page-piece-${String(index).padStart(2, '0')}`,
          featuredScore: WORLD_SIZE - index, // a total order, so the page split is stable
          publishedDaysAgo: index + 1,
        }));
        const world = await makeListingWorld(tx, specs);
        const repo = createCatalogListingRepository(tx);
        const scope = { kind: 'SUBCATEGORY', categoryId: world.leafAId } as const;

        const page1 = await repo.listProducts(listingQuery(scope, { page: 1 }));
        expect(page1.totalCount).toBe(WORLD_SIZE);
        expect(page1.pageCount).toBe(2);
        expect(page1.cards).toHaveLength(24);

        const page2 = await repo.listProducts(listingQuery(scope, { page: 2 }));
        expect(page2.cards).toHaveLength(2);
        expect(page2.totalCount).toBe(WORLD_SIZE);
        expect(page2.pageCount).toBe(2);

        // No card appears on both pages; together they are the whole world.
        const seen = new Set([...page1.cards, ...page2.cards].map((card) => card.slug));
        expect(seen.size).toBe(WORLD_SIZE);

        // The forged and out-of-range pages: EMPTY result, correct counts, no throw (§2.3).
        for (const page of [3, 99, 0, -1, 1.5, Number.NaN]) {
          const result = await repo.listProducts(listingQuery(scope, { page }));
          expect(result.cards, String(page)).toEqual([]);
          expect(result.totalCount, String(page)).toBe(WORLD_SIZE);
          expect(result.pageCount, String(page)).toBe(2);
        }
      });
    },
  );

  it(
    'given an empty scope, when page 1 is requested, then an empty result with totalCount 0 and pageCount 0 returns — not an error',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, []);
        const repo = createCatalogListingRepository(tx);
        const result = await repo.listProducts(
          listingQuery({ kind: 'SUBCATEGORY', categoryId: world.leafAId }),
        );
        expect(result.cards).toEqual([]);
        expect(result.totalCount).toBe(0);
        expect(result.pageCount).toBe(0);
      });
    },
  );
});
