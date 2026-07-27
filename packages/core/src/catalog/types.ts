import type { Currency, Money } from '../money';

/**
 * core/catalog — the domain types, hand-written from canon §8.2 #1–#10, #41, #42.
 *
 * No Drizzle inference (`$inferSelect` is banned here), no ORM type crosses this line
 * (phase 4d §2.1, _context.md §8). A repository returns THESE shapes and nothing else —
 * which is why none of them carries the storage machinery (`deletedAt`, `deletedBy`,
 * `deleteReason`, `version`, `createdAt`, `updatedAt`): a soft-deleted row never leaves a
 * repository at all (DM-04), so the domain has no word for one.
 */

// The closed enums, spelled exactly as canon §5 / §4.2 / §8.2 print them (DM-09).
// db/schema/enums.ts derives the same unions from the pg enums; both are pinned to the same
// canon tables, and the repository's integration tests are what keep them from drifting —
// core/ cannot import the ORM's derivation (phase 4d §4).
export type AvailabilityType =
  'ONE_OF_A_KIND' | 'LIMITED_STOCK' | 'MADE_TO_ORDER' | 'PRE_ORDER' | 'SOLD_ARCHIVED';

export type ProductStatus = 'DRAFT' | 'SCHEDULED' | 'PUBLISHED' | 'ARCHIVED';

export type RestockPolicy = 'NEVER' | 'SMALL_BATCHES';

// Unlike every other enum, tag types are lower-kebab — copied as canon §4.2 prints them.
export type TagType =
  | 'material'
  | 'technique'
  | 'colour-family'
  | 'room'
  | 'occasion'
  | 'size-class'
  | 'price-band'
  | 'availability-type'
  | 'care';

export type MediaOwnerType =
  'PRODUCT' | 'PIECE' | 'COLLECTION' | 'JOURNAL' | 'REVIEW' | 'COMMISSION' | 'RETURN';

// The locked 8-shot recipe (canon §8.2 #9).
export type MediaRole =
  | 'HERO'
  | 'IN_ROOM_AT_SCALE'
  | 'IN_HAND_ON_BODY'
  | 'TEXTURE_MACRO'
  | 'REVERSE_EDGES_SIGNATURE'
  | 'MAKERS_MARK'
  | 'PROCESS'
  | 'PACKAGING';

/** Millimetres — the `{w, h, d}` shape canon §8.2 #2 pins for `dimensionsMmJson`. */
export type DimensionsMm = {
  readonly w: number;
  readonly h: number;
  readonly d: number;
};

/**
 * A calendar date as `'YYYY-MM-DD'`. A release date or a made-on date has no time zone and
 * must never gain one by passing through a JS Date.
 */
export type IsoDateString = string;

/** Category (canon §8.2 #5, §4.1) — structural, exclusive, exactly two levels. */
export type Category = {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly parentId: string | null;
  readonly depth: 1 | 2;
  readonly position: number;
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
  readonly heroMediaId: string | null;
};

/** Exactly two levels (canon §4.1) — `children` is always `[]` at depth 2. */
export type CategoryNode = {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly depth: 1 | 2;
  readonly position: number;
  readonly children: readonly CategoryNode[];
};

/** Tag (canon §8.2 #6, §4.2) — typed, from a closed vocabulary. Never free text. */
export type Tag = {
  readonly id: string;
  readonly type: TagType;
  readonly slug: string;
  readonly label: string;
  readonly isDerived: boolean;
};

/**
 * ProductVariant (canon §8.2 #2) — the purchasable option. Deliberately price-free: the
 * price is a `VariantPrice` row per currency (DM-12), read through
 * `CatalogRepository.getVariantPrice` and returned as `Money`.
 */
export type CatalogVariant = {
  readonly id: string;
  readonly productId: string;
  readonly sku: string;
  readonly variantSlug: string;
  readonly title: string;
  readonly optionValuesJson: unknown;
  readonly weightGrams: number;
  readonly dimensionsMmJson: DimensionsMm;
  readonly gtin: string | null;
  readonly position: number;
  readonly isDefault: boolean;
};

