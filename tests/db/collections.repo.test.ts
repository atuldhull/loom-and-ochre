import { money, newId } from '@repo/core';
import type { CollectionRepository } from '@repo/core';
import { pools } from '@repo/db';
import { createCollectionsRepository } from '@repo/db/repositories/collections';
import { collection, collectionMember, media, product } from '@repo/db/schema';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';

import type { Tx } from '@repo/db/human-codes';

import { inRollbackTx, makeListingWorld } from './helpers/listing-world';
import type { WorldProductSpec } from './helpers/listing-world';

/**
 * Phase 13a — the CollectionRepository, proven against the real database (phase file §6:
 * real Postgres, no mocks). Worlds are built inside a rolled-back transaction
 * (`inRollbackTx` + `makeListingWorld`, the 7B harness) and the repository under test runs
 * on the SAME transaction through the `Executor` seam (`createCollectionsRepository(tx)`).
 *
 * What is pinned here: curated = `CollectionMember.position` ASC; SOLD_ARCHIVED last under
 * EVERY key including `price-asc` (canon §5.2 / FR-PLP-006 — the sold ₹900 behind the live
 * ₹40,000); the sold-archive's `newest` = `soldAt` DESC with the logged `publishedAt`
 * fallback on null; DRAFT / soft-deleted members invisible; true counts and a `bigint`
 * `Money` from-price that EXCLUDES (never converts) a member unpriced in the presentment
 * currency (D1); one deterministic featured row with two featured in the DB.
 */

const LONG = 120_000;

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

/** A Collection over world products, inserted in the SAME rolled-back tx as the world. */
async function makeCollectionWorld(
  tx: Tx,
  specs: readonly WorldProductSpec[],
  memberKeysInPositionOrder: readonly string[],
  options?: { isFeatured?: boolean; startsAt?: Date | null },
): Promise<{
  world: Awaited<ReturnType<typeof makeListingWorld>>;
  collectionId: string;
  repo: CollectionRepository;
  slug: string;
}> {
  const world = await makeListingWorld(tx, specs);
  const collectionId = newId();
  const slug = `world-collection-${world.suffix}`;
  await tx.insert(collection).values({
    id: collectionId,
    slug,
    title: 'World Collection',
    isFeatured: options?.isFeatured ?? false,
    robots: 'index, follow',
    startsAt: options?.startsAt ?? null,
  });
  await tx.insert(collectionMember).values(
    memberKeysInPositionOrder.map((key, index) => {
      const productId = world.productIdByKey.get(key);
      if (productId === undefined) throw new Error(`no world product for key ${key}`);
      return { collectionId, productId, position: index };
    }),
  );
  return { world, collectionId, repo: createCollectionsRepository(tx), slug };
}

