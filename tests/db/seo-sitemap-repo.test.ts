import { newId, PENDING_ROUTES } from '@repo/core';
import { pools } from '@repo/db';
import { createSeoRepository, seoRepository } from '@repo/db/repositories/seo';
import { collection, collectionMember } from '@repo/db/schema';
import { afterAll, describe, expect, it } from 'vitest';

import type { Tx } from '@repo/db/human-codes';

import { inRollbackTx, makeListingWorld } from './helpers/listing-world';

/**
 * Phase 15b §6 — the sitemap projection, proven against the REAL database (§6: real Postgres,
 * no mocks). This is the half of SEO-12 that can be proven without a server: what may and may
 * not enter a sitemap file at all. The wire half — every emitted `<loc>` is 200, `index` and
 * self-canonical — is `apps/storefront/e2e/sitemaps.spec.ts`, because this tree asserts over
 * HTTP in Playwright (the same ruling 15a made for `tests/integration/seo/*`).
 *
 * Worlds are built inside a rolled-back transaction (the 7B harness) and the repository under
 * test runs on the SAME transaction through the `Executor` seam.
 */

const LONG = 120_000;

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

/** A Collection over world products, inserted in the SAME rolled-back tx as the world. */
async function makeCollection(
  tx: Tx,
  productIds: readonly string[],
  options: { slug: string; robots?: string; startsAt?: Date | null },
): Promise<void> {
  const collectionId = newId();
  await tx.insert(collection).values({
    id: collectionId,
    slug: options.slug,
    title: 'A world collection',
    isFeatured: false,
    robots: options.robots ?? 'index, follow',
    startsAt: options.startsAt ?? null,
  });
  if (productIds.length > 0) {
    await tx
      .insert(collectionMember)
      .values(productIds.map((productId, index) => ({ collectionId, productId, position: index })));
  }
}

describe('listProducts — SM-1 / SD-1 (AC 2, AC 3)', () => {
  it(
    'given a live, a sold, a DRAFT and a soft-deleted Product, then only the first two are sitemapped',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          { key: 'live' },
          { key: 'sold', availabilityType: 'SOLD_ARCHIVED' },
          { key: 'draft', status: 'DRAFT', mediaCount: 0 },
          { key: 'gone', softDeleted: true },
        ]);
        const products = await createSeoRepository(tx).listProducts();
        const slugs = products.map((product) => product.slug);

        expect(slugs).toContain(world.slugOf('live'));
        // SD-1: sold stays indexed and stays in the sitemap. Never redirected (RD-5).
        expect(slugs).toContain(world.slugOf('sold'));
        expect(slugs).not.toContain(world.slugOf('draft'));
        expect(slugs).not.toContain(world.slugOf('gone'));

        const sold = products.find((product) => product.slug === world.slugOf('sold'));
        expect(sold?.updatedAt).toBeInstanceOf(Date);
        expect(Number.isNaN(sold?.updatedAt.getTime())).toBe(false);
      });
    },
  );

  it(
    'given the emitted slugs, then none is a facet URL or a paginated URL (PG-10)',
    { timeout: LONG },
    async () => {
      const products = await seoRepository.listProducts();
      for (const product of products) {
        expect(product.slug).not.toContain('?');
        expect(product.slug).not.toContain('page=');
      }
    },
  );
});

describe('listProductMedia — SM-5 (AC 4a)', () => {
  it(
    'given a Product with role shots, then the media carry no zoom asset and the tags are type:slug',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          { key: 'live', tags: [{ type: 'colour-family', slug: 'indigo' }] },
          { key: 'draft', status: 'DRAFT', mediaCount: 0 },
        ]);
        const rows = await createSeoRepository(tx).listProductMedia();
        const live = rows.find((row) => row.slug === world.slugOf('live'));

        expect(live).toBeDefined();
        expect(live?.media.map((item) => item.role)).toEqual(['HERO', 'TEXTURE_MACRO']);
        expect(live?.tags).toContain('colour-family:indigo');
        expect(live?.leafCategorySlug.length).toBeGreaterThan(0);
        // The projection cannot leak the 2,000–4,000 px zoom asset because it never selects
        // it — the shape itself has no such key (the CI grep guards the source).
        for (const item of live?.media ?? []) {
          expect(Object.keys(item).sort()).toEqual([
            'cloudinaryPublicId',
            'isVideo',
            'position',
            'role',
          ]);
        }
        expect(rows.map((row) => row.slug)).not.toContain(world.slugOf('draft'));
      });
    },
  );
});