/**
 * Product (canon §8.2 #1) — the listable catalogue entry, with its live graph: variants in
 * `position` order, live Tags, and its one leaf Category (PRD §18.12 Q-1 loads them
 * together). `searchVector` / `embedding` are a later phase's and have no domain word yet.
 */
export type CatalogProduct = {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly subtitle: string | null;
  readonly descriptionHtml: string | null;
  readonly storyHtml: string | null;
  readonly availabilityType: AvailabilityType;
  readonly category: Category;
  readonly leadTimeDays: number;
  readonly capacitySlotsPerMonth: number | null;
  readonly releaseDate: IsoDateString | null;
  readonly restockPolicy: RestockPolicy;
  readonly editionId: string | null;
  readonly editionNumber: number | null;
  readonly hoursToMake: number | null;
  readonly provenanceItemsJson: unknown;
  // TSG-01 (canon §4.5): the toy-safety facts now live on the 1:1 ProductToySafety table
  // (phase 35a moved them off Product under their PRD names). Both null when the Product has
  // no ProductToySafety row; the publish gate (TSG-02, a later phase) makes them mandatory
  // for `toys` leaves.
  readonly ageSuitabilityMonths: number | null;
  readonly hasLoosePartsDeclaration: boolean | null;
  /**
   * TSG-03 (canon §4.5): the under-3 warning is DERIVED, never a tag, never stored.
   * `= (ageSuitabilityMonths !== null && ageSuitabilityMonths < 36) || hasLoosePartsDeclaration === true`.
   * Both inputs are nullable and the null case is written explicitly — unrecorded is not
   * "safe"; it is unpublishable, and TSG-02 (a later phase) is what refuses it.
   */
  readonly requiresUnderThreeWarning: boolean;
  // Customs is first-class Product data (canon §4.2) — never a Tag. Phase 35a relaxed the six
  // columns to NULL-able (ADM-058: recorded BEFORE PUBLISH, not before insert — a DRAFT has
  // none yet, SM-07), so the read model is nullable too; the 35c publish gate guarantees a
  // PUBLISHED Product carries them, and every storefront surface renders customs present-only.
  readonly hsCode: string | null;
  readonly countryOfOrigin: string | null;
  readonly materialsDeclaration: string | null;
  readonly isHandmadeDeclaration: boolean | null;
  readonly netWeightGrams: number | null;
  /**
   * DM-01: a money amount leaves the repository as `Money`, never a bare number. The stored
   * column is `customsValueUsdMinor` (bigint; the currency lives in the column name), so the
   * domain reading is always USD. Null when unrecorded (a DRAFT before customs are entered).
   */
  readonly customsValueUsd: Money | null;
  readonly siblingOfProductId: string | null;
  readonly isGiftable: boolean;
  readonly isPersonalisable: boolean;
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
  readonly status: ProductStatus;
  readonly publishedAt: Date | null;
  readonly soldAt: Date | null;
  readonly variants: readonly CatalogVariant[];
  readonly tags: readonly Tag[];
};

/**
 * InventoryItem's read model (canon §8.2 #3). `availableQuantity` is computed here —
 * `quantity - reservedQuantity` — never stored, never read from a column (DM-07).
 */
export type InventorySnapshot = {
  readonly quantity: number;
  readonly reservedQuantity: number;
  readonly availableQuantity: number;
  readonly trackInventory: boolean;
};

/**
 * Piece (canon §8.2 #4) — a one-of-one physical object. `coaId` / `soldOrderLineId` point at
 * phase-5 entities and are bare ids until then.
 */
export type Piece = {
  readonly id: string;
  readonly variantId: string;
  readonly pieceCode: string;
  readonly uniqueDimensionsMmJson: DimensionsMm;
  readonly uniqueNotes: string | null;
  readonly madeOn: IsoDateString | null;
  readonly photographedOn: IsoDateString | null;
  readonly coaId: string | null;
  readonly soldOrderLineId: string | null;
};

/** Edition (canon §8.2 #42, DM-13) — the grouping entity. `editionSize` lives here, only. */
export type Edition = {
  readonly id: string;
  readonly editionCode: string;
  readonly title: string;
  readonly editionSize: number;
};

