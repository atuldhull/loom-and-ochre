import { sql } from 'drizzle-orm';

import type { Tx } from '../../human-codes';
import { collection, collectionMember } from '../../schema/taxonomy';
import { seedId } from '../ids';
import { SEED_PRODUCTS, defaultInrPrice, seedProductId } from './products';
import type { SeedProduct } from './products';
import { SEED_COLLECTION_HEROES, seedCollectionHeroMediaId } from './media';

/**
 * The six launch Collections — phase 06c §2.3, AMENDMENT-02 §2 (the re-cut locked set:
 * `winter-wool-2026` and `the-nursery-edit` are DROPPED — both name deferred lines).
 * Editorial, hand-ordered, non-exclusive (canon §4.3). The ≤60-word editorial intro lives
 * in Sanity (phase 12), NOT here. `startsAt`/`endsAt` stay null on all six — scheduling a
 * Collection is phase 39's, and a date here would make the seed clock-dependent.
 *
 * Membership is TRUE, not decorative — validated in code at seed time, never eyeballed:
 * `gifts-under-3000` is COMPUTED from the default variant's INR price; `the-sold-archive`
 * is exactly the five SOLD_ARCHIVED paintings and carries `noindex, follow` (canon §4.3 —
 * the collection page is noindexed, the member PDPs stay indexed); the DRAFT
 * `kohbar-study-in-red-ochre` belongs to NO Collection at all.
 */

export type SeedCollection = {
  readonly slug: string;
  readonly title: string;
  /** Featured on the storefront's collection modules — a merchandising pick, owner-editable. */
  readonly isFeatured: boolean;
  readonly robots: string;
  readonly seoTitle: string;
  readonly seoDescription: string;
  /** Hand-sorted — position is the array index, contiguous from 0. */
  readonly memberSlugs: readonly string[];
};

export const seedCollectionId = (slug: string): string => seedId('collection', slug);

// The rupee sign below is LITERAL UTF-8, exactly like db/seed/data/tags.ts (repo trap #5:
// verify the bytes after touching this line — editing tools have mangled such glyphs).
const RUPEE = '₹';

export const SEED_COLLECTIONS: readonly SeedCollection[] = [
  {
    slug: 'new-arrivals',
    title: 'New Arrivals',
    isFeatured: true,
    robots: 'index, follow',
    seoTitle: 'New Arrivals — Original Folk Paintings from the Studio',
    seoDescription:
      'The newest paintings and prints to leave the studio table: Madhubani, Gond, Pichwai and Kalamkari work, photographed honestly and priced plainly.',
    // The six most recently published fixtures, newest first (publishedDaysAgo 8…13).
    memberSlugs: [
      'evening-aarti-with-lotus-garlands',
      'marigold-border-study',
      'two-fish-for-good-luck',
      'little-peacock-in-godna-dots',
      'sparrow-pair-on-handmade-paper',
      'gond-night-sky-giclee-run',
    ],
  },
  {
    slug: 'one-of-one',
    title: 'One of One',
    isFeatured: true,
    robots: 'index, follow',
    seoTitle: 'One of One — Paintings That Exist Exactly Once',
    seoDescription:
      'Original paintings that exist exactly once, each with its own photographs, its honest flaw and a signed Certificate of Authenticity.',
    // Hand-picked originals only — no numbered giclée member, though those are also
    // ONE_OF_A_KIND: a print of twelve merchandised as "one of one" would read as a lie.
    memberSlugs: [
      'the-tree-of-life-at-first-light',
      'srinathji-at-sharad-purnima',
      'peacock-in-the-flame-tree',
      'kohbar-for-a-wedding-morning',
      'the-mahua-tree-at-night',
      'the-churning-of-the-ocean',
      'lotus-pond-in-monsoon',
      'song-of-the-seven-brothers',
      'fish-bride-procession',
      'evening-aarti-with-lotus-garlands',
    ],
  },
  {
    slug: 'gifts-under-3000',
    title: `Gifts Under ${RUPEE}3,000`,
    isFeatured: true,
    robots: 'index, follow',
    seoTitle: `Gifts Under ${RUPEE}3,000 — Small Original Works`,
    seoDescription: `Small paintings and prints under ${RUPEE}3,000: ink sparrows, paired fish, godna studies and little giclée runs, sized for gifting.`,
    // COMPUTED membership: every PUBLISHED fixture whose default variant's INR price is
    // strictly under 300000n, and nothing else — asserted in seedCollections below.
    memberSlugs: [
      'sparrow-pair-on-handmade-paper',
      'little-peacock-in-godna-dots',
      'two-fish-for-good-luck',
      'festival-elephants-giclee-run',
      'a-small-godna-study-to-order',
      'marigold-border-study',
    ],
  },
  {
    slug: 'gifts-for-a-new-home',
    title: 'Gifts for a New Home',
    isFeatured: false,
    robots: 'index, follow',
    seoTitle: 'Gifts for a New Home — Paintings for a Housewarming',
    seoDescription:
      'Paintings chosen for a housewarming: trees of life, paired fish for the doorway and herds coming home, in sizes for a first bare wall.',
    // Every member carries the housewarming occasion tag and is still available to buy —
    // asserted below.
    memberSlugs: [
      'the-tree-of-life-at-first-light',
      'two-fish-for-good-luck',
      'the-herd-comes-home',
      'lotus-pond-in-monsoon',
      'roots-that-hold-the-river',
      'gond-birds-giclee-run',
      'kalamkari-panel-giclee-run',
    ],
  },
  {
    slug: 'the-sold-archive',
    title: 'The Sold Archive',
    isFeatured: false,
    // Canon §4.3: the collection page is noindexed; the sold member PDPs stay indexed.
    robots: 'noindex, follow',
    seoTitle: 'The Sold Archive',
    seoDescription:
      'Paintings that have found their homes. Each stays on record with its photographs, its story and its certificate — and each can begin a commission conversation.',
    // Exactly the five SOLD_ARCHIVED paintings, most recently sold first — asserted below.
    memberSlugs: [
      'tree-of-life-giclee-no-3',
      'hanuman-carries-the-mountain',
      'srinathji-with-the-morning-cows',
      'raja-salhesh-in-procession',
      'the-first-forest',
    ],
  },
  {
    slug: 'made-to-order',
    title: 'Made to Order',
    isFeatured: false,
    robots: 'index, follow',
    seoTitle: 'Made to Order — Paintings Made After You Ask',
    seoDescription:
      'Repeatable formats painted after you ask: Kohbar sheets, Gond birds, godna studies, lotus pichwais and kalamkari panels, each with an honest lead time.',
    // Exactly the five MADE_TO_ORDER fixtures — asserted below.
    memberSlugs: [
      'a-kohbar-painted-to-order',
      'a-gond-bird-in-a-fixed-format',
      'a-small-godna-study-to-order',
      'a-lotus-pichwai-to-order',
      'a-kalamkari-panel-to-order',
    ],
  },
];