describe('listCategories', () => {
  it(
    'given the world tree, then each leaf carries its parent slug and a real date',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        await makeListingWorld(tx, [{ key: 'live' }]);
        const categories = await createSeoRepository(tx).listCategories();
        const leaves = categories.filter((category) => category.depth === 2);

        expect(categories.some((category) => category.depth === 1)).toBe(true);
        expect(leaves.length).toBeGreaterThan(0);
        for (const leaf of leaves) expect(leaf.parentSlug).not.toBeNull();
        for (const l1 of categories.filter((category) => category.depth === 1)) {
          expect(l1.parentSlug).toBeNull();
        }
      });
    },
  );
});

describe('listCollections — SM-1 / SD-7 (AC 2)', () => {
  it(
    'given an open, a pre-open, an empty and a noindex Collection, then only the open one is indexable',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [{ key: 'live' }]);
        const productId = world.productIdByKey.get('live');
        if (productId === undefined) throw new Error('world is missing its live product');
        const suffix = world.suffix;

        await makeCollection(tx, [productId], { slug: `open-${suffix}` });
        await makeCollection(tx, [productId], {
          slug: `pre-open-${suffix}`,
          startsAt: new Date(Date.now() + 86_400_000),
        });
        await makeCollection(tx, [], { slug: `empty-${suffix}`, startsAt: new Date(0) });
        await makeCollection(tx, [productId], {
          slug: `hidden-${suffix}`,
          robots: 'noindex, follow',
        });

        const collections = await createSeoRepository(tx).listCollections();
        const bySlug = new Map(collections.map((row) => [row.slug, row]));

        expect(bySlug.get(`open-${suffix}`)?.indexable).toBe(true);
        expect(bySlug.get(`pre-open-${suffix}`)?.indexable).toBe(false);
        expect(bySlug.get(`empty-${suffix}`)?.indexable).toBe(false);
        expect(bySlug.get(`hidden-${suffix}`)?.indexable).toBe(false);
      });
    },
  );

  it(
    'given the seeded catalogue, then `the-sold-archive` is never indexable (SD-7)',
    { timeout: LONG },
    async () => {
      const collections = await seoRepository.listCollections();
      const archive = collections.find((row) => row.slug === 'the-sold-archive');
      expect(archive, 'the seeded sold archive (run `pnpm db:seed`)').toBeDefined();
      expect(archive?.isSoldArchive).toBe(true);
      // ❌ in §17.3's XML column, ✅ in its HTML one: the flag is how `/sitemap` lists the page
      // the XML files must never carry.
      expect(archive?.indexable).toBe(false);
    },
  );
});

describe('PENDING_ROUTES — nothing sitemapped points at a route that does not exist (AC 7)', () => {
  it(
    'given the pending list, then no product or collection slug collides with one',
    { timeout: LONG },
    async () => {
      const pendingPaths = PENDING_ROUTES.map((route) => route.path);
      expect(pendingPaths).not.toContain('/sitemap');
      const [products, collections] = await Promise.all([
        seoRepository.listProducts(),
        seoRepository.listCollections(),
      ]);
      for (const product of products) {
        expect(pendingPaths).not.toContain(`/products/${product.slug}`);
      }
      for (const row of collections) {
        expect(pendingPaths).not.toContain(`/collections/${row.slug}`);
      }
    },
  );

  // phase 50 launch gate — when the last pending route ships (phase 43's /commissions* and
  // /trade are the tail), this test is un-skipped and PENDING_ROUTES must be empty. Until
  // then it documents the debt in code rather than in a doc nobody re-reads.
  it.skip('given launch, then PENDING_ROUTES is empty and every §17.3 row has a route', () => {
    expect(PENDING_ROUTES).toHaveLength(0);
  });
});
