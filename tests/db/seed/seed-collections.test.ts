import { db, pools } from '@repo/db';
import { collection, collectionMember, media, productVariant, variantPrice } from '@repo/db/schema';
import { SEED_COLLECTIONS, seedCollectionId } from '@repo/db/seed/data/collections';
import { seedCollectionHeroMediaId } from '@repo/db/seed/data/media';
import { SEED_PRODUCTS, seedProductId } from '@repo/db/seed/data/products';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runSeedScript } from './run-seed-script';

/**
 * Phase 06c AC 4 and AC 5 — against the real database, scoped to the seed's deterministic
 * Collection ids. Membership truth is re-proven from DB rows (prices via bigint comparison,
 * never the fixture data alone).
 */

const COLLECTION_IDS = SEED_COLLECTIONS.map((entry) => seedCollectionId(entry.slug));
const LOCKED_SLUGS = [
  'new-arrivals',
  'one-of-one',
  'gifts-under-3000',
  'gifts-for-a-new-home',
  'the-sold-archive',
  'made-to-order',
];

type CollectionDbRow = {
  id: string;
  slug: string;
  heroMediaId: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  robots: string;
};
type MemberDbRow = { collectionId: string; productId: string; position: number };

let collectionRows: CollectionDbRow[] = [];
let memberRows: MemberDbRow[] = [];

function membersOf(slug: string): MemberDbRow[] {
  return memberRows.filter((row) => row.collectionId === seedCollectionId(slug));
}

beforeAll(async () => {
  const result = runSeedScript('index.ts');
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);

  collectionRows = await db
    .select({
      id: collection.id,
      slug: collection.slug,
      heroMediaId: collection.heroMediaId,
      startsAt: collection.startsAt,
      endsAt: collection.endsAt,
      robots: collection.robots,
    })
    .from(collection)
    .where(and(inArray(collection.id, COLLECTION_IDS), isNull(collection.deletedAt)));

  memberRows = await db
    .select({
      collectionId: collectionMember.collectionId,
      productId: collectionMember.productId,
      position: collectionMember.position,
    })
    .from(collectionMember)
    .where(inArray(collectionMember.collectionId, COLLECTION_IDS));
}, 120_000);

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('seed collections — the six launch Collections (AC 4)', () => {
  it('given the seeded database, when the locked slugs are read, then exactly the 6 re-cut Collections exist and the two dropped wool-era slugs do not', async () => {
    expect(collectionRows.map((row) => row.slug).sort()).toEqual([...LOCKED_SLUGS].sort());

    const dropped = await db
      .select({ id: collection.id })
      .from(collection)
      .where(
        and(
          inArray(collection.slug, ['winter-wool-2026', 'the-nursery-edit']),
          isNull(collection.deletedAt),
        ),
      );
    expect(dropped).toEqual([]);
  });

  it('given each Collection, when heroMediaId is resolved, then it points at a live COLLECTION-owned HERO Media row', async () => {
    const heroIds = collectionRows.map((row) => row.heroMediaId);
    expect(heroIds.every((id) => id !== null)).toBe(true);

    const heroRows = await db
      .select({
        id: media.id,
        ownerType: media.ownerType,
        ownerId: media.ownerId,
        role: media.role,
      })
      .from(media)
      .where(
        and(
          inArray(
            media.id,
            heroIds.filter((id): id is string => id !== null),
          ),
          isNull(media.deletedAt),
        ),
      );
    expect(heroRows).toHaveLength(6);
    for (const row of collectionRows) {
      expect(row.heroMediaId).toBe(seedCollectionHeroMediaId(row.slug));
      const hero = heroRows.find((heroRow) => heroRow.id === row.heroMediaId);
      expect(hero?.ownerType).toBe('COLLECTION');
      expect(hero?.role).toBe('HERO');
      expect(hero?.ownerId).toBe(row.id);
    }
  });

  it('given each Collection, when its members are read, then there are >= 5 with contiguous position from 0 and no duplicate member', () => {
    for (const entry of SEED_COLLECTIONS) {
      const members = membersOf(entry.slug);
      expect(members.length, entry.slug).toBeGreaterThanOrEqual(5);
      const positions = members
        .map((row) => row.position)
        .sort((a, b) => a - b)
        .join(',');
      expect(positions, entry.slug).toBe(
        Array.from({ length: members.length }, (_, i) => i).join(','),
      );
      expect(new Set(members.map((row) => row.productId)).size).toBe(members.length);
    }
  });

  it('given all six Collections, when startsAt/endsAt are read, then both are null everywhere — scheduling is phase 39', () => {
    for (const row of collectionRows) {
      expect(row.startsAt, row.slug).toBeNull();
      expect(row.endsAt, row.slug).toBeNull();
    }
  });
});

