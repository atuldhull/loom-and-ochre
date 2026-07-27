import { sql } from 'drizzle-orm';

import type { Tx } from '../../human-codes';
import { category } from '../../schema/taxonomy';
import { seedId } from '../ids';

/**
 * The locked Category tree — AMENDMENT-02 §2 (paintings-first), verbatim:
 * 3 L1 + 10 L2 = exactly 13 rows. Top level is BY TRADITION — the three painting
 * traditions the artist actually works in. The amendment supersedes canon §4.1 as seed
 * and merchandising truth.
 *
 * Three groups of slugs are RESERVED and deliberately absent (phase 06a §2.5): the OQ-10
 * future slugs (`jewellery`, `stationery`, `apparel`, `kits-and-patterns`), the five
 * retired canon-§4.1 L1 slugs (`paintings`, `wool-crafts`, `crochet`, `toys`,
 * `home-decor`) plus their nineteen L2 slugs (deferred, NOT deleted — never reassigned),
 * and the "The Studio" URL namespace. The Collections-not-Categories list (Gifting,
 * New Arrivals, Sold Archive, price cuts — canon §4.3) also stays out.
 *
 * `position` is contiguous from 0 within each sibling group, in the amendment's printed
 * order. `heroMediaId` stays null on every row — category hero imagery is not phase 06's
 * at all.
 */

type SeedCategory = {
  readonly slug: string;
  readonly title: string;
  readonly depth: 1 | 2;
  /** null for an L1 — Category carries CHECK ((depth = 1) = (parentId IS NULL)). */
  readonly parentSlug: string | null;
  readonly position: number;
};

export const SEED_CATEGORIES: readonly SeedCategory[] = [
  // ── L1 — the three traditions, AMENDMENT-02 §2 order ────────────────────────────────────
  {
    slug: 'madhubani-mithila',
    title: 'Madhubani / Mithila',
    depth: 1,
    parentSlug: null,
    position: 0,
  },
  { slug: 'gond', title: 'Gond', depth: 1, parentSlug: null, position: 1 },
  {
    slug: 'pichwai-kalamkari',
    title: 'Pichwai & Kalamkari',
    depth: 1,
    parentSlug: null,
    position: 2,
  },

  // ── L2 — the ten leaves a Product lives on (leaf-only attachment, depth exactly 2) ──────
  // Madhubani / Mithila
  {
    slug: 'mithila-tree-of-life',
    title: 'Tree of Life & Nature',
    depth: 2,
    parentSlug: 'madhubani-mithila',
    position: 0,
  },
  {
    slug: 'mithila-kohbar-ritual',
    title: 'Kohbar & Ritual',
    depth: 2,
    parentSlug: 'madhubani-mithila',
    position: 1,
  },
  {
    slug: 'mithila-figures-folklore',
    title: 'Figures & Folklore',
    depth: 2,
    parentSlug: 'madhubani-mithila',
    position: 2,
  },
  {
    slug: 'mithila-small-works',
    title: 'Small Works on Paper',
    depth: 2,
    parentSlug: 'madhubani-mithila',
    position: 3,
  },
  // Gond
  {
    slug: 'gond-birds-and-beasts',
    title: 'Birds & Beasts',
    depth: 2,
    parentSlug: 'gond',
    position: 0,
  },
  {
    slug: 'gond-trees-and-forest',
    title: 'Trees & the Forest',
    depth: 2,
    parentSlug: 'gond',
    position: 1,
  },
  {
    slug: 'gond-narrative',
    title: 'Story & Narrative',
    depth: 2,
    parentSlug: 'gond',
    position: 2,
  },
  // Pichwai & Kalamkari
  {
    slug: 'pichwai-devotional',
    title: 'Devotional Pichwai',
    depth: 2,
    parentSlug: 'pichwai-kalamkari',
    position: 0,
  },
  {
    slug: 'pichwai-lotus-and-cows',
    title: 'Lotus & Cow Motifs',
    depth: 2,
    parentSlug: 'pichwai-kalamkari',
    position: 1,
  },
  {
    slug: 'kalamkari-narrative',
    title: 'Kalamkari Narrative Cloth',
    depth: 2,
    parentSlug: 'pichwai-kalamkari',
    position: 2,
  },
];

/** The deterministic id of a seeded Category, by slug. 06b attaches Products to the leaves. */
export const seedCategoryId = (slug: string): string => seedId('category', slug);

/**
 * Plant (or re-affirm) the 13 Category rows. Idempotent: every insert is an upsert on the
 * deterministic id, so a second run changes no row count, no id, no slug (phase 06a §2.3).
 * L1s go first — fk_category_parent_id needs the parents in place.
 */
export async function seedCategories(tx: Tx): Promise<void> {
  const toRow = (row: SeedCategory) => ({
    id: seedCategoryId(row.slug),
    slug: row.slug,
    title: row.title,
    parentId: row.parentSlug === null ? null : seedCategoryId(row.parentSlug),
    depth: row.depth,
    position: row.position,
    heroMediaId: null,
  });

  // One `excluded.*` set clause serves every row of the batch.
  const reaffirm = {
    slug: sql`excluded."slug"`,
    title: sql`excluded."title"`,
    parentId: sql`excluded."parentId"`,
    depth: sql`excluded."depth"`,
    position: sql`excluded."position"`,
    heroMediaId: sql`excluded."heroMediaId"`,
  };

  const l1Rows = SEED_CATEGORIES.filter((row) => row.depth === 1).map(toRow);
  const l2Rows = SEED_CATEGORIES.filter((row) => row.depth === 2).map(toRow);

  await tx.insert(category).values(l1Rows).onConflictDoUpdate({
    target: category.id,
    set: reaffirm,
  });
  await tx.insert(category).values(l2Rows).onConflictDoUpdate({
    target: category.id,
    set: reaffirm,
  });
}
