import type {
  AvailabilityType,
  CardImage,
  CatalogListingRepository,
  Currency,
  FacetGroup,
  FacetParam,
  FacetSelection,
  FacetValue,
  ListingQuery,
  ListingResult,
  ListingScope,
  ProductCardView,
  SortKey,
} from '@repo/core';
import {
  AVAILABILITY_RANK,
  availabilityBadge,
  availableQuantity,
  CurrencyUnpricedError,
  FACET_VALUE_REGISTER,
  priceBandsFor,
  formatMoney,
  formatPriceRange,
  money,
  orderByTerms,
  pinningApplies,
  PRICE_PARAM,
  relaxationCandidateParams,
} from '@repo/core';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

import { db } from '../client';

/**
 * The one implementation of `core/catalog`'s `CatalogListingRepository` port (phase 7B §2.3).
 * Reads only — there is not one write path in this file.
 *
 * Plain, readable SQL over the existing tables — no materialised view, no denormalised facet
 * table, no cache (phase 7B §2.4: a stale facet count is a fabricated facet count,
 * FR-SRCH-003). Every fragment is parameterised; user input is never string-concatenated
 * (`sql.raw` appears only over compile-time constants: aliases, directions, the closed
 * AVAILABILITY_RANK table).
 *
 * The rules every query obeys:
 *  - DM-04: every read of every table — joins and EXISTS included — filters
 *    `deletedAt IS NULL`.
 *  - Visibility (§2.3): `status = 'PUBLISHED'`, never soft-deleted, and the one leaf
 *    Category is itself live (the 4d posture: a Product whose Category is soft-deleted has
 *    no legal render).
 *  - DM-01: money stays `bigint` minor units end to end and leaves this file as FORMATTED
 *    STRINGS on `ProductCardView` — built once, at presentment, by
 *    `core/catalog/price-format.ts`. No `Number()` ever touches a `*Minor` value.
 *  - Facet logic: OR within a param, AND across params. That is the only rule (FLOW-02).
 */

/** Anything with drizzle's `execute` — the pooled client, the unpooled one, or a transaction. */
type Executor = Pick<typeof db, 'execute'>;

/** `ListingQuery.pageSize` is the literal 24; a forged runtime value is never interpolated. */
const PAGE_SIZE = 24;

// The URL slug → enum mapping for the `availability` param (canon §5 / §4.2 — the derived
// availability-type Tag mirrors the column; the COLUMN is the truth we filter on, which is
// why `?availability=sold-archived` returns sold Pieces: their availabilityType IS
// SOLD_ARCHIVED, phase 7B resolution (f)).
const AVAILABILITY_TYPE_BY_SLUG: Readonly<Record<string, AvailabilityType>> = {
  'one-of-a-kind': 'ONE_OF_A_KIND',
  'limited-stock': 'LIMITED_STOCK',
  'made-to-order': 'MADE_TO_ORDER',
  'pre-order': 'PRE_ORDER',
  'sold-archived': 'SOLD_ARCHIVED',
};
const AVAILABILITY_SLUG_BY_TYPE: Readonly<Record<AvailabilityType, string>> = {
  ONE_OF_A_KIND: 'one-of-a-kind',
  LIMITED_STOCK: 'limited-stock',
  MADE_TO_ORDER: 'made-to-order',
  PRE_ORDER: 'pre-order',
  SOLD_ARCHIVED: 'sold-archived',
};

/** The facet params that ARE Tag types, filtered through ProductTag (canon §4.2). */
const TAG_PARAMS = [
  'material',
  'technique',
  'colour-family',
  'room',
  'occasion',
  'size-class',
  'care',
  'price-band',
] as const satisfies readonly FacetParam[];

/**
 * Visibility (§2.3): PUBLISHED, live, on a live Category. DRAFT / SCHEDULED / ARCHIVED and
 * soft-deleted Products never appear — on any surface, under any facet.
 */
const VISIBLE = sql`p."status" = 'PUBLISHED'
    AND p."deletedAt" IS NULL
    AND EXISTS (SELECT 1 FROM "Category" c WHERE c."id" = p."categoryId" AND c."deletedAt" IS NULL)`;