const UNDER_3000_MINOR = 300000n; // strictly-under boundary, bigint only (DM-01)

function slugSet(products: readonly SeedProduct[]): string {
  return products
    .map((fixture) => fixture.slug)
    .sort()
    .join(',');
}

/**
 * Validate that every Collection's membership is TRUE (phase 06c §2.3) — throws loudly at
 * seed time so a drifted fixture can never seed a decorative membership.
 */
function validateCollections(): void {
  const productBySlug = new Map(SEED_PRODUCTS.map((fixture) => [fixture.slug, fixture] as const));
  const heroSlugs = new Set(SEED_COLLECTION_HEROES.map((hero) => hero.collectionSlug));
  const draft = SEED_PRODUCTS.find((fixture) => fixture.status === 'DRAFT');

  for (const entry of SEED_COLLECTIONS) {
    if (!heroSlugs.has(entry.slug)) {
      throw new Error(`seed collections: ${entry.slug} has no COLLECTION hero Media`);
    }
    if (entry.memberSlugs.length < 5) {
      throw new Error(`seed collections: ${entry.slug} has fewer than 5 members`);
    }
    if (new Set(entry.memberSlugs).size !== entry.memberSlugs.length) {
      throw new Error(`seed collections: ${entry.slug} repeats a member`);
    }
    for (const memberSlug of entry.memberSlugs) {
      const fixture = productBySlug.get(memberSlug);
      if (fixture === undefined) {
        throw new Error(`seed collections: ${entry.slug} names unknown product ${memberSlug}`);
      }
      if (fixture.status !== 'PUBLISHED') {
        throw new Error(`seed collections: ${entry.slug} merchandises non-PUBLISHED ${memberSlug}`);
      }
    }
    // NN-03 adjacency: a hero altText must never be the Collection's own title.
    const hero = SEED_COLLECTION_HEROES.find((row) => row.collectionSlug === entry.slug);
    if (hero !== undefined && hero.altText === entry.title) {
      throw new Error(`seed collections: ${entry.slug} hero altText equals its title`);
    }
    if (draft !== undefined && entry.memberSlugs.includes(draft.slug)) {
      throw new Error(`seed collections: the DRAFT ${draft.slug} must belong to no Collection`);
    }
  }

  const bySlug = new Map(SEED_COLLECTIONS.map((entry) => [entry.slug, entry] as const));
  const members = (slug: string): readonly string[] => bySlug.get(slug)?.memberSlugs ?? [];

  // gifts-under-3000 — computed, never eyeballed: exactly the PUBLISHED fixtures whose
  // DEFAULT variant's INR price is strictly under 300000n.
  const qualifying = SEED_PRODUCTS.filter(
    (fixture) =>
      fixture.status === 'PUBLISHED' && defaultInrPrice(fixture).priceMinor < UNDER_3000_MINOR,
  );
  if ([...members('gifts-under-3000')].sort().join(',') !== slugSet(qualifying)) {
    throw new Error('seed collections: gifts-under-3000 does not match the computed price set');
  }

  // the-sold-archive — exactly the five SOLD_ARCHIVED paintings.
  const sold = SEED_PRODUCTS.filter((fixture) => fixture.availabilityType === 'SOLD_ARCHIVED');
  if ([...members('the-sold-archive')].sort().join(',') !== slugSet(sold)) {
    throw new Error('seed collections: the-sold-archive does not match the SOLD_ARCHIVED set');
  }

  // one-of-one — only ONE_OF_A_KIND members (curated subset, so no set equality).
  for (const memberSlug of members('one-of-one')) {
    if (productBySlug.get(memberSlug)?.availabilityType !== 'ONE_OF_A_KIND') {
      throw new Error(`seed collections: one-of-one member ${memberSlug} is not ONE_OF_A_KIND`);
    }
  }

  // made-to-order — exactly the five MADE_TO_ORDER fixtures.
  const madeToOrder = SEED_PRODUCTS.filter(
    (fixture) => fixture.availabilityType === 'MADE_TO_ORDER',
  );
  if ([...members('made-to-order')].sort().join(',') !== slugSet(madeToOrder)) {
    throw new Error('seed collections: made-to-order does not match the MADE_TO_ORDER set');
  }

  // gifts-for-a-new-home — every member carries the housewarming occasion tag and is not
  // SOLD_ARCHIVED (a gift Collection must be buyable).
  for (const memberSlug of members('gifts-for-a-new-home')) {
    const fixture = productBySlug.get(memberSlug);
    if (fixture === undefined || !fixture.tags.occasion.includes('housewarming')) {
      throw new Error(`seed collections: ${memberSlug} is not a housewarming fixture`);
    }
    if (fixture.availabilityType === 'SOLD_ARCHIVED') {
      throw new Error(`seed collections: gifts-for-a-new-home merchandises sold ${memberSlug}`);
    }
  }
}