describe('seed collections — membership is true (AC 5)', () => {
  it('given the-sold-archive, when its members are read, then they are exactly the 5 SOLD_ARCHIVED Products and robots is noindex, follow', () => {
    const soldIds = SEED_PRODUCTS.filter((row) => row.availabilityType === 'SOLD_ARCHIVED') //
      .map((row) => seedProductId(row.slug));
    expect(
      membersOf('the-sold-archive')
        .map((row) => row.productId)
        .sort(),
    ).toEqual([...soldIds].sort());

    expect(collectionRows.find((row) => row.slug === 'the-sold-archive')?.robots).toBe(
      'noindex, follow',
    );
    const others = collectionRows.filter((row) => row.slug !== 'the-sold-archive');
    expect(others).toHaveLength(5);
    for (const row of others) {
      expect(row.robots, row.slug).toBe('index, follow');
    }
  });

  it('given gifts-under-3000, when each member default variant INR price is read from the DB, then every one is strictly under 300000n (bigint, DM-01)', async () => {
    const memberIds = membersOf('gifts-under-3000').map((row) => row.productId);
    expect(memberIds.length).toBeGreaterThanOrEqual(5);

    const defaults = await db
      .select({ id: productVariant.id, productId: productVariant.productId })
      .from(productVariant)
      .where(
        and(
          inArray(productVariant.productId, memberIds),
          eq(productVariant.isDefault, true),
          isNull(productVariant.deletedAt),
        ),
      );
    expect(defaults).toHaveLength(memberIds.length);

    const prices = await db
      .select({ variantId: variantPrice.variantId, priceMinor: variantPrice.priceMinor })
      .from(variantPrice)
      .where(
        and(
          inArray(
            variantPrice.variantId,
            defaults.map((row) => row.id),
          ),
          eq(variantPrice.currency, 'INR'),
          isNull(variantPrice.deletedAt),
        ),
      );
    expect(prices).toHaveLength(memberIds.length);
    for (const price of prices) {
      expect(price.priceMinor < 300000n, price.variantId).toBe(true);
    }
  });

  it('given one-of-one and made-to-order, when member availability is checked, then one-of-one holds only ONE_OF_A_KIND and made-to-order exactly the five MADE_TO_ORDER', () => {
    const availabilityById = new Map(
      SEED_PRODUCTS.map((row) => [seedProductId(row.slug), row.availabilityType] as const),
    );
    for (const member of membersOf('one-of-one')) {
      expect(availabilityById.get(member.productId), member.productId).toBe('ONE_OF_A_KIND');
    }
    const mtoIds = SEED_PRODUCTS.filter((row) => row.availabilityType === 'MADE_TO_ORDER') //
      .map((row) => seedProductId(row.slug));
    expect(
      membersOf('made-to-order')
        .map((row) => row.productId)
        .sort(),
    ).toEqual([...mtoIds].sort());
  });

  it('given the DRAFT kohbar study, when all membership rows are searched, then it belongs to no Collection at all', () => {
    const draftId = seedProductId('kohbar-study-in-red-ochre');
    expect(memberRows.filter((row) => row.productId === draftId)).toEqual([]);
  });
});