/** ALL is the whole published catalogue; CATEGORY is the L1 and all its leaves (§5 AC 1). */
function scopeCondition(scope: ListingScope): SQL | null {
  switch (scope.kind) {
    case 'ALL':
      return null;
    case 'CATEGORY':
      // Products live only on depth-2 leaves (trg_product_category_is_leaf); the L1's own id
      // is included for totality, not because a Product can sit on it.
      return sql`p."categoryId" IN (
        SELECT c2."id" FROM "Category" c2
        WHERE c2."deletedAt" IS NULL AND (c2."id" = ${scope.categoryId} OR c2."parentId" = ${scope.categoryId})
      )`;
    case 'SUBCATEGORY':
      return sql`p."categoryId" = ${scope.categoryId}`;
  }
}

/**
 * THE orientation rule in SQL — the EXACT expression `core/catalog/facets.ts`'s
 * `orientationOf` computes in TypeScript (±5 % of w≈h ⇒ square, measured against the larger
 * side; wider is landscape, taller is portrait). If one changes, both change. `alias` is a
 * compile-time constant, never user input.
 */
function orientationCase(alias: string): SQL {
  const w = `(${alias}."dimensionsMmJson"->>'w')::numeric`;
  const h = `(${alias}."dimensionsMmJson"->>'h')::numeric`;
  return sql.raw(`CASE
    WHEN GREATEST(${w}, ${h}) - LEAST(${w}, ${h}) <= 0.05 * GREATEST(${w}, ${h}) THEN 'square'
    WHEN ${w} > ${h} THEN 'landscape'
    ELSE 'portrait'
  END`);
}

/**
 * TSG-03 in SQL — the EXACT predicate `isUnder3Safe` computes in TypeScript: passes only when
 * the Product has a non-deleted ProductToySafety row (phase 35a moved the facts off Product)
 * with `ageSuitabilityMonths` RECORDED and >= 36 and `hasLoosePartsDeclaration` not true. A
 * null age — or an absent row — never passes (unrecorded is not "safe"), and no `care` Tag is
 * ever read.
 */
const UNDER_3_SAFE = sql`EXISTS (
    SELECT 1 FROM "ProductToySafety" pts
    WHERE pts."productId" = p."id"
      AND pts."deletedAt" IS NULL
      AND pts."ageSuitabilityMonths" IS NOT NULL
      AND pts."ageSuitabilityMonths" >= 36
      AND pts."hasLoosePartsDeclaration" IS NOT TRUE)`;

/** A param a count query may exclude: one facet param, or the collapsed price lever. */
type ExcludableParam = FacetParam | typeof PRICE_PARAM;

function andJoin(conditions: readonly SQL[]): SQL {
  return conditions.length === 0 ? sql`TRUE` : sql.join([...conditions], sql` AND `);
}

function inList(values: readonly string[]): SQL {
  return sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );
}

/**
 * The facet WHERE fragments: OR within a param (IN / ANY), AND across params (the caller
 * joins with AND). `exclude` drops ONE param entirely — the FR-SRCH-002 self-excluding
 * count and the FLOW-02.6 "drop one param" count both ride on it. `price-band` and the
 * `price-min`/`price-max` range are ONE lever (§6.4.2's Price facet): excluding
 * `PRICE_PARAM` drops both.
 */
