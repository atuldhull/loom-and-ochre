import type { Media, MediaRole } from '../catalog/types';

/**
 * core/media/roles — the gallery's ordering and colour-criticality rules. Framework-free
 * (canon §8: no React, no Next, no ORM type, no vendor SDK).
 *
 * `MediaItem` is the domain media object the phase-4 repository already returns — it IS
 * `core/catalog`'s `Media` (canon §8.2 entity 9). One type, aliased here so `core/media`
 * consumers never reach into catalog internals; do not fork a second media shape.
 */
export type MediaItem = Media;

/**
 * The locked 8-shot recipe (canon §8.2 #9). The display order IS the role order — the PDP
 * gallery, the filmstrip and every media list render in this sequence, then by `position`.
 */
export const MEDIA_ROLE_ORDER = [
  'HERO',
  'IN_ROOM_AT_SCALE',
  'IN_HAND_ON_BODY',
  'TEXTURE_MACRO',
  'REVERSE_EDGES_SIGNATURE',
  'MAKERS_MARK',
  'PROCESS',
  'PACKAGING',
] as const satisfies readonly MediaRole[];

/**
 * Rank lookup for the sort. `satisfies Record<MediaRole, number>` makes a drift between
 * this table and the closed `MediaRole` union a compile error — a role missing from the
 * order could otherwise sort silently wrong.
 */
const ROLE_RANK = {
  HERO: 0,
  IN_ROOM_AT_SCALE: 1,
  IN_HAND_ON_BODY: 2,
  TEXTURE_MACRO: 3,
  REVERSE_EDGES_SIGNATURE: 4,
  MAKERS_MARK: 5,
  PROCESS: 6,
  PACKAGING: 7,
} as const satisfies Record<MediaRole, number>;

/**
 * Gallery order: role order first (`HERO` → `PACKAGING`), then `position` ascending within
 * a role (PRD §7.2). Pure — returns a new array, never mutates the input. Generic so a full
 * `MediaItem[]` (or any narrower projection carrying `role` + `position`) keeps its type.
 */
export function sortMediaForGallery<T extends Pick<MediaItem, 'role' | 'position'>>(
  media: readonly T[],
): T[] {
  return [...media].sort((a, b) => {
    const byRole = ROLE_RANK[a.role] - ROLE_RANK[b.role];
    if (byRole !== 0) return byRole;
    return a.position - b.position;
  });
}

/** PRD §18.3.4: the three roles where compression artifacts read as defects on the object. */
export const COLOUR_CRITICAL_ROLES: readonly MediaRole[] = [
  'HERO',
  'TEXTURE_MACRO',
  'REVERSE_EDGES_SIGNATURE',
];

/**
 * PRD §18.3.4: "the Product's leaf Category is under Paintings" — the LEAF slug, never a
 * path, never the L1 parent (a Product has exactly one leaf Category, canon §4).
 *
 * Two generations of the tree live here deliberately:
 *  - the four PRD §18.3.4 slugs are the locked rule text (pre-AMENDMENT-02 Paintings
 *    leaves; those slugs are on the reserved-never-reassign list, so keeping them can
 *    never fire on a non-painting);
 *  - AMENDMENT-02 §2 made the launch catalogue all paintings, so every live leaf in the
 *    painting-first tree qualifies — dropping the live tree would make this branch dead
 *    code and quietly under-serve the exact images the rule exists for.
 */
export const COLOUR_CRITICAL_LEAF_CATEGORY_SLUGS: readonly string[] = [
  // PRD §18.3.4, verbatim (retired tree — reserved slugs, kept as locked rule text).
  'canvas-paintings',
  'works-on-paper',
  'miniatures',
  'framed-art',
  // AMENDMENT-02 §2 — the live painting-first leaves (all ten are paintings).
  'mithila-tree-of-life',
  'mithila-kohbar-ritual',
  'mithila-figures-folklore',
  'mithila-small-works',
  'gond-birds-and-beasts',
  'gond-trees-and-forest',
  'gond-narrative',
  'pichwai-devotional',
  'pichwai-lotus-and-cows',
  'kalamkari-narrative',
];

/**
 * PRD §18.3.4: natural dye + the gradient-and-saturation-heavy colour families. Tags are
 * exact `type:value` strings from the closed vocabulary (canon §4) — never substring-match
 * ("indigo" would fire on a Product merely TITLED "Indigo Fields No. 7").
 *
 * `material:natural-dye` is the PRD's own string; the seeded AMENDMENT-02 vocabulary spells
 * the concept `technique:natural-dyeing` — both are matched so the rule holds across the
 * rule text and the live data. `colour-family:rust` / `colour-family:plum` are in the PRD
 * rule but not in the seeded vocabulary today; kept as locked rule text (they can never
 * false-fire — the vocabulary is closed).
 */
export const COLOUR_CRITICAL_TAGS: readonly string[] = [
  'material:natural-dye',
  'technique:natural-dyeing',
  'colour-family:ochre',
  'colour-family:indigo',
  'colour-family:terracotta',
  'colour-family:rust',
  'colour-family:plum',
];

/**
 * The locked §18.3.4 colour-critical rule: true when ANY of role / painting leaf Category /
 * dye-family Tag holds. The Cloudinary loader reads this to pick `q_90:444` over `q_85`
 * (canon §7.6).
 */
export function isColourCritical(
  m: Pick<MediaItem, 'role'>,
  p: { readonly leafCategorySlug: string; readonly tags: readonly string[] },
): boolean {
  if (COLOUR_CRITICAL_ROLES.includes(m.role)) return true;
  if (COLOUR_CRITICAL_LEAF_CATEGORY_SLUGS.includes(p.leafCategorySlug)) return true;
  return p.tags.some((tag) => COLOUR_CRITICAL_TAGS.includes(tag));
}