describe('listCollectionMembers — order (§2.1, AC 1/5)', () => {
  it(
    'given a hand order, when read curated, then position ASC holds EXCEPT sold members sort last — and price-asc keeps a sold cheap piece behind a live expensive one',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const { world, collectionId, repo } = await makeCollectionWorld(
          tx,
          [
            // Hand order puts the SOLD piece FIRST — sold-last must beat the hand order.
            { key: 'sold-cheap', availabilityType: 'SOLD_ARCHIVED', priceMinor: 90000n },
            { key: 'live-expensive', priceMinor: 4000000n },
            { key: 'live-mid', priceMinor: 500000n },
            { key: 'live-cheap', priceMinor: 120000n },
          ],
          ['sold-cheap', 'live-expensive', 'live-mid', 'live-cheap'],
        );

        const curated = await repo.listCollectionMembers(collectionId, {
          sort: 'curated',
          currency: 'INR',
        });
        expect(curated.map((card) => card.slug)).toEqual([
          world.slugOf('live-expensive'),
          world.slugOf('live-mid'),
          world.slugOf('live-cheap'),
          world.slugOf('sold-cheap'), // last, despite position 0 (canon §5.2)
        ]);

        // FR-PLP-006's own AC: sold ₹900 behind live ₹40,000 under price-asc.
        const priceAsc = await repo.listCollectionMembers(collectionId, {
          sort: 'price-asc',
          currency: 'INR',
        });
        expect(priceAsc.map((card) => card.slug)).toEqual([
          world.slugOf('live-cheap'),
          world.slugOf('live-mid'),
          world.slugOf('live-expensive'),
          world.slugOf('sold-cheap'),
        ]);
        expect(priceAsc[priceAsc.length - 1]?.isSold).toBe(true);

        // Sold last under the remaining keys too (AC 5: EVERY key).
        for (const sort of ['newest', 'price-desc', 'availability'] as const) {
          const cards = await repo.listCollectionMembers(collectionId, { sort, currency: 'INR' });
          expect(cards[cards.length - 1]?.slug).toBe(world.slugOf('sold-cheap'));
        }

        // UX-020: away from curated and back restores the exact hand order.
        const curatedAgain = await repo.listCollectionMembers(collectionId, {
          sort: 'curated',
          currency: 'INR',
        });
        expect(curatedAgain.map((card) => card.slug)).toEqual(curated.map((card) => card.slug));
      });
    },
  );

  it(
    'given the sold-archive reading, when sorted newest by soldAt, then soldAt DESC leads and a null soldAt falls back to publishedAt DESC with a log, never a crash',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const { world, collectionId, repo } = await makeCollectionWorld(
          tx,
          [
            { key: 'sold-old', availabilityType: 'SOLD_ARCHIVED', publishedDaysAgo: 30 },
            { key: 'sold-new', availabilityType: 'SOLD_ARCHIVED', publishedDaysAgo: 20 },
            { key: 'sold-null-late', availabilityType: 'SOLD_ARCHIVED', publishedDaysAgo: 5 },
            { key: 'sold-null-early', availabilityType: 'SOLD_ARCHIVED', publishedDaysAgo: 15 },
          ],
          ['sold-old', 'sold-new', 'sold-null-late', 'sold-null-early'],
        );

        const day = 86_400_000;
        await tx
          .update(product)
          .set({ soldAt: new Date(Date.now() - 10 * day) })
          .where(eq(product.id, world.productIdByKey.get('sold-old') ?? ''));
        await tx
          .update(product)
          .set({ soldAt: new Date(Date.now() - 2 * day) })
          .where(eq(product.id, world.productIdByKey.get('sold-new') ?? ''));
        // The two pre-site sales: soldAt NULL (the 06d posture — deliberate and honest).
        for (const key of ['sold-null-late', 'sold-null-early']) {
          await tx
            .update(product)
            .set({ soldAt: null })
            .where(eq(product.id, world.productIdByKey.get(key) ?? ''));
        }

        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
          const cards = await repo.listCollectionMembers(collectionId, {
            sort: 'newest',
            currency: 'INR',
            newestBy: 'soldAt',
          });
          // soldAt DESC first; the null-soldAt pair follows, newest publishedAt first.
          expect(cards.map((card) => card.slug)).toEqual([
            world.slugOf('sold-new'),
            world.slugOf('sold-old'),
            world.slugOf('sold-null-late'),
            world.slugOf('sold-null-early'),
          ]);
          // The gap is logged (the Sentry seam), naming the fallback — never thrown.
          expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('no soldAt'));
        } finally {
          errorSpy.mockRestore();
        }
      });
    },
  );

  it(
    'given DRAFT, SCHEDULED and soft-deleted members, when listed, then none appears on any sort (§2.1 visibility)',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const { world, collectionId, repo } = await makeCollectionWorld(
          tx,
          [
            { key: 'live' },
            { key: 'draft', status: 'DRAFT' },
            { key: 'scheduled', status: 'SCHEDULED' },
            { key: 'deleted', softDeleted: true },
          ],
          ['live', 'draft', 'scheduled', 'deleted'],
        );
        const cards = await repo.listCollectionMembers(collectionId, {
          sort: 'curated',
          currency: 'INR',
        });
        expect(cards.map((card) => card.slug)).toEqual([world.slugOf('live')]);
      });
    },
  );
});

