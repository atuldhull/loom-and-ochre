/**
 * The Category tree — AMENDMENT-02 §2 (paintings-first, ratified 2026-07-15), which
 * supersedes canon §4.1 / PRD §6.2 on catalogue taxonomy. LOCKED.
 *
 * Three L1 traditions, ten L2 leaves. Hard-coded and frozen on purpose: there is no database
 * in this layer, and the tree is ratified taxonomy, not content. It becomes a DB read in
 * phase 7 — at which point this constant is the fixture the DB is seeded from and tested
 * against, not a second source (db/seed/data/categories.ts seeds the same 13 rows).
 *
 * The reserved slugs appear NOWHERE — not here, not in the nav, not in the sitemap; the IA
 * survives a re-activation but no promise is made. Reserved (never reassign): OQ-10's
 * `jewellery`, `stationery`, `apparel`, `kits-and-patterns`, plus the five retired canon-§4.1
 * L1s (`paintings`, `wool-crafts`, `crochet`, `toys`, `home-decor`) and their nineteen
 * retired leaves (AMENDMENT-02 §2/§4).
 */

export type L2 = { readonly label: string; readonly slug: string };
export type L1 = {
  readonly label: string;
  readonly slug: string;
  readonly children: readonly L2[];
};

export const CATEGORY_TREE: readonly L1[] = Object.freeze([
  Object.freeze({
    label: 'Madhubani / Mithila',
    slug: 'madhubani-mithila',
    children: Object.freeze([
      Object.freeze({ label: 'Tree of Life & Nature', slug: 'mithila-tree-of-life' }),
      Object.freeze({ label: 'Kohbar & Ritual', slug: 'mithila-kohbar-ritual' }),
      Object.freeze({ label: 'Figures & Folklore', slug: 'mithila-figures-folklore' }),
      Object.freeze({ label: 'Small Works on Paper', slug: 'mithila-small-works' }),
    ]),
  }),
  Object.freeze({
    label: 'Gond',
    slug: 'gond',
    children: Object.freeze([
      Object.freeze({ label: 'Birds & Beasts', slug: 'gond-birds-and-beasts' }),
      Object.freeze({ label: 'Trees & the Forest', slug: 'gond-trees-and-forest' }),
      Object.freeze({ label: 'Story & Narrative', slug: 'gond-narrative' }),
    ]),
  }),
  Object.freeze({
    // The slug keeps its launch name (URLs, redirects); the studio paints Pichwai, not Kalamkari.
    label: 'Pichwai',
    slug: 'pichwai-kalamkari',
    children: Object.freeze([
      Object.freeze({ label: 'Devotional Pichwai', slug: 'pichwai-devotional' }),
      Object.freeze({ label: 'Lotus & Cow Motifs', slug: 'pichwai-lotus-and-cows' }),
    ]),
  }),
  Object.freeze({
    label: 'Contemporary',
    slug: 'contemporary',
    children: Object.freeze([Object.freeze({ label: 'Portraits', slug: 'contemporary-portraits' })]),
  }),
]);

/** `/shop/madhubani-mithila` */
export const categoryHref = (l1: L1): string => `/shop/${l1.slug}`;

/** `/shop/madhubani-mithila/mithila-tree-of-life` */
export const leafHref = (l1: L1, l2: L2): string => `/shop/${l1.slug}/${l2.slug}`;