function facetConditions(
  facets: FacetSelection,
  currency: Currency,
  exclude: ExcludableParam | null,
): SQL[] {
  const conditions: SQL[] = [];
  const selected = (param: FacetParam): readonly string[] => facets.values[param] ?? [];

  for (const param of TAG_PARAMS) {
    if (param === exclude) continue;
    if (param === 'price-band' && exclude === PRICE_PARAM) continue;
    const values = selected(param);
    if (values.length === 0) continue;
    conditions.push(sql`EXISTS (
      SELECT 1 FROM "ProductTag" pt
      JOIN "Tag" t ON t."id" = pt."tagId"
      WHERE pt."productId" = p."id"
        AND t."deletedAt" IS NULL
        AND t."type" = ${param}
        AND t."slug" IN (${inList(values)})
    )`);
  }

  if (exclude !== 'availability') {
    const types = selected('availability')
      .map((slug) => AVAILABILITY_TYPE_BY_SLUG[slug])
      .filter((value): value is AvailabilityType => value !== undefined);
    if (types.length > 0) {
      conditions.push(sql`p."availabilityType" IN (${inList(types)})`);
    }
  }

  if (exclude !== 'gifting' && selected('gifting').includes('gift-ready')) {
    // Derived from the Product column — there is no `gifting` Tag type (§2.4).
    conditions.push(sql`p."isGiftable" = true`);
  }

  if (exclude !== 'under-3' && selected('under-3').includes('true')) {
    conditions.push(UNDER_3_SAFE);
  }

  if (exclude !== 'orientation') {
    const values = selected('orientation').filter(
      (value) => value === 'landscape' || value === 'portrait' || value === 'square',
    );
    if (values.length > 0) {
      // Derived from the DEFAULT variant's dimensionsMmJson — never a Tag (§2.4).
      conditions.push(sql`EXISTS (
        SELECT 1 FROM "ProductVariant" dvo
        WHERE dvo."productId" = p."id" AND dvo."isDefault" AND dvo."deletedAt" IS NULL
          AND ${orientationCase('dvo')} IN (${inList(values)})
      )`);
    }
  }

  if (exclude !== PRICE_PARAM && (facets.priceMinMinor !== null || facets.priceMaxMinor !== null)) {
    // §2.4: price-min/price-max (already minor units, converted once in core/) filter on the
    // DEFAULT variant's VariantPrice row in the display currency. Bounds travel as strings —
    // a bigint never becomes a JS float on its way into a parameter.
    const bounds: SQL[] = [];
    if (facets.priceMinMinor !== null) {
      bounds.push(sql`vpp."priceMinor" >= ${facets.priceMinMinor.toString()}::bigint`);
    }
    if (facets.priceMaxMinor !== null) {
      bounds.push(sql`vpp."priceMinor" <= ${facets.priceMaxMinor.toString()}::bigint`);
    }
    conditions.push(sql`EXISTS (
      SELECT 1 FROM "ProductVariant" dvp
      JOIN "VariantPrice" vpp ON vpp."variantId" = dvp."id"
        AND vpp."currency" = ${currency}
        AND vpp."deletedAt" IS NULL
      WHERE dvp."productId" = p."id" AND dvp."isDefault" AND dvp."deletedAt" IS NULL
        AND ${andJoin(bounds)}
    )`);
  }

  return conditions;
}

/** The complete WHERE for one query state: visibility AND scope AND every (kept) facet. */
function listingWhere(query: ListingQuery, exclude: ExcludableParam | null): SQL {
  const parts: SQL[] = [VISIBLE];
  const scope = scopeCondition(query.scope);
  if (scope !== null) parts.push(scope);
  parts.push(...facetConditions(query.facets, query.currency, exclude));
  return andJoin(parts);
}

/** `AVAILABILITY_RANK` as a CASE — generated from the core constant so the two cannot drift. */
const AVAILABILITY_RANK_CASE = sql.raw(
  `CASE p."availabilityType" ${Object.entries(AVAILABILITY_RANK)
    .map(([type, rank]) => `WHEN '${type}' THEN ${String(rank)}`)
    .join(' ')} END`,
);

/**
 * `core/catalog/sort.ts`'s plan-as-data, translated onto real columns. `isSold ASC` leads
 * under EVERY key (canon §5.2); `priceMinor` is the DEFAULT variant's row in the display
 * currency (DM-12) — the `vp` join below; ties end at `publishedAt DESC, id ASC`.
 */
function orderByClause(sort: SortKey, pinning: boolean): SQL {
  const expressions: Record<string, SQL> = {
    isSold: sql`(p."availabilityType" = 'SOLD_ARCHIVED')`,
    pinnedPosition: sql`p."pinnedPosition"`,
    featuredScore: sql`p."featuredScore"`,
    availabilityRank: AVAILABILITY_RANK_CASE,
    priceMinor: sql`vp."priceMinor"`,
    publishedAt: sql`p."publishedAt"`,
    id: sql`p."id"`,
  };
  const terms = orderByTerms(sort, pinning).map((term) => {
    const direction = term.direction === 'desc' ? ' DESC' : ' ASC';
    const nulls =
      term.nulls === undefined ? '' : term.nulls === 'last' ? ' NULLS LAST' : ' NULLS FIRST';
    return sql`${expressions[term.column]}${sql.raw(direction + nulls)}`;
  });
  return sql.join(terms, sql`, `);
}

// ── Row shapes (what the driver hands back: int8 → string, int4 → number) ────────────────

