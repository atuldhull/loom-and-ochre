import type { Currency, Money } from '../money';
import type { PdpView } from './pdp-view';
import type { CollectionSortKey } from './sort';
import type {
  CatalogProduct,
  CategoryNode,
  CategoryTileMedia,
  Collection,
  CollectionCounts,
  CollectionDetail,
  HomeSpotlight,
  InventorySnapshot,
  ListingQuery,
  ListingResult,
  Media,
  MediaOwnerType,
  Piece,
  ProductCardView,
  Redirect,
  Tag,
} from './types';

/**
 * The catalogue read port (phase 4d §2.1 — exactly this interface, exactly these names).
 * The one implementation is `db/repositories/catalog.ts`; `core/` never sees how it reads
 * (_context.md §3, Ports and adapters).
 *
 * Contract, for every method: no soft-deleted row is ever returned or counted (DM-04), and
 * a price leaves as `Money` — never a bare number (DM-01). The Q-ids are PRD §18.12's hot
 * queries; the phase-4b indexes are the ones these reads must actually use.
 */
export interface CatalogRepository {
  /** Q-1 — the PDP load: the Product with its variants, tags and leaf Category. */
  getProductBySlug(slug: string): Promise<CatalogProduct | null>;

  /** Q-3 — the PLP: `status = 'PUBLISHED'` only, sold sorts last, paginated. */
  listPublishedProductsByCategorySlug(input: {
    categorySlug: string;
    limit: number;
    offset: number;
  }): Promise<CatalogProduct[]>;

  /** The two-level tree (canon §4.1): depth-1 in position order, children in position order. */
  getCategoryTree(): Promise<CategoryNode[]>;

  /** The closed vocabulary (canon §4.2), live rows only. */
  listTags(): Promise<Tag[]>;

  /**
   * The price is the row (DM-12). `null` means no live row in that currency — the CALLER
   * raises `CURRENCY_UNPRICED` (a later phase); it is not an exception here.
   */
  getVariantPrice(variantId: string, currency: Currency): Promise<Money | null>;

  /** Q-2 — `availableQuantity` is computed (`quantity - reservedQuantity`), never stored (DM-07). */
  getInventoryForVariant(variantId: string): Promise<InventorySnapshot | null>;

  /** The one-of-one object behind a variant, if one exists (canon §8.2 #4). */
  getPieceByVariantId(variantId: string): Promise<Piece | null>;

  /**
   * The "5 of 12 still available" strip (canon §8.2 #42): `available` is the count of live
   * member Products not in `SOLD_ARCHIVED` — NOT `editionSize` minus sold. An edition of 12
   * with only 8 Products created so far reports 8: the honest number.
   * Throws `EditionNotFoundError` when no live Edition has this id.
   */
  getEditionAvailability(editionId: string): Promise<{ editionSize: number; available: number }>;

  /** An owner's gallery in position order (canon §8.2 #9). */
  getMediaForOwner(ownerType: MediaOwnerType, ownerId: string): Promise<Media[]>;

  /** Canon §4.4: a published slug is immutable; the old path answers with one of these. */
  getRedirectByFromPath(fromPath: string): Promise<Redirect | null>;
}

/**
 * The Collection read port (phase 13a §2.1) — a FOURTH interface beside the pinned ones.
 * The one implementation is `db/repositories/collections.ts`, and it owns the ONE
 * `getCollectionBySlug` in the repo: phase 4d's `CatalogRepository.getCollectionBySlug`
 * (unsorted, unfiltered `CollectionWithMembers`) moved here and was re-shaped for the page
 * that actually consumes it — "one `getCollectionBySlug`, not two" is 13a's own rule.
 * Phase 13b imports these signatures for the homepage modules — do not rename them.
 */
export interface CollectionRepository {
  /** The Collection row + its hero Media (alt text included). `null` includes soft-deleted. */
  getCollectionBySlug(slug: string): Promise<CollectionDetail | null>;

  /**
   * Q-6 — the member cards: PUBLISHED, live, on a live leaf, read from `CollectionMember`
   * for EVERY Collection (rule-based ones were materialised by phase 6; the rule engine is
   * phase 39's — §1.2 #4). Sold sorts last under every key via the `isSold ASC` pre-sort
   * (canon §5.2); `curated` is `CollectionMember.position` ASC; `newestBy: 'soldAt'` is the
   * sold-archive's reading of `newest` with a logged `publishedAt` fallback on null.
   */
  listCollectionMembers(
    collectionId: string,
    options: {
      readonly sort: CollectionSortKey;
      readonly currency: Currency;
      readonly newestBy?: 'publishedAt' | 'soldAt';
    },
  ): Promise<readonly ProductCardView[]>;

  /** The §5.1.6 §3 meta strip's numbers — all Postgres, all true (NN-02, DM-10). */
  getCollectionCounts(collectionId: string, currency: Currency): Promise<CollectionCounts>;

  /**
   * The single featured Collection for the homepage module (13b consumes this): newest
   * `startsAt` first (NULLS LAST), then newest `createdAt`, then `id` ASC so the pick is
   * deterministic even when several featured rows share one seed transaction's timestamps.
   * §6.6.3 permits up to three featured Collections; this returns exactly one, the same one
   * for every visitor, or `null` when none is featured.
   */
  getFeaturedCollection(): Promise<Collection | null>;

