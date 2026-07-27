import { pools } from '@repo/db';
import { createStudioRepository } from '@repo/db/repositories/studio-repo';
import { product } from '@repo/db/schema';
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { inRollbackTx, makeListingWorld } from '../helpers/listing-world';

/**
 * Phase 14d §6 — `getStudioGrids` against a REAL Postgres (no mocked DB). The §2D contract: 6
 * available Products newest-first, 4 SOLD_ARCHIVED Products newest-by-`soldAt`, the honest counts
 * the numbers strip may show (AC-ART-02), and the L1 Category links DERIVED from the available grid
 * (AC-ART-01). A soft-deleted or DRAFT Product appears in NEITHER list (DM-04 / the PLP visibility
 * rule).
 *
 * NOTE on the phase's "6 / 4 / 3": the 3 recent Journal Posts are SANITY content (DM-10 — words live
 * in the CMS, and there is no Journal Post table in Postgres), so they are NOT part of this
 * repository and cannot be asserted here. The page reads them through the existing content port and
 * the already-tested pure selector (`selectJournalTeaser`, phase 13c). "One read" in §2D is the one
 * PRODUCT query, which this file proves.
 *
 * HOW THIS STAYS DETERMINISTIC WITHOUT TOUCHING A ROW IT DOES NOT OWN — and it must, because
 * `getStudioGrids` deliberately has NO scope: it reads the whole visible catalogue, so the seeded
 * catalogue is always in the result set beside the world.
 *  - ORDERING: the world's Products are published in the FUTURE (`publishedDaysAgo` negative), which
 *    makes them strictly the newest rows in the catalogue, so they deterministically occupy the six
 *    available slots. The repository filters on `status`, never on `publishedAt`, so a future date
 *    is simply the newest date. The sold rows get future `soldAt` values for the same reason —
 *    written only to rows this transaction just inserted.
 *  - COUNTS: asserted as DELTAS, by reading `getStudioGrids` once BEFORE the world exists and once
 *    after, inside the same rolled-back transaction.
 *
 * An earlier draft instead hid the catalogue with `UPDATE "Product" SET status='DRAFT'`. That takes
 * row locks on EVERY Product for the life of the transaction and DEADLOCKED the parallel suite
 * against the other db specs (postgres 40P01, seen live) — the same lock-order hazard
 * `helpers/listing-world.ts` documents at length. Do not reintroduce a catalogue-wide write here:
 * this spec touches only rows it created.
 */

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

/** Give this world's SOLD rows distinct, strictly-newest `soldAt` values (own rows only). */
async function stampSoldAt(
  tx: Parameters<typeof makeListingWorld>[0],
  ids: readonly string[],
): Promise<void> {
  for (const [offset, id] of ids.entries()) {
    // Newest first: index 0 is furthest in the future.
    await tx
      .update(product)
      .set({ soldAt: sql`now() + ((${String(ids.length - offset)}) || ' days')::interval` })
      .where(eq(product.id, id));
  }
}