/** Collection (canon §8.2 #8, §4.3) — editorial, hand-ordered, non-exclusive. */
export type Collection = {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly heroMediaId: string | null;
  readonly startsAt: Date | null;
  readonly endsAt: Date | null;
  readonly isFeatured: boolean;
  readonly robots: string;
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
};

/**
 * The collection page's detail read (phase 13a §2.1): the Collection row plus its hero
 * `Media` row — the alt text is the Media's own, human-written, never the title (NN-03).
 * Members arrive separately through `listCollectionMembers` (sorted, PUBLISHED-only);
 * phase 4d's `CollectionWithMembers` (unsorted, unfiltered `CatalogProduct`s) retired here —
 * nothing app-side ever consumed it.
 */
export type CollectionDetail = {
  readonly collection: Collection;
  readonly heroMedia: Media | null;
};

/**
 * The meta-strip counts (phase 13a §2.1, PRD §5.1.6 §3) — every number a Postgres count
 * (DM-10). `fromPrice` is the minimum live `VariantPrice` row in the presentment currency
 * over the AVAILABLE members; a member with no row in that currency is excluded, never
 * FX-converted (D1). `null` when nothing available is priced in that currency.
 */
export type CollectionCounts = {
  readonly memberCount: number;
  readonly availableCount: number;
  readonly fromPrice: Money | null;
};

/**
 * The homepage one-of-a-kind spotlight's read (phase 13b §2.2, PRD §5.1.1 module 4). ONE
 * Product resolved from the fallback chain — the CMS `productId` when set, else the newest
 * unsold `ONE_OF_A_KIND`, else the most recently sold one-of-one rendered honestly. Every
 * commercial value (`price`, `isSold`, `availabilityType`) is a Postgres read (DM-10); the
 * flaw caption, `pieceCode` and hours come from the `Piece`/`Product`, and the two Media rows
 * carry their own human-written alt text (NN-03).
 */
export type HomeSpotlight = {
  readonly productId: string;
  readonly slug: string;
  readonly title: string;
  readonly availabilityType: AvailabilityType;
  /** Drives the 40% scrim + struck-but-visible price (canon §5.2). */
  readonly isSold: boolean;
  readonly soldAt: Date | null;
  /** The honest flaw caption (`Piece.uniqueNotes`) — null when the object records none. */
  readonly uniqueNotes: string | null;
  readonly pieceCode: string | null;
  /** `Product.hoursToMake` — hours, never money (NN-10). */
  readonly hoursToMake: number | null;
  /** The default variant's live INR `VariantPrice` row as `Money` (DM-01). */
  readonly price: Money;
  readonly heroMedia: Media;
  readonly textureMacroMedia: Media | null;
};

/**
 * One L1 CATEGORY_TILES tile's imagery (phase 13c §2.3). The tile's label, order and `/shop/{slug}`
 * link come from `ui/shell`'s frozen `CATEGORY_TREE` (never retyped, never from the DB); this
 * carries only what the tree cannot: a REAL photo of a real piece for that tradition (DM-10 — the
 * bytes are ours, from Postgres, never Sanity). `heroMedia` is the Category's own `heroMediaId`
 * when set, else the lead image of the newest published Product in that tradition; `null` when the
 * tradition has no publishable image yet (the tile renders the sunken placeholder, still a link).
 */
export type CategoryTileMedia = {
  readonly slug: string;
  readonly heroMedia: Media | null;
};

/** Media (canon §8.2 #9) — the row is ours; the bytes are the DAM's. */
export type Media = {
  readonly id: string;
  readonly cloudinaryPublicId: string;
  readonly ownerType: MediaOwnerType;
  readonly ownerId: string;
  readonly role: MediaRole;
  readonly altText: string;
  readonly width: number;
  readonly height: number;
  readonly dominantHex: string | null;
  readonly zoomAssetPublicId: string | null;
  readonly position: number;
  readonly isVideo: boolean;
  readonly videoDurationSec: number | null;
};