describe('getCollectionBySlug (the ONE implementation, moved from phase 4d — AC 7)', () => {
  it(
    'given a live Collection with a hero Media row, then the detail carries the Collection domain shape and the hero with its own alt text; a soft-deleted Collection is null (DM-04)',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const { world, collectionId, repo, slug } = await makeCollectionWorld(
          tx,
          [{ key: 'only' }],
          ['only'],
        );
        const heroId = newId();
        await tx.insert(media).values({
          id: heroId,
          cloudinaryPublicId: `test/collection-${world.suffix}/hero`,
          ownerType: 'COLLECTION',
          ownerId: collectionId,
          role: 'HERO',
          altText: 'A test collection hero: three paintings leaning against a limewashed wall.',
          width: 2400,
          height: 1200,
          position: 0,
          isVideo: false,
        });
        await tx
          .update(collection)
          .set({ heroMediaId: heroId })
          .where(eq(collection.id, collectionId));

        const detail = await repo.getCollectionBySlug(slug);
        expect(detail).not.toBeNull();
        if (detail === null) throw new Error('unreachable');
        // The exact domain key set — the 4d posture: no row field leaks.
        expect(Object.keys(detail.collection).sort()).toEqual([
          'endsAt',
          'heroMediaId',
          'id',
          'isFeatured',
          'robots',
          'seoDescription',
          'seoTitle',
          'slug',
          'startsAt',
          'title',
        ]);
        expect(detail.collection.slug).toBe(slug);
        expect(detail.collection.startsAt).toBeNull();
        expect(detail.heroMedia?.altText).toContain('limewashed wall');
        expect(detail.heroMedia?.width).toBe(2400);

        // Soft-deleted ⇒ null, never a ghost.
        await tx
          .update(collection)
          .set({ deletedAt: new Date(), deleteReason: '13a test soft-delete' })
          .where(eq(collection.id, collectionId));
        expect(await repo.getCollectionBySlug(slug)).toBeNull();
      });
    },
  );

  it(
    'given startsAt/endsAt set, then they surface as Dates (the §2.4 scheduling states read them)',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const startsAt = new Date('2026-08-14T13:30:00Z'); // 19:00 IST
        const { collectionId, repo, slug } = await makeCollectionWorld(
          tx,
          [{ key: 'only' }],
          ['only'],
          { startsAt },
        );
        await tx
          .update(collection)
          .set({ endsAt: new Date('2026-12-15T00:00:00Z') })
          .where(eq(collection.id, collectionId));
        const detail = await repo.getCollectionBySlug(slug);
        expect(detail?.collection.startsAt?.getTime()).toBe(startsAt.getTime());
        expect(detail?.collection.endsAt?.toISOString()).toBe('2026-12-15T00:00:00.000Z');
      });
    },
  );
});

