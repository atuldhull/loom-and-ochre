import { db, pools } from '@repo/db';
import { availabilityType, category, tag } from '@repo/db/schema';
import { SEED_CATEGORIES, seedCategoryId } from '@repo/db/seed/data/categories';
import { DERIVED_TAG_TYPES, SEED_TAGS, seedTagId } from '@repo/db/seed/data/tags';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runSeedScript } from './run-seed-script';

/**
 * Phase 06a AC 4 + AC 5 (as amended by AMENDMENT-02 §2/§3 — paintings-first), in full,
 * against the real database. Counts are scoped to the amendment slug sets / deterministic
 * seed ids, never to bare table totals: other test files run uuid-suffixed fixture
 * Categories in parallel against the same database, and `uq_category_slug` /
 * `uq_tag_type_slug` guarantee no fixture can ever hold an amendment slug.
 */

// Slugs that must NOT be Categories: the OQ-10 future lines, "The Studio", and the five
// retired canon-§4.1 L1s plus their nineteen leaves (AMENDMENT-02 §2 — deferred, NOT
// deleted; reserved forever, never reassigned).
const RESERVED_SLUGS = [
  'jewellery',
  'stationery',
  'apparel',
  'kits-and-patterns',
  'the-studio',
  'paintings',
  'wool-crafts',
  'crochet',
  'toys',
  'home-decor',
  'canvas-paintings',
  'works-on-paper',
  'miniatures',
  'framed-art',
  'hand-knits',
  'woven-wall-art',
  'felted-objects',
  'yarn-and-swatches',
  'crochet-homeware',
  'crochet-accessories',
  'crochet-decor',
  'amigurumi-toys',
  'soft-toys',
  'keepsake-dolls',
  'rattles-and-first-toys',
  'wall-decor',
  'tabletop',
  'cushions-and-throws',
  'ornaments-and-hangings',
];

// The locked tree, AMENDMENT-02 §2 verbatim — pinned here independently of the data
// module so a drive-by edit to db/seed/data/categories.ts cannot pass unnoticed.
const AMENDMENT_TREE: Record<string, string[]> = {
  'madhubani-mithila': [
    'mithila-tree-of-life',
    'mithila-kohbar-ritual',
    'mithila-figures-folklore',
    'mithila-small-works',
  ],
  gond: ['gond-birds-and-beasts', 'gond-trees-and-forest', 'gond-narrative'],
  'pichwai-kalamkari': ['pichwai-devotional', 'pichwai-lotus-and-cows', 'kalamkari-narrative'],
};

beforeAll(() => {
  // The seed is idempotent, so planting it here is safe whatever ran before.
  const result = runSeedScript('index.ts');
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
}, 120_000);

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('the Category tree (AC 4 — AMENDMENT-02 §2)', () => {
  it('given a seeded database, when the 13 amendment slugs are read, then every row matches the amendment exactly — depth, parent wiring, position, null heroMediaId', async () => {
    const amendmentSlugs = SEED_CATEGORIES.map((row) => row.slug);
    const rows = await db
      .select({
        id: category.id,
        slug: category.slug,
        parentId: category.parentId,
        depth: category.depth,
        position: category.position,
        heroMediaId: category.heroMediaId,
      })
      .from(category)
      .where(and(inArray(category.slug, amendmentSlugs), isNull(category.deletedAt)));

    // Exactly 13 rows: 3 L1 + 10 L2, ids deterministic (NFR-OPS-006).
    expect(rows).toHaveLength(13);
    expect(rows.filter((row) => row.depth === 1)).toHaveLength(3);
    expect(rows.filter((row) => row.depth === 2)).toHaveLength(10);

    const bySlug = new Map(rows.map((row) => [row.slug, row]));
    for (const expected of SEED_CATEGORIES) {
      const actual = bySlug.get(expected.slug);
      expect(actual, expected.slug).toBeDefined();
      if (actual === undefined) throw new Error('unreachable');
      expect(actual.id).toBe(seedCategoryId(expected.slug));
      expect(actual.depth).toBe(expected.depth);
      expect(actual.position).toBe(expected.position);
      // Category hero imagery is not phase 06's at all.
      expect(actual.heroMediaId).toBeNull();
      // Every L1 is parentless; every L2 hangs off its L1 (CHECK (depth=1)=(parentId IS NULL)).
      expect(actual.parentId).toBe(
        expected.parentSlug === null ? null : seedCategoryId(expected.parentSlug),
      );
    }
  });

  it('given AMENDMENT-02 §2, when the data module is compared with the printed tree, then the slugs, parents and sibling positions match verbatim', () => {
    // The three L1s, in printed order, positions contiguous from 0.
    const l1s = SEED_CATEGORIES.filter((row) => row.depth === 1);
    expect(l1s.map((row) => row.slug)).toEqual(Object.keys(AMENDMENT_TREE));
    expect(l1s.map((row) => row.position)).toEqual([0, 1, 2]);

    // Each L2 group, in printed order under its own L1, positions contiguous from 0.
    for (const [l1Slug, leafSlugs] of Object.entries(AMENDMENT_TREE)) {
      const leaves = SEED_CATEGORIES.filter((row) => row.depth === 2 && row.parentSlug === l1Slug);
      expect(leaves.map((row) => row.slug)).toEqual(leafSlugs);
      expect(leaves.map((row) => row.position)).toEqual(leafSlugs.map((_, index) => index));
    }
    expect(SEED_CATEGORIES).toHaveLength(13);
  });

  it('given the reserved slugs — OQ-10, "The Studio" and the five retired L1s with their old leaves — when looked up, then no such Category exists', async () => {
    const rows = await db
      .select({ slug: category.slug })
      .from(category)
      .where(and(inArray(category.slug, RESERVED_SLUGS), isNull(category.deletedAt)));
    expect(rows).toEqual([]);
  });

  it('given the Collections-not-Categories list, when looked up as Category slugs, then none exists', async () => {
    // Canon §4.3 (unchanged by AMENDMENT-02): Gifting, New Arrivals, Under 3,000,
    // Sold Archive, Sale are Collections, never Categories.
    const collectionsNotCategories = [
      'gifting',
      'new-arrivals',
      'under-3000',
      'sold-archive',
      'sale',
    ];
    const rows = await db
      .select({ slug: category.slug })
      .from(category)
      .where(and(inArray(category.slug, collectionsNotCategories), isNull(category.deletedAt)));
    expect(rows).toEqual([]);
  });
});