/** Redirect (canon §8.2 #10, §4.4) — a published slug is immutable; a change writes one of these. */
export type Redirect = {
  readonly id: string;
  readonly fromPath: string;
  readonly toPath: string;
  readonly statusCode: number;
  readonly reason: string;
};

// ---------------------------------------------------------------------------------------------
// Phase 7A — the PLP domain types. `types.ts` is the ONLY home for these (phase 7A §2.1):
// the repository (7B) maps rows onto them and `ui/` (7C) reads only them.
// ---------------------------------------------------------------------------------------------

/**
 * The PLP's closed sort list (phase 7A resolution (d)): PRD §6.5.1 and FR-PLP-004 disagree,
 * and this five-key list is the ruling. `relevance` is search-only (phase 11) and `curated`
 * is Collections-only (phase 13) — neither is a legal PLP value; an unknown `?sort=` is
 * dropped and falls back to `featured` (which is the default and never carries a param).
 */
export type SortKey = 'featured' | 'newest' | 'price-asc' | 'price-desc' | 'availability';

/**
 * The closed facet param register's multi-value params (PRD §6.4.8, §17.2.1 — "a parameter
 * not in this table may not be introduced"). `price-min` / `price-max` are the only other
 * facet params and live as the numeric range on `FacetSelection`, not here.
 *
 * There is deliberately NO `category` / `subcategory` param — the Category "facet" is a real
 * path change (`/shop/{cat}`, 7C). And there is no tenth Tag type behind `gifting`,
 * `orientation` or `under-3`: those three are DERIVED from Product columns (phase 7A §2.2).
 */
export type FacetParam =
  | 'material'
  | 'technique'
  | 'colour-family'
  | 'room'
  | 'occasion'
  | 'size-class'
  | 'care'
  | 'availability'
  | 'price-band'
  | 'gifting'
  | 'orientation'
  | 'under-3';

/**
 * The parsed, validated filter state. OR within a param, AND across params — the only
 * combination rule (FLOW-02).
 *
 * DM-01: the price range crosses into the domain as `bigint` MINOR units in the display
 * currency, converted once in `core/catalog/facets.ts` from the URL's major-unit integers.
 * Minor units never appear in a URL.
 */
export type FacetSelection = {
  readonly values: Readonly<Partial<Record<FacetParam, readonly string[]>>>;
  readonly priceMinMinor: bigint | null;
  readonly priceMaxMinor: bigint | null;
};

/** Why `parseFacets` refused part of a URL. Feeds the "We ignored one filter" line (FLOW-02 A4). */
export type DropReasonCode =
  | 'UNKNOWN_PARAM' // not in the §17.2.1 register (includes `currency`, which is never a URL)
  | 'UNKNOWN_VALUE' // a known param carrying a value outside its closed list
  | 'MALFORMED_VALUE' // a forged shape: non-string, float/negative/oversized price, bad page
  | 'PRICE_RANGE_INVERTED' // price-min > price-max ⇒ both dropped (phase 7A §2.2)
  | 'PRICE_BAND_OVERRIDDEN' // a valid price-min/max is present ⇒ price-band is dropped
  | 'FACET_CAP_EXCEEDED'; // beyond the first 8 values in canonical order (FLOW-02 A5)

export type DropReason = {
  readonly param: string;
  readonly value: string | null;
  readonly code: DropReasonCode;
};

/**
 * One renderable facet value with its true, server-computed count (NN-02: never fabricated).
 *
 * `disabled` is the repository's zero-count decision (phase 7B §2.4 / FR-SRCH-004): a
 * shown-disabled value comes back with `count: 0` and `disabled: true`, and 7E renders
 * `aria-disabled="true"` (focusable, announced) without re-deciding anything. A SELECTED
 * value is never disabled even at count 0 — activating it removes the filter, which is
 * always meaningful.
 */
export type FacetValue = {
  readonly value: string;
  readonly label: string;
  readonly count: number;
  readonly isSelected: boolean;
  readonly disabled: boolean;
};

/** One facet group as the rail/sheet renders it, keyed by the URL param it emits on. */
export type FacetGroup = {
  readonly param: FacetParam;
  readonly label: string;
  readonly values: readonly FacetValue[];
};

