import type { AvailabilityType, ListingScope, SortKey } from './types';

/**
 * core/catalog/sort — the five PLP sort keys as data 7B's SQL consumes and as a pure
 * comparator the invariants are unit-tested on (phase 7A §2.3).
 *
 * Resolution (d): PRD §6.5.1 omits `availability` and lists `relevance`/`curated`;
 * FR-PLP-004 lists `availability`. The ruling is this closed five-key list — `relevance` is
 * search-only (phase 11), `curated` is Collections-only (phase 13); both are rejected here.
 */
export const SORT_KEYS = ['featured', 'newest', 'price-asc', 'price-desc', 'availability'] as const;

/** `null` for anything outside the closed list — the caller falls back to `featured`. */
export function parseSortKey(value: unknown): SortKey | null {
  return typeof value === 'string' && (SORT_KEYS as readonly string[]).includes(value)
    ? (value as SortKey)
    : null;
}

/** The `availability` sort's order (phase 7A §2.3): the scarce object leads; sold is last anyway. */
export const AVAILABILITY_RANK: Readonly<Record<AvailabilityType, number>> = {
  ONE_OF_A_KIND: 0,
  LIMITED_STOCK: 1,
  MADE_TO_ORDER: 2,
  PRE_ORDER: 3,
  SOLD_ARCHIVED: 4,
};

/**
 * §6.6.3: a pinned Product renders above the scored order on ITS OWN Category PLP only —
 * never globally, never on `/shop` — and pinning does not survive a non-`featured` sort.
 * This is the one pure decision; 7B and the comparator both consume it.
 */
export function pinningApplies(scope: ListingScope, sort: SortKey): boolean {
  return sort === 'featured' && (scope.kind === 'CATEGORY' || scope.kind === 'SUBCATEGORY');
}

/**
 * The order-by plan as data, for 7B to translate into SQL — never an in-memory sort of the
 * whole catalogue. Columns are logical names; 7B owns the mapping onto real columns/joins
 * (`priceMinor` is the DEFAULT variant's `VariantPrice` row in the display currency, DM-12).
 */
export type OrderByColumn =
  | 'isSold'
  | 'pinnedPosition'
  | 'featuredScore'
  | 'availabilityRank'
  | 'priceMinor'
  | 'publishedAt'
  | 'id';

export type OrderByTerm = {
  readonly column: OrderByColumn;
  readonly direction: 'asc' | 'desc';
  /** SQL NULLS placement where a column is nullable; absent means the column is NOT NULL. */
  readonly nulls?: 'first' | 'last';
};

/**
 * Every plan begins with `isSold ASC` — canon §5.2 / FR-PLP-006: SOLD_ARCHIVED sorts last
 * under EVERY key, as a stable pre-sort key. This is the guarantee; the featured score's
 * −1000 is belt-and-braces, never relied on (it cannot save `price-desc`).
 * Every plan ends with the §6.5.2 #9 tie-break: `publishedAt DESC, id ASC` — deterministic,
 * a reload shows the same page.
 */
export function orderByTerms(key: SortKey, pinning: boolean): readonly OrderByTerm[] {
  const head: OrderByTerm[] = [{ column: 'isSold', direction: 'asc' }];
  if (pinning && key === 'featured') {
    // Pinned first, in `pinnedPosition` order; unpinned (NULL) after — §6.6.3.
    head.push({ column: 'pinnedPosition', direction: 'asc', nulls: 'last' });
  }

  const byKey: Readonly<Record<SortKey, readonly OrderByTerm[]>> = {
    featured: [{ column: 'featuredScore', direction: 'desc' }],
    newest: [],
    'price-asc': [{ column: 'priceMinor', direction: 'asc' }],
    'price-desc': [{ column: 'priceMinor', direction: 'desc' }],
    availability: [{ column: 'availabilityRank', direction: 'asc' }],
  };

  return [
    ...head,
    ...byKey[key],
    // `newest` IS the tie-break's first term, so it needs no term of its own.
    { column: 'publishedAt', direction: 'desc', nulls: 'last' },
    { column: 'id', direction: 'asc' },
  ];
}

/**
 * The Collection sort keys (phase 13a §2.1; PRD §6.5.1): `curated` — Aarti's hand order,
 * `CollectionMember.position` ASC — joins the four listing keys that make sense on a curated
 * set. `featured` is deliberately absent (curated IS the editorial order on a Collection)
 * and `relevance` stays search-only.
 */
export const COLLECTION_SORT_KEYS = [
  'curated',
  'newest',
  'price-asc',
  'price-desc',
  'availability',
] as const;

export type CollectionSortKey = (typeof COLLECTION_SORT_KEYS)[number];

/** `null` for anything outside the closed list — the caller falls back to `curated`. */
export function parseCollectionSortKey(value: unknown): CollectionSortKey | null {
  return typeof value === 'string' && (COLLECTION_SORT_KEYS as readonly string[]).includes(value)
    ? (value as CollectionSortKey)
    : null;
}

/**
 * The two Collections whose DEFAULT sort is not `curated` (PRD §6.5.1 / §6.6.1). These are
 * slug constants, not a column: `Collection.membershipMode` exists in the PRD's data-model
 * prose but NOT in the shipped schema (phase 13a §1.2 #4 — every Collection is read from
 * `CollectionMember` rows; the rule engine is deferred to phase 39), so the default-sort
 * rule keys on the two fixed rule-collection slugs. Flagged for the Lead PM.
 */
export const NEW_ARRIVALS_COLLECTION_SLUG = 'new-arrivals';
export const SOLD_ARCHIVE_COLLECTION_SLUG = 'the-sold-archive';