  /**
   * The distinct L1 (depth-1) Category slugs the Collection's VISIBLE members sit under —
   * for the §5.1.6 §7 related-Categories row. Slugs only: the labels and hrefs come from
   * `ui/shell`'s frozen `CATEGORY_TREE`, never a retyped tree.
   */
  listMemberL1CategorySlugs(collectionId: string): Promise<readonly string[]>;
}

/**
 * The homepage read port (phase 13b §2.2) — a read-only interface for the two homepage reads
 * that no earlier port covers: resolving a `Media` row by its uuid (the HERO module's
 * `heroMediaId` → Postgres `Media`), and resolving the one-of-a-kind spotlight Product with
 * its live price, its `Piece` and its two Media rows. The one implementation is
 * `db/repositories/home.ts`; every value is a Postgres read (DM-10) and no soft-deleted row is
 * ever returned (DM-04).
 */
export interface HomeRepository {
  /** The `Media` rows for a set of uuids (the HERO module's `heroMediaId`), live rows only. */
  getMediaByIds(ids: readonly string[]): Promise<readonly Media[]>;

  /**
   * The slug of a live, PUBLISHED Product by its uuid — the HERO module's `See the piece` CTA
   * target (`/products/{slug}`), since Sanity holds our uuid, never a slug. `null` when the id
   * resolves to no live product (the CTA then falls back to `Browse the shop`).
   */
  getProductSlugById(productId: string): Promise<string | null>;

  /**
   * The spotlight Product (§2.2): the CMS `preferredProductId` when it resolves to a live
   * one-of-one; else the newest unsold `ONE_OF_A_KIND`; else the most recently sold one-of-one
   * (rendered honestly with the sold treatment); else `null` when there is no one-of-one at all.
   */
  getHomeSpotlight(preferredProductId: string | null): Promise<HomeSpotlight | null>;

  /**
   * Up to `limit` `PROCESS`-role stills for the homepage PROCESS module (phase 13c §2.3), each
   * from a DISTINCT live, PUBLISHED Product, newest Product first — a real "how it is made"
   * montage, never a stock illustration (NN-10). Each `Media` carries its own human-written alt
   * text (NN-03). Empty when the catalogue has no process photography yet.
   */
  listProcessStills(limit: number): Promise<readonly Media[]>;

  /**
   * The imagery for the five — under AMENDMENT-02, three — L1 CATEGORY_TILES (phase 13c §2.3),
   * one entry per live `depth = 1` Category keyed by slug so the renderer can join it to
   * `CATEGORY_TREE`. The hero is the Category's `heroMediaId` when set, else the lead image of the
   * newest published Product in that tradition (a real photo of a real piece, DM-10), else `null`.
   */
  listCategoryTileMedia(): Promise<readonly CategoryTileMedia[]>;
}

/**
 * The PLP listing port (phase 7B §2.3–§2.5) — a NEW interface beside the pinned phase-4d
 * `CatalogRepository`, never an edit to it. The one implementation is
 * `db/repositories/catalog-listing.ts`.
 */
export interface CatalogListingRepository {
  /**
   * The cards, the true total, the page count and the live facet groups for one parsed
   * `ListingQuery`. Contract (phase 7B §4): safe against a fully forged query — it never
   * produces a SQL error and never throws on a bad page number (an out-of-range page is an
   * EMPTY result with correct counts). The one named throw is `CURRENCY_UNPRICED`, when a
   * visible Product's default variant has no live price row in the display currency.
   */
  listProducts(query: ListingQuery): Promise<ListingResult>;

  /**
   * FLOW-02.6 / FR-SRCH-005: for each ACTIVE facet param, the true `totalCount` with that
   * WHOLE param removed (removing `material=canvas,silk` removes both values;
   * `price-min` + `price-max` are removed together under the collapsed key `price`).
   * The keys line up with `relaxationCandidateParams`; the map feeds
   * `core/catalog/zero-results.ts` unchanged — the ladder and the blocker live there.
   */
  countWithFacetParamDropped(query: ListingQuery): Promise<Readonly<Record<string, number>>>;
}

/**
 * The PDP buy-box port (phase 9a §2.3 — §7-local FR-PDP-007) — a THIRD interface beside the
 * pinned ones, never an edit to them. The one implementation is
 * `db/repositories/pdp-repo.ts`, and it issues ONE round trip (AC-PDP-02: the badge, the
 * sub-line, the CTA, the lead-time line and `schemaAvailability` come from one read and can
 * never disagree).
 */
export interface PdpRepository {
  /**
   * `variantSlug`: the passed slug wins → else the cheapest available variant → else nothing
   * selected — an UNKNOWN slug falls back, never throws, never 404s (§7-local FR-PDP-014).
   * `today` is injected (Asia/Kolkata civil date; no clock below the route).
   * `destinationCountry` is the §7.6.2-resolved destination or null (→ SHIP_DATE_ONLY).
   * Returns null for a missing / DRAFT / soft-deleted Product (the route 404s).
   * Named throws: `CURRENCY_UNPRICED` (a live variant with no INR row, DM-12) and
   * `MTO_HORIZON_EXHAUSTED` (no capacity inside `Setting.mtoHorizonMonths` — never a
   * guessed date).
   */
  getPdpView(
    slug: string,
    variantSlug: string | undefined,
    today: Date,
    destinationCountry?: string | null,
  ): Promise<PdpView | null>;
}