/** The listing scope: `/shop` (ALL), `/shop/{cat}` (CATEGORY), `/shop/{cat}/{sub}` (SUBCATEGORY). */
export type ListingScope =
  | { readonly kind: 'ALL' }
  | { readonly kind: 'CATEGORY'; readonly categoryId: string }
  | { readonly kind: 'SUBCATEGORY'; readonly categoryId: string };

/**
 * The one query shape 7B's repository consumes. `currency` is the presentment currency —
 * price sort and price bands use THAT currency's `VariantPrice` row (D1; the switcher itself
 * is phase 26 — this is the seam, not the feature).
 */
export type ListingQuery = {
  readonly scope: ListingScope;
  readonly facets: FacetSelection;
  readonly sort: SortKey;
  /** 1-based. */
  readonly page: number;
  readonly pageSize: 24;
  readonly currency: Currency;
};

/**
 * The image slice of a card — enough for `next/image` sizing (CLS budget: width/height on
 * every img) and the Linen placeholder (`dominantHex` is data from the DAM, not UI styling).
 */
export type CardImage = {
  readonly cloudinaryPublicId: string;
  readonly altText: string;
  readonly width: number;
  readonly height: number;
  readonly dominantHex: string | null;
};

/**
 * The boundary between the database and React (phase 7A §2.1). Constraint 1: this type
 * carries NO `bigint` and NO numeric money field — prices cross into `ui/` as formatted
 * strings only, built by `core/catalog/price-format.ts` at presentment. `price` may itself
 * be a formatted en-dash range for a multi-variant Product.
 */
export type ProductCardView = {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly subtitle: string | null;
  readonly price: string;
  readonly compareAtPrice: string | null;
  /** At most one, verbatim canon §5.1 copy — `availabilityBadge`'s output. */
  readonly badge: string | null;
  readonly availabilityType: AvailabilityType;
  /** Drives the 40% scrim and the sold-last sort (canon §5.2). */
  readonly isSold: boolean;
  readonly primaryImage: CardImage;
  /** The desktop hover swap (FR-PLP-006); role priority is the repository's call (7B). */
  readonly hoverImage: CardImage | null;
};

/** What 7B returns for a `ListingQuery`. */
export type ListingResult = {
  readonly cards: readonly ProductCardView[];
  readonly totalCount: number;
  readonly pageCount: number;
  readonly facetGroups: readonly FacetGroup[];
};

/**
 * The buy box's capacity read for a MADE_TO_ORDER badge (phase 9a §2.1/§2.3) — pre-derived
 * by `resolveAvailability` from the §2.3 ledger read, so `badge.ts` stays date-free.
 * `monthName` is the PROMISED month (the current one while it has slots; the next month
 * with capacity when it is full) and `isMonthFull` is "the promised month is not this one".
 */
export type BadgeCapacity = {
  readonly slotsRemaining: number;
  readonly monthName: string;
  readonly isMonthFull: boolean;
};

/**
 * The badge's input (phase 7A §2.5) — no ORM types. `available` is `quantity −
 * reservedQuantity`, never raw `quantity` (NN-02: pieces held in someone's checkout are not
 * available to this visitor). `edition.editionSize` comes off the `Edition` entity — never a
 * scalar on the Product (DM-13). `capacity` is optional and PDP-only (phase 9a): the PLP
 * card passes none and renders the plain `Made to order`.
 */
export type BadgeInput = {
  readonly availabilityType: AvailabilityType;
  readonly available: number;
  readonly batchSize: number | null;
  readonly edition: { readonly editionSize: number } | null;
  readonly editionNumber: number | null;
  readonly releaseDate: Date | null;
  readonly capacity?: BadgeCapacity | null;
};

// ---------------------------------------------------------------------------------------------
// Phase 9A — the availability projection (the canon §5.1 row as data). `types.ts` stays the
// one home for catalog domain types; the pure functions live in `availability.ts`.
// ---------------------------------------------------------------------------------------------

export type BadgeTone = 'INK' | 'WARNING' | 'ACCENT' | 'SOLD';