/** §6.5.1: `curated` everywhere, except the two newest-first rule Collections. */
export function collectionDefaultSort(slug: string): CollectionSortKey {
  return slug === NEW_ARRIVALS_COLLECTION_SLUG || slug === SOLD_ARCHIVE_COLLECTION_SLUG
    ? 'newest'
    : 'curated';
}

/**
 * §6.6.1: on `the-sold-archive`, "newest" means most recently SOLD (`Product.soldAt` DESC);
 * everywhere else it is `publishedAt` DESC. A null `soldAt` (a piece sold before the site
 * existed) falls back to the `publishedAt DESC` tie-break via NULLS LAST — never a crash,
 * never a random order (phase 13a §2.1).
 */
export function collectionNewestBy(slug: string): 'publishedAt' | 'soldAt' {
  return slug === SOLD_ARCHIVE_COLLECTION_SLUG ? 'soldAt' : 'publishedAt';
}

export type CollectionOrderByColumn = OrderByColumn | 'memberPosition' | 'soldAt';

export type CollectionOrderByTerm = {
  readonly column: CollectionOrderByColumn;
  readonly direction: 'asc' | 'desc';
  readonly nulls?: 'first' | 'last';
};

/**
 * The Collection order-by plan as data (phase 13a §2.1) — the SAME `isSold ASC` pre-sort
 * head as every PLP plan (canon §5.2 / FR-PLP-006: sold last under EVERY key, `curated`
 * included — a hand-pinned sold card leading a grid would stage scarcity, NN-02), the same
 * `publishedAt DESC, id ASC` tie-break tail. `curated` is `CollectionMember.position` ASC;
 * `newest` with `newestBy: 'soldAt'` is the sold-archive's soldAt DESC with the null
 * fallback riding the tie-break.
 */
export function collectionOrderByTerms(
  key: CollectionSortKey,
  newestBy: 'publishedAt' | 'soldAt' = 'publishedAt',
): readonly CollectionOrderByTerm[] {
  const byKey: Readonly<Record<CollectionSortKey, readonly CollectionOrderByTerm[]>> = {
    curated: [{ column: 'memberPosition', direction: 'asc' }],
    // `publishedAt`-newest IS the tie-break's first term; `soldAt`-newest needs its own term.
    newest: newestBy === 'soldAt' ? [{ column: 'soldAt', direction: 'desc', nulls: 'last' }] : [],
    'price-asc': [{ column: 'priceMinor', direction: 'asc' }],
    'price-desc': [{ column: 'priceMinor', direction: 'desc' }],
    availability: [{ column: 'availabilityRank', direction: 'asc' }],
  };
  return [
    { column: 'isSold', direction: 'asc' },
    ...byKey[key],
    { column: 'publishedAt', direction: 'desc', nulls: 'last' },
    { column: 'id', direction: 'asc' },
  ];
}

/** The comparator's input — the sortable slice of a listing row, no ORM types. */
export type SortableCard = {
  readonly id: string;
  readonly availabilityType: AvailabilityType;
  readonly publishedAt: Date | null;
  readonly featuredScore: number;
  /** DM-01: minor units stay `bigint` right up to presentment. */
  readonly priceMinor: bigint;
  readonly pinnedPosition: number | null;
};

function compareBigint(a: bigint, b: bigint): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** `null` publishedAt sorts as oldest (a listing is PUBLISHED-only in practice; stay total). */
function publishedAtMs(card: SortableCard): number {
  return card.publishedAt === null ? Number.NEGATIVE_INFINITY : card.publishedAt.getTime();
}

/** The §6.5.2 #9 tie-break: `publishedAt` DESC, then `id` ASC (plain code-unit order). */
function tieBreak(a: SortableCard, b: SortableCard): number {
  const byPublished = publishedAtMs(b) - publishedAtMs(a);
  if (byPublished !== 0 && !Number.isNaN(byPublished)) return byPublished;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The pure comparator — a TOTAL order (the tie-break ends at the unique `id`), so the same
 * set sorts identically from any starting shuffle. Sold-last is applied before everything,
 * including pinning: canon §5.2 says "always", and a pinned sold card leading a grid would
 * stage scarcity (NN-02).
 */
export function compareCards(
  key: SortKey,
  pinning: boolean,
): (a: SortableCard, b: SortableCard) => number {
  return (a, b) => {
    const aSold = a.availabilityType === 'SOLD_ARCHIVED' ? 1 : 0;
    const bSold = b.availabilityType === 'SOLD_ARCHIVED' ? 1 : 0;
    if (aSold !== bSold) return aSold - bSold;

    if (pinning && key === 'featured') {
      const aPinned = a.pinnedPosition !== null;
      const bPinned = b.pinnedPosition !== null;
      if (aPinned !== bPinned) return aPinned ? -1 : 1;
      if (aPinned && bPinned && a.pinnedPosition !== b.pinnedPosition) {
        return (a.pinnedPosition ?? 0) - (b.pinnedPosition ?? 0);
      }
    }

    let byKey = 0;
    switch (key) {
      case 'featured':
        byKey = b.featuredScore - a.featuredScore;
        break;
      case 'newest':
        byKey = 0; // the tie-break's `publishedAt DESC` is exactly this sort
        break;
      case 'price-asc':
        byKey = compareBigint(a.priceMinor, b.priceMinor);
        break;
      case 'price-desc':
        byKey = compareBigint(b.priceMinor, a.priceMinor);
        break;
      case 'availability':
        byKey = AVAILABILITY_RANK[a.availabilityType] - AVAILABILITY_RANK[b.availabilityType];
        break;
    }
    if (byKey !== 0 && !Number.isNaN(byKey)) return byKey;

    return tieBreak(a, b);
  };
}
