import { SORT_KEYS } from '@repo/core';
import { pools } from '@repo/db';
import { createCatalogListingRepository } from '@repo/db/repositories/catalog-listing';
import { afterAll, describe, expect, it } from 'vitest';

import { inRollbackTx, listingQuery, makeListingWorld } from './helpers/listing-world';

/**
 * Phase 7B AC 2 — visibility, against a real Postgres: DRAFT, SCHEDULED, ARCHIVED and
 * soft-deleted Products never appear — under any facet, under any sort, on any page — and
 * never contribute to a count. Built entirely inside a rolled-back transaction.
 */

const LONG = 120_000;

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('listProducts visibility (AC 2)', () => {
  it(
    'given one PUBLISHED Product among DRAFT/SCHEDULED/ARCHIVED/soft-deleted siblings, when listed under every sort and under a facet, then only the PUBLISHED one ever appears',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          { key: 'published', tags: [{ type: 'material', slug: 'canvas' }] },
          { key: 'draft', status: 'DRAFT', tags: [{ type: 'material', slug: 'canvas' }] },
          { key: 'scheduled', status: 'SCHEDULED', tags: [{ type: 'material', slug: 'canvas' }] },
          { key: 'archived', status: 'ARCHIVED', tags: [{ type: 'material', slug: 'canvas' }] },
          { key: 'deleted', softDeleted: true, tags: [{ type: 'material', slug: 'canvas' }] },
        ]);
        const repo = createCatalogListingRepository(tx);
        const scope = { kind: 'SUBCATEGORY', categoryId: world.leafAId } as const;

        for (const sort of SORT_KEYS) {
          const result = await repo.listProducts(listingQuery(scope, { sort }));
          expect(result.totalCount, sort).toBe(1);
          expect(
            result.cards.map((card) => card.slug),
            sort,
          ).toEqual([world.slugOf('published')]);
        }

        // Under a facet the hidden four are still invisible — the facet cannot resurrect them.
        const faceted = await repo.listProducts(
          listingQuery(scope, { facetValues: { material: ['canvas'] } }),
        );
        expect(faceted.totalCount).toBe(1);
        expect(faceted.cards.map((card) => card.slug)).toEqual([world.slugOf('published')]);

        // And the material count is 1 — the invisible four never inflate a facet count.
        const materialGroup = faceted.facetGroups.find((group) => group.param === 'material');
        const canvas = materialGroup?.values.find((value) => value.value === 'canvas');
        expect(canvas?.count).toBe(1);

        // Page 2 of a one-product listing is empty, not an error.
        const page2 = await repo.listProducts(listingQuery(scope, { page: 2 }));
        expect(page2.cards).toEqual([]);
        expect(page2.totalCount).toBe(1);
      });
    },
  );

  it(
    'given a Product with HERO and TEXTURE_MACRO Media, when its card renders, then the HERO is primary, the texture is the hover image, and prices are strings — no bigint crosses the boundary',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          { key: 'two-shot', mediaCount: 2 },
          { key: 'one-shot', mediaCount: 1 },
        ]);
        const repo = createCatalogListingRepository(tx);
        const result = await repo.listProducts(
          listingQuery({ kind: 'SUBCATEGORY', categoryId: world.leafAId }),
        );
        const twoShot = result.cards.find((card) => card.slug === world.slugOf('two-shot'));
        const oneShot = result.cards.find((card) => card.slug === world.slugOf('one-shot'));

        expect(twoShot?.primaryImage.cloudinaryPublicId).toBe(
          `test/${world.slugOf('two-shot')}/hero`,
        );
        expect(twoShot?.hoverImage?.cloudinaryPublicId).toBe(
          `test/${world.slugOf('two-shot')}/texture`,
        );
        // One image ⇒ no hover swap (§1 fact table).
        expect(oneShot?.hoverImage).toBeNull();

        // Constraint 1: ProductCardView carries formatted strings only.
        for (const card of result.cards) {
          expect(typeof card.price).toBe('string');
          for (const value of Object.values(card)) {
            expect(typeof value).not.toBe('bigint');
          }
        }
      });
    },
  );
});