describe('getCollectionCounts (§2.1 — true numbers, DM-01/DM-10, D1)', () => {
  it(
    'given sold and live members, then memberCount counts both, availableCount excludes SOLD_ARCHIVED, and fromPrice is the bigint minimum over AVAILABLE members only',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const { collectionId, repo } = await makeCollectionWorld(
          tx,
          [
            // The sold piece is the CHEAPEST — it must NOT set the from-price.
            { key: 'sold-cheapest', availabilityType: 'SOLD_ARCHIVED', priceMinor: 50000n },
            { key: 'live-a', priceMinor: 180000n },
            { key: 'live-b', priceMinor: 750000n },
            { key: 'draft-cheaper', status: 'DRAFT', priceMinor: 10000n }, // invisible
          ],
          ['sold-cheapest', 'live-a', 'live-b', 'draft-cheaper'],
        );
        const counts = await repo.getCollectionCounts(collectionId, 'INR');
        expect(counts.memberCount).toBe(3); // sold counts as a piece; the DRAFT never does
        expect(counts.availableCount).toBe(2);
        expect(counts.fromPrice).toEqual(money(180000n, 'INR'));
        expect(typeof counts.fromPrice?.minor).toBe('bigint'); // DM-01, never a number
      });
    },
  );

  it(
    'given a presentment currency a member has no VariantPrice row in, then that member is EXCLUDED from fromPrice — never FX-converted (D1, CURRENCY_UNPRICED semantics)',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const { collectionId, repo } = await makeCollectionWorld(
          tx,
          [
            // INR ₹1,000 but NO USD row — under USD it must drop out, not convert.
            { key: 'inr-only', priceMinor: 100000n },
            { key: 'priced-usd', priceMinor: 900000n, extraCurrencies: [['USD', 12500n]] },
          ],
          ['inr-only', 'priced-usd'],
        );
        const usd = await repo.getCollectionCounts(collectionId, 'USD');
        expect(usd.memberCount).toBe(2);
        expect(usd.availableCount).toBe(2);
        expect(usd.fromPrice).toEqual(money(12500n, 'USD'));

        // And a Collection whose only members are unpriced in the currency ⇒ null, omitted.
        const { collectionId: bareId, repo: bareRepo } = await (async () => {
          const bare = newId();
          await tx.insert(collection).values({
            id: bare,
            slug: `world-collection-bare-${newId()}`,
            title: 'Bare',
            isFeatured: false,
            robots: 'index, follow',
          });
          return { collectionId: bare, repo: createCollectionsRepository(tx) };
        })();
        const empty = await bareRepo.getCollectionCounts(bareId, 'USD');
        expect(empty).toEqual({ memberCount: 0, availableCount: 0, fromPrice: null });
      });
    },
  );
});

describe('getFeaturedCollection (§2.1 — one deterministic row, AC 8)', () => {
  it(
    'given TWO featured Collections, then the later startsAt wins and repeated calls return the same row',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const repo = createCollectionsRepository(tx);
        const older = newId();
        const newer = newId();
        await tx.insert(collection).values([
          {
            id: older,
            slug: `featured-older-${older}`,
            title: 'Featured older',
            isFeatured: true,
            robots: 'index, follow',
            startsAt: new Date('2026-06-01T00:00:00Z'),
          },
          {
            id: newer,
            slug: `featured-newer-${newer}`,
            title: 'Featured newer',
            isFeatured: true,
            robots: 'index, follow',
            startsAt: new Date('2026-07-01T00:00:00Z'),
          },
        ]);
        const firstPick = await repo.getFeaturedCollection();
        expect(firstPick?.id).toBe(newer);
        const secondPick = await repo.getFeaturedCollection();
        expect(secondPick?.id).toBe(newer); // the same row on every call, for every visitor
      });
    },
  );
});

describe('listMemberL1CategorySlugs (§2.3 — the related-Categories row)', () => {
  it(
    'returns the DISTINCT L1 slugs of the visible members only — a DRAFT member adds no Category',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const { world, collectionId, repo } = await makeCollectionWorld(
          tx,
          [
            { key: 'a', leaf: 'A' },
            { key: 'b', leaf: 'B' }, // same L1 as A — deduped
            { key: 'c', leaf: 'C' }, // the second tradition
            { key: 'd-draft', leaf: 'C', status: 'DRAFT' },
          ],
          ['a', 'b', 'c', 'd-draft'],
        );
        const slugs = await repo.listMemberL1CategorySlugs(collectionId);
        expect([...slugs].sort()).toEqual(
          [`world-tradition-${world.suffix}`, `world-tradition-b-${world.suffix}`].sort(),
        );
      });
    },
  );
});