describe('the Tag vocabulary (AC 5 — AMENDMENT-02 §3)', () => {
  it('given a seeded database, when the 62 deterministic tag ids are read, then every type count and every isDerived flag matches the amendment', async () => {
    const tagIds = SEED_TAGS.map((row) => seedTagId(row.type, row.slug));
    const rows = await db
      .select({
        id: tag.id,
        type: tag.type,
        slug: tag.slug,
        label: tag.label,
        isDerived: tag.isDerived,
      })
      .from(tag)
      .where(and(inArray(tag.id, tagIds), isNull(tag.deletedAt)));

    expect(rows).toHaveLength(62);
    const countByType = new Map<string, number>();
    for (const row of rows) {
      countByType.set(row.type, (countByType.get(row.type) ?? 0) + 1);
    }
    expect(countByType.get('material')).toBe(9);
    expect(countByType.get('technique')).toBe(8);
    expect(countByType.get('colour-family')).toBe(10);
    expect(countByType.get('room')).toBe(7);
    expect(countByType.get('occasion')).toBe(7);
    expect(countByType.get('size-class')).toBe(5);
    expect(countByType.get('price-band')).toBe(6);
    expect(countByType.get('availability-type')).toBe(5);
    expect(countByType.get('care')).toBe(5);

    // Derived (never hand-set) exactly for price-band and availability-type; false elsewhere.
    for (const row of rows) {
      expect(row.isDerived, `${row.type}:${row.slug}`).toBe(DERIVED_TAG_TYPES.includes(row.type));
    }
    // Real UI labels, never empty.
    expect(rows.every((row) => row.label.length > 0)).toBe(true);
  });

  it('given TSG-03, when care:not-suitable-under-3 is looked up, then it does not exist as any live row', async () => {
    const rows = await db
      .select({ id: tag.id })
      .from(tag)
      .where(
        and(eq(tag.type, 'care'), eq(tag.slug, 'not-suitable-under-3'), isNull(tag.deletedAt)),
      );
    expect(rows).toEqual([]);
  });

  it('given AMENDMENT-02 §4, when the wool/toy-era tag slugs are looked up, then none survives as a live row', async () => {
    // The deferred lines take their vocabulary with them (amendment §4 — "Tags for
    // deferred lines"). Scoped to slug+liveness: no fixture can hold these (uq_tag_type_slug
    // races are impossible — parallel fixture tags are uuid-suffixed).
    const woolToyEraSlugs = [
      'merino-wool',
      'alpaca',
      'acrylic-yarn',
      'hand-knitted',
      'crocheted',
      'needle-felted',
      'wet-felted',
      'amigurumi',
      'macrame',
      'nursery',
      'new-baby',
      'hand-wash-only',
      'not-suitable-under-3',
    ];
    const rows = await db
      .select({ slug: tag.slug })
      .from(tag)
      .where(and(inArray(tag.slug, woolToyEraSlugs), isNull(tag.deletedAt)));
    expect(rows).toEqual([]);
  });

  it('given the five availability-type tags, when compared with the AvailabilityType enum, then the slugs correspond exactly', async () => {
    // Scoped to the seed's deterministic ids: catalogue-constraints.test.ts transiently
    // inserts a fixture tag of every type in parallel, so a bare type filter would race it.
    const seededAvailabilityIds = SEED_TAGS.filter((row) => row.type === 'availability-type').map(
      (row) => seedTagId(row.type, row.slug),
    );
    const rows = await db
      .select({ slug: tag.slug })
      .from(tag)
      .where(and(inArray(tag.id, seededAvailabilityIds), isNull(tag.deletedAt)));

    const enumAsSlugs = availabilityType.enumValues
      .map((value) => value.toLowerCase().replace(/_/g, '-'))
      .sort();
    expect(rows.map((row) => row.slug).sort()).toEqual(enumAsSlugs);
  });

  it('given the six price-band tags, when read, then the amendment band slugs are all present and derived', async () => {
    const seededPriceBandIds = SEED_TAGS.filter((row) => row.type === 'price-band').map((row) =>
      seedTagId(row.type, row.slug),
    );
    const rows = await db
      .select({ slug: tag.slug, isDerived: tag.isDerived })
      .from(tag)
      .where(and(inArray(tag.id, seededPriceBandIds), isNull(tag.deletedAt)));

    // Re-cut for the folk-art spread (AMENDMENT-02 §3).
    expect(rows.map((row) => row.slug).sort()).toEqual(
      ['under-3000', '3000-7500', '7500-15000', '15000-30000', '30000-60000', 'above-60000'].sort(),
    );
    expect(rows.every((row) => row.isDerived)).toBe(true);
  });
});
