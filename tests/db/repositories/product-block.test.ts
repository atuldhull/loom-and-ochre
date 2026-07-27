import { pools } from '@repo/db';
import { findProductBlocks } from '@repo/db/repositories/product-block';
import { afterAll, describe, expect, it } from 'vitest';

import { inRollbackTx, makeListingWorld } from '../helpers/listing-world';

/** The `Executor` `findProductBlocks` accepts (anything with drizzle's `execute`). */
type Executor = Parameters<typeof findProductBlocks>[2];

/**
 * Phase 14c §6 — `findProductBlocks` against a REAL Postgres (no mocked DB). The §2B contract:
 * ONE query for N ids (AC 5); a sold Piece reads `isSold`, `soldOn` and STILL a price; a Product
 * with no `VariantPrice` row in the display currency is `UNAVAILABLE` (never a converted price, AC
 * 6); a soft-deleted / unpublished / missing / malformed id is `UNAVAILABLE`, never a throw (AC 3 /
 * constraint 3). The repository runs on the world's rolled-back transaction (the `Executor` seam),
 * so the spec is parallel-safe and leaves no rows behind.
 */

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('findProductBlocks (phase 14c §2B) — one live batch read', () => {
  it('given a sold Piece, then isSold, soldOn and the price all read live (AC 2, §6)', async () => {
    await inRollbackTx(async (tx) => {
      const soldBefore = Date.now();
      const world = await makeListingWorld(tx, [
        { key: 'sold-no-3', availabilityType: 'SOLD_ARCHIVED', priceMinor: 1_150_000n },
      ]);
      const id = world.productIdByKey.get('sold-no-3');
      if (id === undefined) throw new Error('fixture product missing');

      const blocks = await findProductBlocks([id], 'INR', tx);
      const projection = blocks.get(id);
      expect(projection?.kind).toBe('LIVE');
      if (projection === undefined || projection.kind !== 'LIVE') return;

      expect(projection.card.isSold).toBe(true);
      // The live price is STILL returned on a sold piece — hiding it reads as evasive (canon §5.2).
      expect(projection.card.price).toContain('₹');
      expect(projection.card.badge).toBe('Sold');
      // soldOn is the recorded sale instant (set to ~now by the world builder).
      expect(projection.soldOn).not.toBeNull();
      expect(projection.soldOn?.getTime()).toBeGreaterThanOrEqual(soldBefore - 60_000);
      expect(projection.soldOn?.getTime()).toBeLessThanOrEqual(Date.now() + 60_000);
    });
  });

  it('given 5 productIds, then EXACTLY ONE query is issued (AC 5)', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeListingWorld(tx, [
        { key: 'b1' },
        { key: 'b2' },
        { key: 'b3' },
        { key: 'b4' },
        { key: 'b5' },
      ]);
      const ids = ['b1', 'b2', 'b3', 'b4', 'b5'].map((key) => {
        const id = world.productIdByKey.get(key);
        if (id === undefined) throw new Error(`fixture ${key} missing`);
        return id;
      });

      // A thin spy over the world's transaction that counts execute() round trips.
      let queryCount = 0;
      const spy = {
        execute: (query: Parameters<typeof tx.execute>[0]) => {
          queryCount += 1;
          return tx.execute(query);
        },
      } as unknown as Executor;

      const blocks = await findProductBlocks(ids, 'INR', spy);
      expect(queryCount).toBe(1);
      expect(ids.every((id) => blocks.get(id)?.kind === 'LIVE')).toBe(true);
    });
  });

  it('given no VariantPrice row in the display currency, then UNAVAILABLE — never a converted price (AC 6)', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeListingWorld(tx, [{ key: 'unpriced', unpriced: true }]);
      const id = world.productIdByKey.get('unpriced');
      if (id === undefined) throw new Error('fixture product missing');

      const blocks = await findProductBlocks([id], 'INR', tx);
      expect(blocks.get(id)).toEqual({ kind: 'UNAVAILABLE', productId: id });
    });
  });

  it('given a soft-deleted or unpublished Product, then UNAVAILABLE (AC 3)', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeListingWorld(tx, [
        { key: 'gone', softDeleted: true },
        { key: 'draft', status: 'DRAFT' },
      ]);
      const goneId = world.productIdByKey.get('gone');
      const draftId = world.productIdByKey.get('draft');
      if (goneId === undefined || draftId === undefined) throw new Error('fixture missing');

      const blocks = await findProductBlocks([goneId, draftId], 'INR', tx);
      expect(blocks.get(goneId)?.kind).toBe('UNAVAILABLE');
      expect(blocks.get(draftId)?.kind).toBe('UNAVAILABLE');
    });
  });

  it('given a malformed or missing id, then UNAVAILABLE and never a throw (constraint 3)', async () => {
    await inRollbackTx(async (tx) => {
      const malformed = 'not-a-uuid';
      const missing = '0197a2ce-0000-7000-8000-00000000dead';
      const blocks = await findProductBlocks([malformed, missing], 'INR', tx);
      expect(blocks.get(malformed)).toEqual({ kind: 'UNAVAILABLE', productId: malformed });
      expect(blocks.get(missing)).toEqual({ kind: 'UNAVAILABLE', productId: missing });
    });
  });

  it('given no ids, then no query is issued and the Map is empty', async () => {
    await inRollbackTx(async (tx) => {
      let queryCount = 0;
      const spy = {
        execute: (query: Parameters<typeof tx.execute>[0]) => {
          queryCount += 1;
          return tx.execute(query);
        },
      } as unknown as Executor;
      const blocks = await findProductBlocks([], 'INR', spy);
      expect(queryCount).toBe(0);
      expect(blocks.size).toBe(0);
    });
  });
});