// `ENQUIRE` is M1's only affordance (RELEASE-PLAN deviation D1: the shop is ENQUIRY-ONLY — no
// cart, no waitlist, no commission flow exists). The purchase/waitlist/commission kinds return
// in M2 (phase 17); until then the projection emits only `ENQUIRE`. `MADE_TO_ORDER` stays
// enquiry-only even into M2 (D7). The other kinds stay in the type as the documented §7.8 states
// M2 will produce — the union is the plan, the projection is what M1 actually ships.
export type CtaKind =
  'ENQUIRE' | 'ADD_TO_CART' | 'PRE_ORDER' | 'JOIN_THE_LIST' | 'WAITLIST' | 'COMMISSION' | 'NONE';

export type CtaState = {
  readonly label: string;
  readonly kind: CtaKind;
};

/**
 * The §2.1 input — the selected variant's stock row plus the Product's availability columns.
 * `today` is INJECTED (no clock in core/); every date reading is the Asia/Kolkata civil
 * calendar. `capacity` is READ from the §2.3 ledger, never computed here.
 */
export type AvailabilityInput = {
  readonly availabilityType: AvailabilityType;
  /** InventoryItem.quantity (MADE_TO_ORDER: trackInventory = false; pass 0). */
  readonly quantity: number;
  readonly reservedQuantity: number;
  /** The original LIMITED_STOCK lot size (the "12" in "4 of 12"). */
  readonly batchSize: number | null;
  readonly edition: {
    readonly editionSize: number;
    readonly editionNumber: number;
    readonly availableCount: number;
  } | null;
  /**
   * MADE_TO_ORDER only. `monthStart` identifies the PROMISED month: `today` itself while the
   * current month has slots, the first dispatchable day of the next month with capacity when
   * it is full — the badge, the CTA label and the delivery promise all read this ONE value
   * (phase 9a §2.2). `slotsRemainingThisMonth` counts the promised month's remaining slots.
   */
  readonly capacity: {
    readonly slotsRemainingThisMonth: number;
    readonly monthStart: Date;
  } | null;
  /** PRE_ORDER (NOT NULL in the DB for that type). */
  readonly releaseDate: Date | null;
  /** SOLD_ARCHIVED. */
  readonly soldAt: Date | null;
  /** Injected. Asia/Kolkata civil date. */
  readonly today: Date;
};

/**
 * schema.org availability per PRD §17.11.3 — the single source of truth for every surface
 * (SEO-010). NOTE a canon conflict the 9a phase file carried, resolved for the PRD
 * (_context.md §9): the phase file's sketch mapped "any available = 0" to `SoldOut`, but
 * §17.11.3 — which the same phase file names authoritative and which phase 10d must agree
 * with — maps the TRANSITIONAL zero states (`LIMITED_STOCK` at quantity 0 before the
 * auto-transition, `PRE_ORDER` allocation exhausted) to `OutOfStock`; `SoldOut` is
 * `SOLD_ARCHIVED`'s value alone (canon §5.1, FR-PDP-013). Flagged for the Lead PM.
 */
export type SchemaAvailability =
  | 'https://schema.org/InStock'
  | 'https://schema.org/BackOrder'
  | 'https://schema.org/PreOrder'
  | 'https://schema.org/OutOfStock'
  | 'https://schema.org/SoldOut';

/** The canon §5.1 row, resolved — what the buy box, the card and phase 10's JSON-LD read. */
export type AvailabilityView = {
  /** From BADGE_COPY — never composed ad hoc at a call site. */
  readonly badge: string;
  readonly badgeTone: BadgeTone;
  readonly subLine: string | null;
  readonly cta: CtaState;
  readonly showQuantityStepper: boolean;
  readonly quantityMax: number | null;
  /** quantity − reservedQuantity (MTO: the promised month's slots). THE ONLY number any surface reads. */
  readonly available: number;
  /** false ⇒ NO add-to-cart control anywhere in the DOM (never a disabled one). */
  readonly isPurchasable: boolean;
  /** Value only; phase 10 renders the JSON-LD. */
  readonly schemaAvailability: SchemaAvailability;
};