/**
 * Plant (or re-affirm) the six launch Collections and their hand-sorted members.
 * Idempotent: Collections upsert on the deterministic id; CollectionMember upserts on its
 * (collectionId, productId) pk re-affirming only `position` — a second seed run creates no
 * duplicate members (AC 1). Runs AFTER seedMedia: `heroMediaId` references the hero rows.
 */
export async function seedCollections(tx: Tx): Promise<void> {
  validateCollections();

  const collectionRows = SEED_COLLECTIONS.map((entry) => ({
    id: seedCollectionId(entry.slug),
    slug: entry.slug,
    title: entry.title,
    heroMediaId: seedCollectionHeroMediaId(entry.slug),
    startsAt: null, // scheduling is phase 39's — a date here would make the seed clock-dependent
    endsAt: null,
    isFeatured: entry.isFeatured,
    robots: entry.robots,
    seoTitle: entry.seoTitle,
    seoDescription: entry.seoDescription,
  }));
  await tx
    .insert(collection)
    .values(collectionRows)
    .onConflictDoUpdate({
      target: collection.id,
      set: {
        slug: sql`excluded."slug"`,
        title: sql`excluded."title"`,
        heroMediaId: sql`excluded."heroMediaId"`,
        startsAt: sql`excluded."startsAt"`,
        endsAt: sql`excluded."endsAt"`,
        isFeatured: sql`excluded."isFeatured"`,
        robots: sql`excluded."robots"`,
        seoTitle: sql`excluded."seoTitle"`,
        seoDescription: sql`excluded."seoDescription"`,
      },
    });

  const memberRows = SEED_COLLECTIONS.flatMap((entry) =>
    entry.memberSlugs.map((memberSlug, index) => ({
      collectionId: seedCollectionId(entry.slug),
      productId: seedProductId(memberSlug),
      position: index, // hand-sorted, contiguous from 0
    })),
  );
  await tx
    .insert(collectionMember)
    .values(memberRows)
    .onConflictDoUpdate({
      target: [collectionMember.collectionId, collectionMember.productId],
      set: { position: sql`excluded."position"` },
    });
}