export type CardRow = {
  id: string;
  slug: string;
  title: string;
  subtitle: string | null;
  availabilityType: AvailabilityType;
  batchSize: number | null;
  editionNumber: number | null;
  editionSize: number | null;
  releaseDateText: string | null;
  defaultVariantId: string;
  priceMinor: string | null;
  compareAtPriceMinor: string | null;
  minPriceMinor: string | null;
  maxPriceMinor: string | null;
  quantity: number | null;
  reservedQuantity: number | null;
  primaryPublicId: string | null;
  primaryAlt: string | null;
  primaryWidth: number | null;
  primaryHeight: number | null;
  primaryHex: string | null;
  hoverPublicId: string | null;
  hoverAlt: string | null;
  hoverWidth: number | null;
  hoverHeight: number | null;
  hoverHex: string | null;
};

type CountRow = { count: number };
type ValueCountRow = { value: string; count: number };
type TagLabelRow = { type: string; slug: string; label: string };
type ScopeRow = { slug: string; parentSlug: string | null };

function toCardImage(
  publicId: string | null,
  altText: string | null,
  width: number | null,
  height: number | null,
  dominantHex: string | null,
): CardImage | null {
  if (publicId === null || altText === null || width === null || height === null) return null;
  return { cloudinaryPublicId: publicId, altText, width, height, dominantHex };
}

/**
 * The one `CardRow` SELECT list, over the alias set `cardRowJoins` binds (`p` = the Product;
 * shared with `db/repositories/product-similarity.ts` — phase 10C reuses the PLP card, so it
 * reuses the PLP card's hydration too, never a second implementation).
 */
export const CARD_ROW_SELECT: SQL = sql`
  p."id"                     AS "id",
  p."slug"                   AS "slug",
  p."title"                  AS "title",
  p."subtitle"               AS "subtitle",
  p."availabilityType"       AS "availabilityType",
  p."batchSize"              AS "batchSize",
  p."editionNumber"          AS "editionNumber",
  e."editionSize"            AS "editionSize",
  p."releaseDate"::text      AS "releaseDateText",
  dv."id"                    AS "defaultVariantId",
  vp."priceMinor"            AS "priceMinor",
  vp."compareAtPriceMinor"   AS "compareAtPriceMinor",
  pr."minPriceMinor"         AS "minPriceMinor",
  pr."maxPriceMinor"         AS "maxPriceMinor",
  inv."quantity"             AS "quantity",
  inv."reservedQuantity"     AS "reservedQuantity",
  img1."cloudinaryPublicId"  AS "primaryPublicId",
  img1."altText"             AS "primaryAlt",
  img1."width"               AS "primaryWidth",
  img1."height"              AS "primaryHeight",
  img1."dominantHex"         AS "primaryHex",
  img2."cloudinaryPublicId"  AS "hoverPublicId",
  img2."altText"             AS "hoverAlt",
  img2."width"               AS "hoverWidth",
  img2."height"              AS "hoverHeight",
  img2."dominantHex"         AS "hoverHex"`;

/**
 * The join chain that makes `CARD_ROW_SELECT` resolvable off an already-bound `"Product" p`:
 * default variant, its price row in the display currency, the Edition, inventory, the
 * live-variant price range, and the two card images (HERO-first primary, role-priority
 * hover). Every joined table filters `deletedAt IS NULL` (DM-04).
 */
