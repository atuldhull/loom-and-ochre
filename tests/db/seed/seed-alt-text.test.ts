import { db, pools } from '@repo/db';
import { media } from '@repo/db/schema';
import { SEED_COLLECTIONS, seedCollectionId } from '@repo/db/seed/data/collections';
import { buildSeedMediaRows } from '@repo/db/seed/data/media';
import { SEED_PRODUCTS, seedProductId } from '@repo/db/seed/data/products';
import { and, inArray, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runSeedScript } from './run-seed-script';

/**
 * Phase 06c AC 3 (NN-03, _context.md §6.5) and AC 2 — against the real database, scoped to
 * the seed's deterministic Media ids (parallel test files plant their own fixture rows, so
 * bare table totals are never assertable inside the suite; `pnpm db:verify-seed` on a fresh
 * reset is the bare-total check).
 */

const EXPECTED_ROWS = buildSeedMediaRows();
const MEDIA_IDS = EXPECTED_ROWS.map((row) => row.id);
const ALL_ROLES = [
  'HERO',
  'IN_ROOM_AT_SCALE',
  'IN_HAND_ON_BODY',
  'TEXTURE_MACRO',
  'REVERSE_EDGES_SIGNATURE',
  'MAKERS_MARK',
  'PROCESS',
  'PACKAGING',
] as const;

type SeedMediaDbRow = {
  id: string;
  ownerType: string;
  ownerId: string;
  role: string;
  altText: string;
  width: number;
  height: number;
  dominantHex: string | null;
  cloudinaryPublicId: string;
  zoomAssetPublicId: string | null;
  position: number;
  isVideo: boolean;
  videoDurationSec: number | null;
};

let rows: SeedMediaDbRow[] = [];
let byOwner: Map<string, SeedMediaDbRow[]> = new Map();

beforeAll(async () => {
  // The seed is idempotent, so planting it here is safe whatever ran before.
  const result = runSeedScript('index.ts');
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);

  rows = await db
    .select({
      id: media.id,
      ownerType: media.ownerType,
      ownerId: media.ownerId,
      role: media.role,
      altText: media.altText,
      width: media.width,
      height: media.height,
      dominantHex: media.dominantHex,
      cloudinaryPublicId: media.cloudinaryPublicId,
      zoomAssetPublicId: media.zoomAssetPublicId,
      position: media.position,
      isVideo: media.isVideo,
      videoDurationSec: media.videoDurationSec,
    })
    .from(media)
    .where(and(inArray(media.id, MEDIA_IDS), isNull(media.deletedAt)));

  byOwner = new Map();
  for (const row of rows) {
    const list = byOwner.get(row.ownerId) ?? [];
    list.push(row);
    byOwner.set(row.ownerId, list);
  }
}, 120_000);

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('seed media — the 8-shot recipe (AC 2)', () => {
  it('given the seeded catalogue, when the seed Media ids are read, then every row exists with ownerType PRODUCT or COLLECTION and no other', () => {
    expect(rows).toHaveLength(EXPECTED_ROWS.length);
    expect(rows.filter((row) => row.ownerType !== 'PRODUCT' && row.ownerType !== 'COLLECTION')) //
      .toEqual([]);
    expect(rows.filter((row) => row.ownerType === 'COLLECTION')).toHaveLength(6);
  });

  it('given the recipe, when PRODUCT owners are counted per role, then all eight roles appear on at least 6 Products', () => {
    for (const role of ALL_ROLES) {
      const owners = new Set(
        rows
          .filter((row) => row.ownerType === 'PRODUCT' && row.role === role) //
          .map((row) => row.ownerId),
      );
      expect(owners.size, role).toBeGreaterThanOrEqual(6);
    }
  });

  it('given the published catalogue, when each Product is checked, then every PUBLISHED Product has a HERO and >= 2 Media, and the DRAFT kohbar study has exactly 0', () => {
    for (const fixture of SEED_PRODUCTS) {
      const owned = byOwner.get(seedProductId(fixture.slug)) ?? [];
      if (fixture.status === 'PUBLISHED') {
        expect(
          owned.some((row) => row.role === 'HERO'),
          `${fixture.slug} needs a HERO`,
        ).toBe(true);
        expect(owned.length, `${fixture.slug} needs >= 2 Media`).toBeGreaterThanOrEqual(2);
        expect(
          owned.some((row) => row.role === 'TEXTURE_MACRO'),
          `${fixture.slug} needs a TEXTURE_MACRO (the card hover)`,
        ).toBe(true);
      } else {
        // The publish-refusal fixture: zero Media rows, deliberately (PRD §20.8.4).
        expect(fixture.slug).toBe('kohbar-study-in-red-ochre');
        expect(owned).toEqual([]);
      }
    }
  });

  it('given every owner, when positions are read, then position is contiguous from 0 per owner', () => {
    for (const [ownerId, owned] of byOwner) {
      const positions = owned
        .map((row) => row.position)
        .sort((a, b) => a - b)
        .join(',');
      const contiguous = Array.from({ length: owned.length }, (_, i) => i).join(',');
      expect(positions, ownerId).toBe(contiguous);
    }
  });

  it('given every row, when the asset fields are read, then isVideo is false and cloudinaryPublicId, zoomAssetPublicId, width, height and dominantHex are all set', () => {
    for (const row of rows) {
      expect(row.isVideo).toBe(false);
      expect(row.videoDurationSec).toBeNull();
      expect(row.cloudinaryPublicId.length).toBeGreaterThan(0);
      expect(row.zoomAssetPublicId).not.toBeNull();
      expect(row.dominantHex).not.toBeNull();
      expect(row.width).toBeGreaterThan(0);
      expect(row.height).toBeGreaterThan(0);
    }
  });
});

describe('seed alt text — NN-03 (AC 3)', () => {
  it('given every Media row, when the altText is read, then none is empty or shorter than 10 trimmed characters', () => {
    expect(rows.filter((row) => row.altText.trim().length < 10)).toEqual([]);
  });

  it('given every Media row, when the altText is compared to its OWNER title (scoped by ownerType), then none matches', () => {
    const productTitleById = new Map(
      SEED_PRODUCTS.map((fixture) => [seedProductId(fixture.slug), fixture.title] as const),
    );
    const collectionTitleById = new Map(
      SEED_COLLECTIONS.map((entry) => [seedCollectionId(entry.slug), entry.title] as const),
    );
    for (const row of rows) {
      const title =
        row.ownerType === 'PRODUCT'
          ? productTitleById.get(row.ownerId)
          : collectionTitleById.get(row.ownerId);
      expect(title, row.id).toBeDefined();
      expect(row.altText, row.id).not.toBe(title);
    }
  });

  it('given each owner, when its alt texts are collected, then no sentence repeats within the owner', () => {
    for (const [ownerId, owned] of byOwner) {
      const texts = owned.map((row) => row.altText);
      expect(new Set(texts).size, ownerId).toBe(texts.length);
    }
  });
});