describe('getStudioGrids (phase 14d §2D) — the one live studio read', () => {
  it('given 8 available + 6 sold Products, then it returns exactly 6 available (newest first) and 4 sold', async () => {
    await inRollbackTx(async (tx) => {
      const repository = createStudioRepository(tx);
      const before = await repository.getStudioGrids('INR');

      const world = await makeListingWorld(tx, [
        // Eight available, published in the future so they are strictly the newest in the
        // catalogue — and deliberately out of order so "newest first" is a real assertion.
        { key: 'av-5', publishedDaysAgo: -5 },
        { key: 'av-1', publishedDaysAgo: -9 },
        { key: 'av-8', publishedDaysAgo: -2 },
        { key: 'av-2', publishedDaysAgo: -8 },
        { key: 'av-7', publishedDaysAgo: -3 },
        { key: 'av-3', publishedDaysAgo: -7 },
        { key: 'av-6', publishedDaysAgo: -4 },
        { key: 'av-4', publishedDaysAgo: -6 },
        // Six sold.
        { key: 'sold-1', availabilityType: 'SOLD_ARCHIVED' },
        { key: 'sold-2', availabilityType: 'SOLD_ARCHIVED' },
        { key: 'sold-3', availabilityType: 'SOLD_ARCHIVED' },
        { key: 'sold-4', availabilityType: 'SOLD_ARCHIVED' },
        { key: 'sold-5', availabilityType: 'SOLD_ARCHIVED' },
        { key: 'sold-6', availabilityType: 'SOLD_ARCHIVED' },
      ]);

      const soldIds = ['sold-1', 'sold-2', 'sold-3', 'sold-4', 'sold-5', 'sold-6'].map((key) => {
        const id = world.productIdByKey.get(key);
        if (id === undefined) throw new Error(`fixture ${key} missing`);
        return id;
      });
      await stampSoldAt(tx, soldIds);

      const grids = await repository.getStudioGrids('INR');

      // The two LIMITs, exactly (§2D).
      expect(grids.available).toHaveLength(6);
      expect(grids.sold).toHaveLength(4);

      // Newest first: the six most recently published are this world's, in order.
      expect(grids.available.map((card) => card.title)).toEqual([
        'World piece av-1',
        'World piece av-2',
        'World piece av-3',
        'World piece av-4',
        'World piece av-5',
        'World piece av-6',
      ]);
      // The sold strip is newest-by-soldAt, and every card carries the sold treatment.
      expect(grids.sold.map((card) => card.title)).toEqual([
        'World piece sold-1',
        'World piece sold-2',
        'World piece sold-3',
        'World piece sold-4',
      ]);
      expect(grids.sold.every((card) => card.isSold)).toBe(true);
      expect(grids.available.every((card) => !card.isSold)).toBe(true);

      // AC-ART-02: the counts are the WHOLE visible catalogue, not the six/four shown — real
      // figures the numbers strip may state. Asserted as deltas (see the header).
      expect(grids.availableCount).toBe(before.availableCount + 8);
      expect(grids.soldCount).toBe(before.soldCount + 6);

      // DM-01: the price crossed as a formatted STRING (no Money, no bigint over the boundary).
      expect(typeof grids.available[0]?.price).toBe('string');
      expect(grids.available[0]?.price).toContain('₹');
    });
  });

  it('given a soft-deleted Product, then it appears in NEITHER list and in NEITHER count (DM-04)', async () => {
    await inRollbackTx(async (tx) => {
      const repository = createStudioRepository(tx);
      const before = await repository.getStudioGrids('INR');

      const world = await makeListingWorld(tx, [
        { key: 'alive', publishedDaysAgo: -9 },
        { key: 'gone', publishedDaysAgo: -8, softDeleted: true },
        { key: 'sold-alive', availabilityType: 'SOLD_ARCHIVED' },
        { key: 'sold-gone', availabilityType: 'SOLD_ARCHIVED', softDeleted: true },
      ]);
      const soldAlive = world.productIdByKey.get('sold-alive');
      if (soldAlive === undefined) throw new Error('fixture sold-alive missing');
      await stampSoldAt(tx, [soldAlive]);

      const grids = await repository.getStudioGrids('INR');
      const titles = [...grids.available, ...grids.sold].map((card) => card.title);

      expect(titles).toContain('World piece alive');
      expect(titles).toContain('World piece sold-alive');
      expect(titles).not.toContain('World piece gone');
      expect(titles).not.toContain('World piece sold-gone');
      // The counts exclude it too — a soft-deleted piece is not a number we may state.
      expect(grids.availableCount).toBe(before.availableCount + 1);
      expect(grids.soldCount).toBe(before.soldCount + 1);
    });
  });

  it('given a DRAFT Product, then it appears in neither list (the PLP visibility rule)', async () => {
    await inRollbackTx(async (tx) => {
      const repository = createStudioRepository(tx);
      const before = await repository.getStudioGrids('INR');

      await makeListingWorld(tx, [
        { key: 'published', publishedDaysAgo: -9 },
        { key: 'draft', publishedDaysAgo: -8, status: 'DRAFT' },
      ]);

      const grids = await repository.getStudioGrids('INR');
      expect(grids.available[0]?.title).toBe('World piece published');
      expect(grids.available.map((card) => card.title)).not.toContain('World piece draft');
      expect(grids.availableCount).toBe(before.availableCount + 1);
    });
  });

  it('given only sold Products, then they add nothing to the available list or its count (AC-ART-04)', async () => {
    await inRollbackTx(async (tx) => {
      const repository = createStudioRepository(tx);
      const before = await repository.getStudioGrids('INR');

      const world = await makeListingWorld(tx, [
        { key: 'sold-only-1', availabilityType: 'SOLD_ARCHIVED' },
        { key: 'sold-only-2', availabilityType: 'SOLD_ARCHIVED' },
      ]);
      await stampSoldAt(tx, [
        world.productIdByKey.get('sold-only-1') ?? '',
        world.productIdByKey.get('sold-only-2') ?? '',
      ]);

      const grids = await repository.getStudioGrids('INR');
      // Nothing sold ever reaches the available list — the page's AC-ART-04 empty state is driven
      // by exactly this: an empty `available` REPLACES the grid, never renders an empty one.
      expect(grids.availableCount).toBe(before.availableCount);
      expect(grids.available.map((card) => card.title)).not.toContain('World piece sold-only-1');
      // The sold strip still fills — the page never looks abandoned.
      expect(grids.sold.map((card) => card.title).slice(0, 2)).toEqual([
        'World piece sold-only-1',
        'World piece sold-only-2',
      ]);
      expect(grids.soldCount).toBe(before.soldCount + 2);
    });
  });

  it('given available Products across two traditions, then the L1 Category links are derived from the grid, deduped (AC-ART-01)', async () => {
    await inRollbackTx(async (tx) => {
      const repository = createStudioRepository(tx);
      // Six future-published Products fill EVERY available slot, so the derived Category links are
      // exactly this world's traditions — leaves A and B share one L1, leaf C has its own.
      await makeListingWorld(tx, [
        { key: 'trad-a1', publishedDaysAgo: -9, leaf: 'A' },
        { key: 'trad-a2', publishedDaysAgo: -8, leaf: 'A' },
        { key: 'trad-b1', publishedDaysAgo: -7, leaf: 'B' },
        { key: 'trad-b2', publishedDaysAgo: -6, leaf: 'B' },
        { key: 'trad-c1', publishedDaysAgo: -5, leaf: 'C' },
        { key: 'trad-c2', publishedDaysAgo: -4, leaf: 'C' },
      ]);

      const grids = await repository.getStudioGrids('INR');
      expect(grids.available).toHaveLength(6);
      // Two L1s, not three and not six: leaves A and B collapse to their shared parent (deduped),
      // in first-appearance order of the grid.
      expect(grids.categoryLinks.map((link) => link.label)).toEqual([
        'World Tradition',
        'World Tradition B',
      ]);
      expect(grids.categoryLinks[0]?.slug).toMatch(/^world-tradition-/);
      expect(grids.categoryLinks[1]?.slug).toMatch(/^world-tradition-b-/);
    });
  });

  it('given no world at all, then the read still returns well-formed lists and never throws', async () => {
    await inRollbackTx(async (tx) => {
      const grids = await createStudioRepository(tx).getStudioGrids('INR');
      expect(Array.isArray(grids.available)).toBe(true);
      expect(Array.isArray(grids.sold)).toBe(true);
      expect(grids.available.length).toBeLessThanOrEqual(6);
      expect(grids.sold.length).toBeLessThanOrEqual(4);
      expect(grids.availableCount).toBeGreaterThanOrEqual(0);
      expect(grids.soldCount).toBeGreaterThanOrEqual(0);
    });
  });
});