export function cardRowJoins(currency: Currency): SQL {
  return sql`
    JOIN "ProductVariant" dv
      ON dv."productId" = p."id" AND dv."isDefault" AND dv."deletedAt" IS NULL
    LEFT JOIN "VariantPrice" vp
      ON vp."variantId" = dv."id" AND vp."currency" = ${currency} AND vp."deletedAt" IS NULL
    LEFT JOIN "Edition" e
      ON e."id" = p."editionId" AND e."deletedAt" IS NULL
    LEFT JOIN "InventoryItem" inv
      ON inv."variantId" = dv."id" AND inv."deletedAt" IS NULL
    LEFT JOIN LATERAL (
      SELECT MIN(vp2."priceMinor") AS "minPriceMinor", MAX(vp2."priceMinor") AS "maxPriceMinor"
      FROM "ProductVariant" v2
      JOIN "VariantPrice" vp2
        ON vp2."variantId" = v2."id" AND vp2."currency" = ${currency} AND vp2."deletedAt" IS NULL
      WHERE v2."productId" = p."id" AND v2."deletedAt" IS NULL
    ) pr ON TRUE
    LEFT JOIN LATERAL (
      -- The card's PRIMARY image: the HERO row, falling back to the lowest position.
      SELECT m."id", m."cloudinaryPublicId", m."altText", m."width", m."height", m."dominantHex"
      FROM "Media" m
      WHERE m."ownerType" = 'PRODUCT' AND m."ownerId" = p."id" AND m."deletedAt" IS NULL
      ORDER BY (m."role" = 'HERO') DESC, m."position" ASC, m."id" ASC
      LIMIT 1
    ) img1 ON TRUE
    LEFT JOIN LATERAL (
      -- The HOVER image: next by role priority IN_ROOM_AT_SCALE > IN_HAND_ON_BODY >
      -- TEXTURE_MACRO > next by position; NULL when the Product has one image.
      SELECT m."cloudinaryPublicId", m."altText", m."width", m."height", m."dominantHex"
      FROM "Media" m
      WHERE m."ownerType" = 'PRODUCT' AND m."ownerId" = p."id" AND m."deletedAt" IS NULL
        AND m."id" <> img1."id"
      ORDER BY
        CASE m."role"
          WHEN 'IN_ROOM_AT_SCALE' THEN 0
          WHEN 'IN_HAND_ON_BODY' THEN 1
          WHEN 'TEXTURE_MACRO' THEN 2
          ELSE 3
        END,
        m."position" ASC, m."id" ASC
      LIMIT 1
    ) img2 ON TRUE`;
}

export function toCard(row: CardRow, currency: Currency): ProductCardView {
  // D1: no live row in the display currency is a NAMED error, never `?? 0` — a silent zero
  // price is the worst possible failure (§2.3). Unreachable for INR (the mandatory row).
  if (row.priceMinor === null) {
    throw new CurrencyUnpricedError(row.defaultVariantId, currency);
  }
  const priceMinor = BigInt(row.priceMinor);

  // The card price: a single formatted price, or the min–max en-dash range when the live
  // variants' prices differ in this currency (the two-variant Kohbar fixture).
  const minMinor = row.minPriceMinor === null ? priceMinor : BigInt(row.minPriceMinor);
  const maxMinor = row.maxPriceMinor === null ? priceMinor : BigInt(row.maxPriceMinor);
  const price =
    minMinor === maxMinor
      ? formatMoney(money(priceMinor, currency))
      : formatPriceRange(money(minMinor, currency), money(maxMinor, currency));

  // NN-01/NN-02 — no fake discount, decided HERE, exactly once (§2.3): a compare-at that is
  // not STRICTLY above the live price is not a reduction; ui/ receives a string or null and
  // never compares two numbers.
  const compareAtMinor = row.compareAtPriceMinor === null ? null : BigInt(row.compareAtPriceMinor);
  const compareAtPrice =
    compareAtMinor !== null && compareAtMinor > priceMinor
      ? formatMoney(money(compareAtMinor, currency))
      : null;

  // The badge (canon §5.1, copy verbatim from core/catalog/badge.ts). `available` subtracts
  // reservedQuantity — pieces held in someone's checkout are not available to this visitor
  // (NN-02). MADE_TO_ORDER is not tracked; `available` is never computed for it.
  const available =
    row.availabilityType === 'MADE_TO_ORDER' || row.quantity === null
      ? 0
      : availableQuantity({
          quantity: row.quantity,
          reservedQuantity: row.reservedQuantity ?? 0,
        });
  const badge = availabilityBadge({
    availabilityType: row.availabilityType,
    available,
    batchSize: row.batchSize,
    edition: row.editionSize === null ? null : { editionSize: row.editionSize },
    editionNumber: row.editionNumber,
    // A DATE column crosses as text and is pinned to UTC here — it must never gain a time
    // zone from the driver's local parse (the 4d IsoDateString posture).
    releaseDate: row.releaseDateText === null ? null : new Date(`${row.releaseDateText}T00:00:00Z`),
  });

  const primaryImage = toCardImage(
    row.primaryPublicId,
    row.primaryAlt,
    row.primaryWidth,
    row.primaryHeight,
    row.primaryHex,
  );
  if (primaryImage === null) {
    // A PUBLISHED Product with no Media is a data-integrity breach (phase 35's publish gate
    // requires a HERO before PUBLISHED can be reached). Failing loudly beats a card with no
    // image and beats silently hiding a live Product from its own listing.
    throw new Error(
      `Product ${row.slug} is PUBLISHED but has no live Media — cannot build its card.`,
    );
  }

  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle,
    price,
    compareAtPrice,
    badge,
    availabilityType: row.availabilityType,
    isSold: row.availabilityType === 'SOLD_ARCHIVED',
    primaryImage,
    hoverImage: toCardImage(
      row.hoverPublicId,
      row.hoverAlt,
      row.hoverWidth,
      row.hoverHeight,
      row.hoverHex,
    ),
  };
}

// ── Facet groups (§2.4) ───────────────────────────────────────────────────────────────────

/** §6.4.2's zero-count column, per group. `material`/`technique` depend on the scope. */
type ZeroPolicy = 'shown-disabled' | 'hidden';

type GroupPlan = {
  readonly param: FacetParam;
  readonly label: string;
  readonly zeroPolicy: ZeroPolicy;
};

const ORIENTATION_LABELS: Readonly<Record<string, string>> = {
  landscape: 'Landscape',
  portrait: 'Portrait',
  square: 'Square',
};

/**
 * Which groups exist on this scope, in render order (§6.4.1: Availability leads, Under-3
 * directly beneath it on a toys scope, then Price · Colour family · Material · Technique ·
 * Size, Orientation with the physical facets, then the editorial tail). 7E renders exactly
 * this list and decides nothing.
 *
 * - `orientation` appears on every tradition L1/L2 scope and never on ALL (§2.4 — the whole
 *   launch catalogue is paintings, AMENDMENT-02).
 * - `under-3` appears ONLY under a `toys` scope — a reserved, never-reassigned slug with no
 *   rows at launch (AMENDMENT-02 §2), so the group is returned for no seed scope. The
 *   machinery is dormant, not deleted: it reactivates the day a `toys` leaf returns.
 * - `material`/`technique` zero-count values are hidden on an L1/L2 PLP and shown-disabled
 *   on /shop (§6.4.2).
 */
function groupPlans(scopeKind: ListingScope['kind'], isToysScope: boolean): GroupPlan[] {
  const scoped = scopeKind !== 'ALL';
  const materialPolicy: ZeroPolicy = scoped ? 'hidden' : 'shown-disabled';
  const plans: GroupPlan[] = [
    { param: 'availability', label: 'Availability', zeroPolicy: 'shown-disabled' },
  ];
  if (isToysScope) {
    plans.push({ param: 'under-3', label: 'Suitable for under 3', zeroPolicy: 'shown-disabled' });
  }
  plans.push(
    { param: 'price-band', label: 'Price', zeroPolicy: 'shown-disabled' },
    { param: 'colour-family', label: 'Colour family', zeroPolicy: 'shown-disabled' },
    { param: 'material', label: 'Material', zeroPolicy: materialPolicy },
    { param: 'technique', label: 'Technique', zeroPolicy: materialPolicy },
    { param: 'size-class', label: 'Size', zeroPolicy: 'shown-disabled' },
  );
  plans.push({ param: 'orientation', label: 'Orientation', zeroPolicy: 'shown-disabled' });
  plans.push(
    { param: 'room', label: 'Room', zeroPolicy: 'hidden' },
    { param: 'occasion', label: 'Occasion', zeroPolicy: 'hidden' },
    { param: 'gifting', label: 'Gifting', zeroPolicy: 'hidden' },
    { param: 'care', label: 'Care', zeroPolicy: 'hidden' },
  );
  return plans;
}

/**
 * Merge true counts into the closed value list, in register order, and apply the zero-count
 * policy. A SELECTED value always survives (removing it must stay possible) and is never
 * disabled; an unselected zero is disabled (shown groups) or absent (hidden groups) —
 * FR-SRCH-004 / §6.4.3.
 */
function buildGroup(
  plan: GroupPlan,
  countsByValue: ReadonlyMap<string, number>,
  labelByValue: ReadonlyMap<string, string>,
  selectedValues: readonly string[],
  currency: string,
): FacetGroup | null {
  const values: FacetValue[] = [];
  // Price bands are per display currency: a USD storefront never lists the ₹ bands.
  const register =
    plan.param === 'price-band' ? priceBandsFor(currency) : FACET_VALUE_REGISTER[plan.param];
  for (const value of register) {
    const count = countsByValue.get(value) ?? 0;
    const isSelected = selectedValues.includes(value);
    if (count === 0 && plan.zeroPolicy === 'hidden' && !isSelected) continue;
    values.push({
      value,
      label: labelByValue.get(value) ?? value,
      count,
      isSelected,
      disabled: count === 0 && !isSelected,
    });
  }
  if (values.length === 0) return null;
  return { param: plan.param, label: plan.label, values };
}

export function createCatalogListingRepository(database: Executor = db): CatalogListingRepository {
  async function countProducts(
    query: ListingQuery,
    exclude: ExcludableParam | null,
  ): Promise<number> {
    const result = await database.execute(
      sql`SELECT COUNT(*)::int AS "count" FROM "Product" p WHERE ${listingWhere(query, exclude)}`,
    );
    const rows = result.rows as CountRow[];
    return rows[0]?.count ?? 0;
  }

  /** One GROUP BY per tag-backed facet — true, live, self-excluding counts (FR-SRCH-002/003). */
  async function tagCounts(query: ListingQuery, param: FacetParam): Promise<Map<string, number>> {
    const exclude: ExcludableParam = param === 'price-band' ? PRICE_PARAM : param;
    const result = await database.execute(sql`
      SELECT t."slug" AS "value", COUNT(DISTINCT p."id")::int AS "count"
      FROM "Product" p
      JOIN "ProductTag" pt ON pt."productId" = p."id"
      JOIN "Tag" t ON t."id" = pt."tagId" AND t."type" = ${param} AND t."deletedAt" IS NULL
      WHERE ${listingWhere(query, exclude)}
      GROUP BY t."slug"
    `);
    return new Map((result.rows as ValueCountRow[]).map((row) => [row.value, row.count]));
  }

  async function availabilityCounts(query: ListingQuery): Promise<Map<string, number>> {
    const result = await database.execute(sql`
      SELECT p."availabilityType" AS "value", COUNT(*)::int AS "count"
      FROM "Product" p
      WHERE ${listingWhere(query, 'availability')}
      GROUP BY p."availabilityType"
    `);
    return new Map(
      (result.rows as ValueCountRow[]).map((row) => [
        AVAILABILITY_SLUG_BY_TYPE[row.value as AvailabilityType],
        row.count,
      ]),
    );
  }

  async function orientationCounts(query: ListingQuery): Promise<Map<string, number>> {
    const result = await database.execute(sql`
      SELECT ${orientationCase('dv')} AS "value", COUNT(*)::int AS "count"
      FROM "Product" p
      JOIN "ProductVariant" dv ON dv."productId" = p."id" AND dv."isDefault" AND dv."deletedAt" IS NULL
      WHERE ${listingWhere(query, 'orientation')}
      GROUP BY 1
    `);
    return new Map((result.rows as ValueCountRow[]).map((row) => [row.value, row.count]));
  }

  async function giftingCounts(query: ListingQuery): Promise<Map<string, number>> {
    const result = await database.execute(sql`
      SELECT COUNT(*)::int AS "count"
      FROM "Product" p
      WHERE ${listingWhere(query, 'gifting')} AND p."isGiftable" = true
    `);
    return new Map([['gift-ready', (result.rows as CountRow[])[0]?.count ?? 0]]);
  }

  async function underThreeCounts(query: ListingQuery): Promise<Map<string, number>> {
    const result = await database.execute(sql`
      SELECT COUNT(*)::int AS "count"
      FROM "Product" p
      WHERE ${listingWhere(query, 'under-3')} AND ${UNDER_3_SAFE}
    `);
    return new Map([['true', (result.rows as CountRow[])[0]?.count ?? 0]]);
  }

  /** The scope's Category slug and its L1's slug — `toys` detection for the under-3 group. */
  async function scopeSlugs(scope: ListingScope): Promise<ScopeRow | null> {
    if (scope.kind === 'ALL') return null;
    const result = await database.execute(sql`
      SELECT c."slug" AS "slug", parent."slug" AS "parentSlug"
      FROM "Category" c
      LEFT JOIN "Category" parent ON parent."id" = c."parentId" AND parent."deletedAt" IS NULL
      WHERE c."id" = ${scope.categoryId} AND c."deletedAt" IS NULL
    `);
    return (result.rows as ScopeRow[])[0] ?? null;
  }

  /** UI labels for tag-backed values come from the live Tag rows, never duplicated in code. */
  async function tagLabels(): Promise<Map<string, Map<string, string>>> {
    const result = await database.execute(
      sql`SELECT "type", "slug", "label" FROM "Tag" WHERE "deletedAt" IS NULL`,
    );
    const byType = new Map<string, Map<string, string>>();
    for (const row of result.rows as TagLabelRow[]) {
      const forType = byType.get(row.type) ?? new Map<string, string>();
      forType.set(row.slug, row.label);
      byType.set(row.type, forType);
    }
    return byType;
  }

  async function facetGroups(query: ListingQuery): Promise<FacetGroup[]> {
    const scopeRow = await scopeSlugs(query.scope);
    // `toys` is the reserved slug (AMENDMENT-02 §2). No rows at launch — dormant, not deleted.
    const isToysScope =
      query.scope.kind === 'CATEGORY'
        ? scopeRow?.slug === 'toys'
        : query.scope.kind === 'SUBCATEGORY'
          ? scopeRow?.parentSlug === 'toys'
          : false;

    const plans = groupPlans(query.scope.kind, isToysScope);
    const labels = await tagLabels();

    const groups = await Promise.all(
      plans.map(async (plan): Promise<FacetGroup | null> => {
        let counts: Map<string, number>;
        let labelByValue: ReadonlyMap<string, string>;
        switch (plan.param) {
          case 'availability':
            counts = await availabilityCounts(query);
            // The derived availability-type Tag carries the vocabulary's UI labels.
            labelByValue = labels.get('availability-type') ?? new Map<string, string>();
            break;
          case 'orientation':
            counts = await orientationCounts(query);
            labelByValue = new Map(Object.entries(ORIENTATION_LABELS));
            break;
          case 'gifting':
            counts = await giftingCounts(query);
            labelByValue = new Map([['gift-ready', 'Gift-ready']]);
            break;
          case 'under-3':
            counts = await underThreeCounts(query);
            labelByValue = new Map([['true', 'Suitable for under 3']]);
            break;
          default:
            counts = await tagCounts(query, plan.param);
            labelByValue = labels.get(plan.param) ?? new Map<string, string>();
        }
        return buildGroup(
          plan,
          counts,
          labelByValue,
          query.facets.values[plan.param] ?? [],
          query.currency,
        );
      }),
    );

    return groups.filter((group): group is FacetGroup => group !== null);
  }

  return {
    async listProducts(query: ListingQuery): Promise<ListingResult> {
      const totalCount = await countProducts(query, null);
      const pageCount = Math.ceil(totalCount / PAGE_SIZE);

      // §2.3 Pagination: 1-based; page <= 0, non-integer or past the end is an EMPTY result
      // with correct counts — never a throw, never a SQL error (a forged ?page= cannot 500
      // the PLP).
      const pageIsValid = Number.isInteger(query.page) && query.page >= 1;
      const pastTheEnd = pageIsValid && query.page > 1 && query.page > pageCount;

      let cards: ProductCardView[] = [];
      if (pageIsValid && !pastTheEnd && totalCount > 0) {
        const offset = (query.page - 1) * PAGE_SIZE;
        const pinning = pinningApplies(query.scope, query.sort);
        const result = await database.execute(sql`
          SELECT ${CARD_ROW_SELECT}
          FROM "Product" p
          ${cardRowJoins(query.currency)}
          WHERE ${listingWhere(query, null)}
          ORDER BY ${orderByClause(query.sort, pinning)}
          LIMIT ${PAGE_SIZE} OFFSET ${offset}
        `);
        cards = (result.rows as CardRow[]).map((row) => toCard(row, query.currency));
      }

      return {
        cards,
        totalCount,
        pageCount,
        facetGroups: await facetGroups(query),
      };
    },

    async countWithFacetParamDropped(
      query: ListingQuery,
    ): Promise<Readonly<Record<string, number>>> {
      // FLOW-02.6: one count per ACTIVE param, with that WHOLE param removed. The candidate
      // list (and the band/range collapse into `price`) comes from core/catalog/zero-results —
      // never re-derived here.
      const params = relaxationCandidateParams(query.facets);
      const entries = await Promise.all(
        params.map(async (param) => {
          const exclude: ExcludableParam =
            param === PRICE_PARAM ? PRICE_PARAM : (param as FacetParam);
          return [param, await countProducts(query, exclude)] as const;
        }),
      );
      return Object.fromEntries(entries);
    },
  };
}

/** The default instance, on the pooled client — these are request-path reads (canon §8). */
export const catalogListingRepository: CatalogListingRepository = createCatalogListingRepository();
