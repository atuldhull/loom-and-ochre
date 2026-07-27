import { istEpochDay } from '@repo/core';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';

import { db, pools } from '../client';
import { capacityBooking } from '../schema/capacity';
import { cart, reservation } from '../schema/cart';
import {
  edition,
  piece,
  product,
  productToySafety,
  productVariant,
  variantPrice,
} from '../schema/catalogue';
import { customer } from '../schema/customer';
import { coa, shipment } from '../schema/fulfilment';
import { inventoryItem } from '../schema/inventory';
import { media } from '../schema/media';
import { setting } from '../schema/ops';
import { order, orderLine } from '../schema/orders';
import { payment, refund } from '../schema/payments';
import { category, collection, collectionMember, productTag, tag } from '../schema/taxonomy';
import { ARTISAN_PORTRAIT_MEDIA_ID, ARTISAN_SETTINGS } from './data/artisan';
import { isoMonthOfEpochDay, seedCapacityBookingId } from './data/capacity';
import { SEED_CATEGORIES, seedCategoryId } from './data/categories';
import { SEED_COLLECTIONS, seedCollectionId } from './data/collections';
import { SEED_CUSTOMER, seedCustomerId } from './data/customer';
import { buildSeedMediaRows, seedCollectionHeroMediaId } from './data/media';
import {
  ORDER_LINE_SNAPSHOTS,
  ORDER_MONEY,
  ORDER_NUMBER_N,
  seedOrderId,
  seedOrderLineId,
  SOLD_PRODUCT_SLUG,
} from './data/orders';
import { SEED_PIECE_FIXTURES, seedCoaId, seedPieceId } from './data/pieces';
import {
  SEED_PRODUCTS,
  defaultVariant,
  seedEditionId,
  seedProductId,
  seedVariantId,
} from './data/products';
import { DERIVED_TAG_TYPES, SEED_TAGS, seedTagId } from './data/tags';
import { AVAILABILITY_TAG_SLUG, priceBandSlug, productTagRefs } from './derive-tags';
import { seedToday } from './clock';
import { seedHumanCode } from './human-codes';

/**
 * `pnpm db:verify-seed` — READ-ONLY: it never writes. Prints a stable, deterministic report
 * (fixed order, no timestamps — diffable across runs, NFR-OPS-006) and exits 1 if any named
 * assertion fails. 06b/06c/06d APPEND their assertions to this list; do not rewrite it.
 *
 * Every count is scoped to the rows the seed owns (deterministic ids / canon slugs), never
 * to bare table totals: the integration suite runs fixture rows in parallel against the same
 * database, and a report that counted a transient fixture would flake. On a freshly reset,
 * freshly seeded database the seed's rows ARE the table, so the scoped counts and the
 * acceptance criteria's "exactly 13 / exactly 62 rows" are the same number there.
 */

type Assertion = { name: string; actual: string; expected: string };
const assertions: Assertion[] = [];
const infos: string[] = [];

function assert(name: string, actual: string | number, expected: string | number): void {
  assertions.push({ name, actual: String(actual), expected: String(expected) });
}

/** One stable digest over sorted row lines — identical ids or it does not match. */
function digest(lines: string[]): string {
  const sorted = [...lines].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash('sha256').update(sorted.join('\n')).digest('hex');
}

// Reserved slugs — never Categories: the OQ-10 future lines, the "The Studio" namespace,
// and the five retired canon-§4.1 L1s plus their nineteen leaves (AMENDMENT-02 §2 —
// deferred, NOT deleted; the slugs are never reassigned).
const RESERVED_SLUGS = [
  // OQ-10 future lines + the URL namespace
  'jewellery',
  'stationery',
  'apparel',
  'kits-and-patterns',
  'the-studio',
  // The five retired canon-§4.1 L1s…
  'paintings',
  'wool-crafts',
  'crochet',
  'toys',
  'home-decor',
  // …and their nineteen retired leaves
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

const TAG_TYPE_EXPECTATIONS: readonly { type: string; count: number }[] = [
  { type: 'material', count: 9 },
  { type: 'technique', count: 8 },
  { type: 'colour-family', count: 10 },
  { type: 'room', count: 7 },
  { type: 'occasion', count: 7 },
  { type: 'size-class', count: 5 },
  { type: 'price-band', count: 6 },
  { type: 'availability-type', count: 5 },
  { type: 'care', count: 5 },
];

const SEQUENCES = [
  'coa_number_seq',
  'commission_ref_seq',
  'edition_code_seq',
  'order_number_seq',
  'piece_code_seq',
];

try {
  // ── Categories (AMENDMENT-02 §2 — phase 06a AC 4) ─────────────────────────────────────
  const categoryIds = SEED_CATEGORIES.map((row) => seedCategoryId(row.slug));
  const categoryRows = await db
    .select({
      id: category.id,
      slug: category.slug,
      parentId: category.parentId,
      depth: category.depth,
      position: category.position,
      heroMediaId: category.heroMediaId,
    })
    .from(category)
    .where(and(inArray(category.id, categoryIds), isNull(category.deletedAt)));

  assert('category.total', categoryRows.length, 13);
  assert('category.depth1', categoryRows.filter((row) => row.depth === 1).length, 3);
  assert('category.depth2', categoryRows.filter((row) => row.depth === 2).length, 10);
  assert(
    'category.heroMediaId.set',
    categoryRows.filter((row) => row.heroMediaId !== null).length,
    0,
  );

  const reservedRows = await db
    .select({ slug: category.slug })
    .from(category)
    .where(and(inArray(category.slug, RESERVED_SLUGS), isNull(category.deletedAt)));
  assert('category.reserved-slugs.present', reservedRows.length, 0);

  const expectedCategoryDigest = digest(
    SEED_CATEGORIES.map(
      (row) =>
        `${seedCategoryId(row.slug)}|${row.slug}|${String(row.depth)}|` +
        `${row.parentSlug === null ? '-' : seedCategoryId(row.parentSlug)}|${String(row.position)}`,
    ),
  );
  const actualCategoryDigest = digest(
    categoryRows.map(
      (row) =>
        `${row.id}|${row.slug}|${String(row.depth)}|${row.parentId ?? '-'}|${String(row.position)}`,
    ),
  );
  assert('category.digest', actualCategoryDigest, expectedCategoryDigest);

  // ── Tags (AMENDMENT-02 §3 — phase 06a AC 5) ───────────────────────────────────────────
  const tagIds = SEED_TAGS.map((row) => seedTagId(row.type, row.slug));
  const tagRows = await db
    .select({
      id: tag.id,
      type: tag.type,
      slug: tag.slug,
      label: tag.label,
      isDerived: tag.isDerived,
    })
    .from(tag)
    .where(and(inArray(tag.id, tagIds), isNull(tag.deletedAt)));

  assert('tag.total', tagRows.length, 62);
  for (const expectation of TAG_TYPE_EXPECTATIONS) {
    assert(
      `tag.${expectation.type}`,
      tagRows.filter((row) => row.type === expectation.type).length,
      expectation.count,
    );
  }

  // TSG-03: the withdrawn care tag must not exist as ANY live row, seed-owned or not.
  const withdrawnRows = await db
    .select({ id: tag.id })
    .from(tag)
    .where(and(eq(tag.type, 'care'), eq(tag.slug, 'not-suitable-under-3'), isNull(tag.deletedAt)));
  assert('tag.care.not-suitable-under-3.present', withdrawnRows.length, 0);

  assert(
    'tag.isDerived.mismatches',
    tagRows.filter((row) => row.isDerived !== DERIVED_TAG_TYPES.includes(row.type)).length,
    0,
  );

  const expectedTagDigest = digest(
    SEED_TAGS.map(
      (row) =>
        `${seedTagId(row.type, row.slug)}|${row.type}|${row.slug}|${row.label}|` +
        `${String(DERIVED_TAG_TYPES.includes(row.type))}`,
    ),
  );
  const actualTagDigest = digest(
    tagRows.map((row) => `${row.id}|${row.type}|${row.slug}|${row.label}|${String(row.isDerived)}`),
  );
  assert('tag.digest', actualTagDigest, expectedTagDigest);

  // ── Products (phase 06b AC 3–8) — every count scoped to the seed's deterministic ids ──
  const productIds = SEED_PRODUCTS.map((row) => seedProductId(row.slug));
  const productRows = await db
    .select({
      id: product.id,
      slug: product.slug,
      availabilityType: product.availabilityType,
      categoryId: product.categoryId,
      status: product.status,
      subtitle: product.subtitle,
      capacitySlotsPerMonth: product.capacitySlotsPerMonth,
      editionId: product.editionId,
      editionNumber: product.editionNumber,
      hsCode: product.hsCode,
      countryOfOrigin: product.countryOfOrigin,
      materialsDeclaration: product.materialsDeclaration,
      netWeightGrams: product.netWeightGrams,
      customsValueUsdMinor: product.customsValueUsdMinor,
      siblingOfProductId: product.siblingOfProductId,
      soldAt: product.soldAt,
      featuredScore: product.featuredScore,
      pinnedPosition: product.pinnedPosition,
      batchSize: product.batchSize,
      leadTimeDays: product.leadTimeDays,
      leadTimeWhy: product.leadTimeWhy,
      provenanceItemsJson: product.provenanceItemsJson,
    })
    .from(product)
    .where(and(inArray(product.id, productIds), isNull(product.deletedAt)));

  assert('product.total', productRows.length, 43);
  assert(
    'product.status.published',
    productRows.filter((row) => row.status === 'PUBLISHED').length,
    42,
  );
  const draftRows = productRows.filter((row) => row.status === 'DRAFT');
  assert('product.status.draft', draftRows.length, 1);
  assert(
    'product.draft.slug',
    draftRows.map((row) => row.slug).join(','),
    'kohbar-study-in-red-ochre',
  );

  // The AMENDMENT-02 §5 gallery mix + phase 9a's one LIMITED_STOCK print run — 27/6/5/0/5.
  const byAvailability = (type: string): number =>
    productRows.filter((row) => row.availabilityType === type).length;
  assert('product.availability.one-of-a-kind', byAvailability('ONE_OF_A_KIND'), 27);
  assert('product.availability.limited-stock', byAvailability('LIMITED_STOCK'), 6);
  assert('product.availability.made-to-order', byAvailability('MADE_TO_ORDER'), 5);
  assert('product.availability.pre-order', byAvailability('PRE_ORDER'), 0);
  assert('product.availability.sold-archived', byAvailability('SOLD_ARCHIVED'), 5);
  assert(
    'product.sold.soldat.missing',
    productRows.filter((row) => row.availabilityType === 'SOLD_ARCHIVED' && row.soldAt === null)
      .length,
    0,
  );

  // Every Product sits on a leaf; all 10 leaves and all 3 traditions are used (AC 3).
  const categoryById = new Map(
    SEED_CATEGORIES.map((row) => [seedCategoryId(row.slug), row] as const),
  );
  const usedLeaves = new Set<string>();
  const usedL1s = new Set<string>();
  let nonLeafAttachments = 0;
  for (const row of productRows) {
    const cat = categoryById.get(row.categoryId);
    if (cat === undefined || cat.depth !== 2 || cat.parentSlug === null) {
      nonLeafAttachments += 1;
      continue;
    }
    usedLeaves.add(cat.slug);
    usedL1s.add(cat.parentSlug);
  }
  assert('product.category.non-leaf', nonLeafAttachments, 0);
  assert('product.category.leaves-used', usedLeaves.size, 10);
  assert('product.category.traditions-used', usedL1s.size, 3);

  // TSG dormancy (AC 6): the child-safety facts moved to the 1:1 ProductToySafety table
  // (phase 35a). The paintings-first catalogue has no `toys` leaves, so NO seeded Product has
  // a ProductToySafety row — dormant, not deleted.
  const toySafetyRows = await db
    .select({ productId: productToySafety.productId })
    .from(productToySafety)
    .where(inArray(productToySafety.productId, productIds));
  assert('product.toy-safety.rows', toySafetyRows.length, 0);

  // Customs (AC 5): phase 35a relaxed the six columns to NULL-able (a DRAFT has none yet), but
  // the seed still writes all six on every row — a null here is a violation, 9701 family, IN.
  assert(
    'product.customs.violations',
    productRows.filter(
      (row) =>
        row.hsCode === null ||
        !row.hsCode.startsWith('9701') ||
        row.countryOfOrigin !== 'IN' ||
        row.materialsDeclaration === null ||
        row.materialsDeclaration.length === 0 ||
        row.netWeightGrams === null ||
        row.netWeightGrams <= 0 ||
        row.customsValueUsdMinor === null ||
        row.customsValueUsdMinor <= 0n,
    ).length,
    0,
  );

  assert(
    'product.subtitle.blank.published',
    productRows.filter((row) => row.status === 'PUBLISHED' && row.subtitle === null).length,
    1,
  );
  assert(
    'product.sibling-links',
    productRows.filter((row) => row.siblingOfProductId !== null).length,
    2,
  );

  const expectedProductDigest = digest(
    SEED_PRODUCTS.map(
      (row) =>
        `${seedProductId(row.slug)}|${row.slug}|${row.availabilityType}|${row.status}|` +
        `${seedCategoryId(row.categorySlug)}|${row.editionNumber === null ? '-' : String(row.editionNumber)}`,
    ),
  );
  const actualProductDigest = digest(
    productRows.map(
      (row) =>
        `${row.id}|${row.slug}|${row.availabilityType}|${row.status}|${row.categoryId}|` +
        `${row.editionNumber === null ? '-' : String(row.editionNumber)}`,
    ),
  );
  assert('product.digest', actualProductDigest, expectedProductDigest);

  // ── The Edition (AC 10 — DM-13) ────────────────────────────────────────────────────────
  const prefixRows = await db
    .select({ valueJson: setting.valueJson })
    .from(setting)
    .where(
      and(
        eq(setting.key, 'humanCodePrefix'),
        eq(setting.scope, 'GLOBAL'),
        isNull(setting.deletedAt),
      ),
    );
  const rawPrefix = prefixRows[0]?.valueJson;
  const prefix = typeof rawPrefix === 'string' ? rawPrefix : '';
  assert('setting.humanCodePrefix.present', prefix.length > 0 ? 'yes' : 'no', 'yes');

  const editionRows = await db
    .select({ editionCode: edition.editionCode, editionSize: edition.editionSize })
    .from(edition)
    .where(and(eq(edition.id, seedEditionId()), isNull(edition.deletedAt)));
  assert('edition.total', editionRows.length, 1);
  assert('edition.size', editionRows[0]?.editionSize ?? -1, 12);
  assert(
    'edition.code',
    editionRows[0]?.editionCode ?? '-',
    prefix.length > 0 ? seedHumanCode(prefix, 'EDITION', 1) : '-',
  );
  const memberRows = productRows.filter((row) => row.editionId !== null);
  assert('edition.members', memberRows.length, 4);
  assert(
    'edition.member-numbers',
    memberRows
      .map((row) => row.editionNumber ?? -1)
      .sort((a, b) => a - b)
      .join(','),
    '1,3,7,12',
  );
  assert(
    'edition.members.sold',
    memberRows.filter((row) => row.availabilityType === 'SOLD_ARCHIVED').length,
    1,
  );

  // ── Variants and prices (AC 7 — D1, DM-01, DM-12) ─────────────────────────────────────
  const variantKeyById = new Map<string, { productSlug: string; variantSlug: string }>();
  for (const fixture of SEED_PRODUCTS) {
    for (const variant of fixture.variants) {
      variantKeyById.set(seedVariantId(fixture.slug, variant.variantSlug), {
        productSlug: fixture.slug,
        variantSlug: variant.variantSlug,
      });
    }
  }
  const variantIds = [...variantKeyById.keys()];
  const variantRows = await db
    .select({
      id: productVariant.id,
      productId: productVariant.productId,
      isDefault: productVariant.isDefault,
    })
    .from(productVariant)
    .where(and(inArray(productVariant.id, variantIds), isNull(productVariant.deletedAt)));
  assert('variant.total', variantRows.length, 46);

  const defaultsByProduct = new Map<string, number>();
  const variantsByProduct = new Map<string, number>();
  for (const row of variantRows) {
    variantsByProduct.set(row.productId, (variantsByProduct.get(row.productId) ?? 0) + 1);
    if (row.isDefault) {
      defaultsByProduct.set(row.productId, (defaultsByProduct.get(row.productId) ?? 0) + 1);
    }
  }
  assert(
    'variant.default.violations',
    productIds.filter((id) => (defaultsByProduct.get(id) ?? 0) !== 1).length,
    0,
  );
  // Two by design: 06b's two-variant en-dash fixture (a-kohbar-painted-to-order) and 9a's
  // three-variant selector fixture (churning-of-the-ocean-print-run).
  assert(
    'variant.multi-variant-products',
    [...variantsByProduct.values()].filter((count) => count > 1).length,
    2,
  );

  const priceRows = await db
    .select({
      variantId: variantPrice.variantId,
      currency: variantPrice.currency,
      priceMinor: variantPrice.priceMinor,
      costFloorMinor: variantPrice.costFloorMinor,
    })
    .from(variantPrice)
    .where(and(inArray(variantPrice.variantId, variantIds), isNull(variantPrice.deletedAt)));
  const expectedPriceCount = SEED_PRODUCTS.reduce(
    (total, fixture) =>
      total + fixture.variants.reduce((n, variant) => n + variant.prices.length, 0),
    0,
  );
  assert('price.total', priceRows.length, expectedPriceCount);

  const inrByVariant = new Map<string, bigint>();
  const currenciesByVariant = new Map<string, Set<string>>();
  let nonPositivePrices = 0;
  let inrCostFloorViolations = 0;
  for (const row of priceRows) {
    if (row.priceMinor <= 0n) nonPositivePrices += 1;
    const set = currenciesByVariant.get(row.variantId) ?? new Set<string>();
    set.add(row.currency);
    currenciesByVariant.set(row.variantId, set);
    if (row.currency === 'INR') {
      inrByVariant.set(row.variantId, row.priceMinor);
      // §2.2: costFloorMinor is SET on INR rows, > 0 and strictly < priceMinor.
      if (
        row.costFloorMinor === null ||
        row.costFloorMinor <= 0n ||
        row.costFloorMinor >= row.priceMinor
      ) {
        inrCostFloorViolations += 1;
      }
    }
  }
  assert('price.inr.missing', variantIds.filter((id) => !inrByVariant.has(id)).length, 0);
  assert('price.non-positive', nonPositivePrices, 0);
  assert('price.costfloor.inr.violations', inrCostFloorViolations, 0);

  const fullCurrencyProducts = new Set<string>();
  for (const [variantId, currencies] of currenciesByVariant) {
    if (['INR', 'USD', 'GBP', 'EUR'].every((currency) => currencies.has(currency))) {
      const key = variantKeyById.get(variantId);
      if (key !== undefined) fullCurrencyProducts.add(key.productSlug);
    }
  }
  assert('price.multi-currency.products', fullCurrencyProducts.size, 9);

  const defaultInrByProductId = new Map<string, bigint>();
  for (const fixture of SEED_PRODUCTS) {
    const id = seedVariantId(fixture.slug, defaultVariant(fixture).variantSlug);
    const dbPrice = inrByVariant.get(id);
    if (dbPrice !== undefined) defaultInrByProductId.set(seedProductId(fixture.slug), dbPrice);
  }
  assert(
    'price.bands.covered',
    new Set([...defaultInrByProductId.values()].map((price) => priceBandSlug(price))).size,
    6,
  );
  assert(
    'price.published.under-3000',
    productRows.filter((row) => {
      const price = defaultInrByProductId.get(row.id);
      return row.status === 'PUBLISHED' && price !== undefined && price < 300000n;
    }).length,
    6,
  );
  assert(
    'price.lakh-default.count',
    [...defaultInrByProductId.values()].filter((price) => price === 12000000n).length,
    1,
  );

  // ── ProductTags (AC 4 — §2.4 cardinality, derived tags) ───────────────────────────────
  const tagRefById = new Map(
    SEED_TAGS.map((row) => [seedTagId(row.type, row.slug), { type: row.type, slug: row.slug }]),
  );
  const productTagRows = await db
    .select({ productId: productTag.productId, tagId: productTag.tagId })
    .from(productTag)
    .where(inArray(productTag.productId, productIds));

  const tagsByProduct = new Map<string, { type: string; slug: string }[]>();
  let unknownTagLinks = 0;
  for (const row of productTagRows) {
    const ref = tagRefById.get(row.tagId);
    if (ref === undefined) {
      unknownTagLinks += 1;
      continue;
    }
    const list = tagsByProduct.get(row.productId) ?? [];
    list.push(ref);
    tagsByProduct.set(row.productId, list);
  }
  assert('producttag.unknown-tags', unknownTagLinks, 0);

  let cardinalityViolations = 0;
  let availabilityMismatches = 0;
  let priceBandMismatches = 0;
  let limitedWithoutGiclee = 0;
  for (const row of productRows) {
    const refs = tagsByProduct.get(row.id) ?? [];
    const ofType = (type: string): string[] =>
      refs.filter((ref) => ref.type === type).map((ref) => ref.slug);
    if (
      ofType('material').length < 1 ||
      ofType('technique').length < 1 ||
      ofType('colour-family').length < 1 ||
      ofType('colour-family').length > 3 ||
      ofType('size-class').length !== 1 ||
      ofType('price-band').length !== 1 ||
      ofType('availability-type').length !== 1
    ) {
      cardinalityViolations += 1;
    }
    if (ofType('availability-type').join(',') !== AVAILABILITY_TAG_SLUG[row.availabilityType]) {
      availabilityMismatches += 1;
    }
    const bandPrice = defaultInrByProductId.get(row.id);
    if (bandPrice === undefined || ofType('price-band').join(',') !== priceBandSlug(bandPrice)) {
      priceBandMismatches += 1;
    }
    if (row.availabilityType === 'LIMITED_STOCK' && !ofType('technique').includes('giclee-print')) {
      limitedWithoutGiclee += 1;
    }
  }
  assert('producttag.cardinality.violations', cardinalityViolations, 0);
  assert('producttag.availability.mismatches', availabilityMismatches, 0);
  assert('producttag.price-band.mismatches', priceBandMismatches, 0);
  assert('producttag.limited.giclee.missing', limitedWithoutGiclee, 0);
  assert(
    'producttag.total',
    productTagRows.length,
    SEED_PRODUCTS.reduce((total, fixture) => total + productTagRefs(fixture).length, 0),
  );

  // ── Stock (AC 8 — §2.3) ───────────────────────────────────────────────────────────────
  const inventoryRows = await db
    .select({
      variantId: inventoryItem.variantId,
      quantity: inventoryItem.quantity,
      reservedQuantity: inventoryItem.reservedQuantity,
      trackInventory: inventoryItem.trackInventory,
    })
    .from(inventoryItem)
    .where(and(inArray(inventoryItem.variantId, variantIds), isNull(inventoryItem.deletedAt)));
  assert('inventory.total', inventoryRows.length, 46);
  // Phase 7B §2.2: reservedQuantity is 0 everywhere EXCEPT the one badge fixture —
  // gond-birds-giclee-run at 2 of quantity 6 (available = 4 of batchSize 12). Real
  // Reservation rows are still phase 20's (reservation.on-seed-variants stays 0 below).
  assert(
    'inventory.reserved.nonzero',
    inventoryRows
      .filter((row) => row.reservedQuantity !== 0)
      .map(
        (row) =>
          `${variantKeyById.get(row.variantId)?.productSlug ?? '?'}=${String(row.reservedQuantity)}`,
      )
      .sort()
      .join(' '),
    'gond-birds-giclee-run=2',
  );

  const availabilityByProductSlug = new Map(
    SEED_PRODUCTS.map((row) => [row.slug, row.availabilityType] as const),
  );
  let ooakQuantityViolations = 0;
  let soldQuantityViolations = 0;
  let mtoViolations = 0;
  const limitedQuantities: string[] = [];
  for (const row of inventoryRows) {
    const key = variantKeyById.get(row.variantId);
    if (key === undefined) continue;
    const availability = availabilityByProductSlug.get(key.productSlug);
    if (availability === 'ONE_OF_A_KIND' && row.quantity !== 1) ooakQuantityViolations += 1;
    if (availability === 'SOLD_ARCHIVED' && row.quantity !== 0) soldQuantityViolations += 1;
    if (availability === 'MADE_TO_ORDER' && row.trackInventory) mtoViolations += 1;
    if (availability === 'LIMITED_STOCK') {
      limitedQuantities.push(`${key.productSlug}=${String(row.quantity)}`);
    }
  }
  assert('inventory.ooak.quantity.violations', ooakQuantityViolations, 0);
  assert('inventory.sold.quantity.violations', soldQuantityViolations, 0);
  assert('inventory.mto.track.violations', mtoViolations, 0);
  assert(
    'inventory.mto.capacity.missing',
    productRows.filter(
      (row) => row.availabilityType === 'MADE_TO_ORDER' && row.capacitySlotsPerMonth === null,
    ).length,
    0,
  );
  assert(
    'inventory.mto.capacity-one',
    productRows.filter(
      (row) => row.availabilityType === 'MADE_TO_ORDER' && row.capacitySlotsPerMonth === 1,
    ).length,
    1,
  );
  // NN-02: the five badge-boundary quantities, pinned by slug (phase 07 AC 5 tests them),
  // plus 9a's three-variant fixture — one variant per line, so its three quantities
  // (3 / 0 out-of-stock / 2) each print under the one product slug.
  assert(
    'inventory.limited.quantities',
    limitedQuantities.sort().join(' '),
    [
      'churning-of-the-ocean-print-run=0',
      'churning-of-the-ocean-print-run=2',
      'churning-of-the-ocean-print-run=3',
      'festival-elephants-giclee-run=5',
      'gond-birds-giclee-run=6',
      'gond-night-sky-giclee-run=9',
      'kalamkari-panel-giclee-run=1',
      'tree-of-life-giclee-print-run=4',
    ].join(' '),
  );

  // ── The 7B listing columns (phase 07b §2.1/§2.2) ──────────────────────────────────────
  // batchSize: exactly the five LIMITED_STOCK giclée runs carry the original 12; no one else.
  assert(
    'product.batch-size',
    productRows
      .filter((row) => row.batchSize !== null)
      .map((row) => `${row.slug}=${String(row.batchSize)}`)
      .sort()
      .join(' '),
    [
      'festival-elephants-giclee-run=12',
      'gond-birds-giclee-run=12',
      'gond-night-sky-giclee-run=12',
      'kalamkari-panel-giclee-run=12',
      'tree-of-life-giclee-print-run=12',
    ].join(' '),
  );
  // pinnedPosition: exactly one pinned fixture, on a leaf, for the §6.6.3 scoped-pinning test.
  assert(
    'product.pinned',
    productRows
      .filter((row) => row.pinnedPosition !== null)
      .map((row) => `${row.slug}=${String(row.pinnedPosition)}`)
      .sort()
      .join(' '),
    'sita-in-the-grove=1',
  );
  // featuredScore is backfilled with the pure §6.5.2 function. Raw values move day to day
  // (the freshness component — the 06b publishedAt posture), so only stable PROPERTIES are
  // asserted: every SOLD_ARCHIVED score is dominated by doctrine's −1000, and no live
  // published Product is negative.
  assert(
    'product.featured-score.sold.dominated',
    productRows.filter(
      (row) => row.availabilityType === 'SOLD_ARCHIVED' && row.featuredScore > -900,
    ).length,
    0,
  );
  assert(
    'product.featured-score.live.negative',
    productRows.filter(
      (row) =>
        row.status === 'PUBLISHED' &&
        row.availabilityType !== 'SOLD_ARCHIVED' &&
        row.featuredScore < 0,
    ).length,
    0,
  );
  // The #1 (+40) feeder is LIVE: every member of an isFeatured Collection scores >= 40.
  // (Membership is read from the DB rows below; sold members would be dominated by −1000,
  // and none of the three featured Collections carries a sold member — asserted in 06c.)
  assert(
    'product.featured-score.collection-floor.violations',
    productRows.filter((row) => {
      const inFeatured = SEED_COLLECTIONS.filter((entry) => entry.isFeatured).some((entry) =>
        entry.memberSlugs.includes(row.slug),
      );
      return inFeatured && row.availabilityType !== 'SOLD_ARCHIVED' && row.featuredScore < 40;
    }).length,
    0,
  );

  // ── Phase 9a — leadTimeWhy and the CapacityBooking fixtures (§2.4) ────────────────────
  // AC-PDP-07: every MADE_TO_ORDER fixture has leadTimeDays > 5 and therefore carries a
  // non-null, non-blank why line; nothing else does.
  assert(
    'product.lead-time-why.mto.missing',
    productRows.filter(
      (row) =>
        row.availabilityType === 'MADE_TO_ORDER' &&
        row.leadTimeDays > 5 &&
        (row.leadTimeWhy === null || row.leadTimeWhy.trim().length === 0),
    ).length,
    0,
  );
  assert(
    'product.lead-time-why.non-mto',
    productRows.filter(
      (row) => row.availabilityType !== 'MADE_TO_ORDER' && row.leadTimeWhy !== null,
    ).length,
    0,
  );
  // The three fixture bookings, all OPEN, all in the seed-day's IST month: the lotus
  // pichwai's 1-slot month is FULL (slotsRemainingThisMonth = 0) and the godna study keeps
  // EXACTLY 4 of its 6 (the two capacity badge states, phase 9a §2.4).
  const seedMonth = isoMonthOfEpochDay(istEpochDay(seedToday()));
  const bookingIds = [
    seedCapacityBookingId('a-lotus-pichwai-to-order', 1),
    seedCapacityBookingId('a-small-godna-study-to-order', 1),
    seedCapacityBookingId('a-small-godna-study-to-order', 2),
  ];
  const bookingRows = await db
    .select({
      id: capacityBooking.id,
      productId: capacityBooking.productId,
      isoMonth: capacityBooking.isoMonth,
      isoWeek: capacityBooking.isoWeek,
      orderLineId: capacityBooking.orderLineId,
      releasedAt: capacityBooking.releasedAt,
    })
    .from(capacityBooking)
    .where(inArray(capacityBooking.id, bookingIds));
  assert('capacity.bookings.total', bookingRows.length, 3);
  assert('capacity.bookings.open', bookingRows.filter((row) => row.releasedAt === null).length, 3);
  assert(
    'capacity.bookings.month',
    bookingRows.filter((row) => row.isoMonth !== seedMonth).length,
    0,
  );
  assert(
    'capacity.bookings.line-less',
    bookingRows.filter((row) => row.orderLineId !== null).length,
    0,
  );
  const openBookingsFor = (slug: string): number =>
    bookingRows.filter((row) => row.productId === seedProductId(slug) && row.releasedAt === null)
      .length;
  assert('capacity.lotus.slots-remaining', 1 - openBookingsFor('a-lotus-pichwai-to-order'), 0);
  assert('capacity.godna.slots-remaining', 6 - openBookingsFor('a-small-godna-study-to-order'), 4);
  // The 9a three-variant fixture (§2.4): three live variants, exactly one out of stock, a
  // distinct variantSlug on each, and a null batchSize (AC 3's no-denominator case).
  const churningVariantIds = (
    SEED_PRODUCTS.find((row) => row.slug === 'churning-of-the-ocean-print-run')?.variants ?? []
  ).map((variant) => seedVariantId('churning-of-the-ocean-print-run', variant.variantSlug));
  assert('variant.churning.count', churningVariantIds.length, 3);
  assert(
    'inventory.churning.out-of-stock',
    inventoryRows.filter((row) => churningVariantIds.includes(row.variantId) && row.quantity === 0)
      .length,
    1,
  );
  // The delivery-promise Settings (NN-07, migration 0019): present with the seeded types.
  const promiseSettings = await db
    .select({ key: setting.key, valueJson: setting.valueJson })
    .from(setting)
    .where(
      and(
        inArray(setting.key, ['deliveryBufferDays', 'studioClosureDates', 'mtoHorizonMonths']),
        eq(setting.scope, 'GLOBAL'),
        isNull(setting.deletedAt),
      ),
    );
  assert(
    'setting.delivery-promise.keys',
    promiseSettings
      .map((row) => `${row.key}=${JSON.stringify(row.valueJson)}`)
      .sort()
      .join(' '),
    ['deliveryBufferDays=2', 'mtoHorizonMonths=3', 'studioClosureDates=[]'].join(' '),
  );

  // ── Pieces and COAs (AC 9 — DM-08, canon #32) ─────────────────────────────────────────
  const pieceIds = SEED_PIECE_FIXTURES.map(({ product: fixture }) => seedPieceId(fixture.slug));
  const pieceRows = await db
    .select({
      id: piece.id,
      pieceCode: piece.pieceCode,
      uniqueNotes: piece.uniqueNotes,
      coaId: piece.coaId,
      soldOrderLineId: piece.soldOrderLineId,
    })
    .from(piece)
    .where(and(inArray(piece.id, pieceIds), isNull(piece.deletedAt)));
  assert('piece.total', pieceRows.length, 32);
  assert(
    'piece.uniqueNotes.blank',
    pieceRows.filter((row) => row.uniqueNotes === null || row.uniqueNotes.length === 0).length,
    0,
  );
  // Exactly ONE Piece in the seed is sold through the site (06d — LO-10001); the other four
  // SOLD_ARCHIVED Pieces were sold before the site existed and honestly keep null.
  assert(
    'piece.soldOrderLineId.set',
    pieceRows.filter((row) => row.soldOrderLineId !== null).length,
    1,
  );

  const coaRows = await db
    .select({ id: coa.id, pieceId: coa.pieceId, coaNumber: coa.coaNumber })
    .from(coa)
    .where(
      and(
        inArray(
          coa.id,
          SEED_PIECE_FIXTURES.map(({ product: fixture }) => seedCoaId(fixture.slug)),
        ),
        isNull(coa.deletedAt),
      ),
    );
  assert('coa.total', coaRows.length, 32);

  let pieceCoaMismatches = 0;
  const coaById = new Map(coaRows.map((row) => [row.id, row]));
  for (const { product: fixture } of SEED_PIECE_FIXTURES) {
    const pieceRow = pieceRows.find((row) => row.id === seedPieceId(fixture.slug));
    const coaRow = coaById.get(seedCoaId(fixture.slug));
    if (
      pieceRow === undefined ||
      coaRow === undefined ||
      pieceRow.coaId !== coaRow.id ||
      coaRow.pieceId !== pieceRow.id
    ) {
      pieceCoaMismatches += 1;
    }
  }
  assert('piece.coa.mismatches', pieceCoaMismatches, 0);

  if (prefix.length > 0) {
    const expectedPieceCodes = digest(
      SEED_PIECE_FIXTURES.map(({ n }) => seedHumanCode(prefix, 'PIECE', n)),
    );
    const expectedCoaNumbers = digest(
      SEED_PIECE_FIXTURES.map(({ n }) => seedHumanCode(prefix, 'COA', n)),
    );
    assert('piece.codes.digest', digest(pieceRows.map((row) => row.pieceCode)), expectedPieceCodes);
    assert('coa.numbers.digest', digest(coaRows.map((row) => row.coaNumber)), expectedCoaNumbers);
  }

  // ── Media (phase 06c AC 2/AC 3 — the 8-shot recipe and the alt text) ──────────────────
  const expectedMediaRows = buildSeedMediaRows();
  const mediaRows = await db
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
    })
    .from(media)
    .where(
      and(
        inArray(
          media.id,
          expectedMediaRows.map((row) => row.id),
        ),
        isNull(media.deletedAt),
      ),
    );
  assert('media.total', mediaRows.length, expectedMediaRows.length);
  assert(
    'media.owner.product',
    mediaRows.filter((row) => row.ownerType === 'PRODUCT').length,
    expectedMediaRows.filter((row) => row.ownerType === 'PRODUCT').length,
  );
  assert(
    'media.owner.collection',
    mediaRows.filter((row) => row.ownerType === 'COLLECTION').length,
    6,
  );
  assert(
    'media.owner-type.unexpected',
    mediaRows.filter((row) => row.ownerType !== 'PRODUCT' && row.ownerType !== 'COLLECTION').length,
    0,
  );
  const MEDIA_ROLES = [
    'HERO',
    'IN_ROOM_AT_SCALE',
    'IN_HAND_ON_BODY',
    'TEXTURE_MACRO',
    'REVERSE_EDGES_SIGNATURE',
    'MAKERS_MARK',
    'PROCESS',
    'PACKAGING',
  ] as const;
  for (const role of MEDIA_ROLES) {
    assert(
      `media.role.${role.toLowerCase()}`,
      mediaRows.filter((row) => row.role === role).length,
      expectedMediaRows.filter((row) => row.role === role).length,
    );
  }
  // AC 2: all eight roles appear on >= 6 PRODUCT owners.
  const productOwnersByRole = new Map<string, Set<string>>();
  for (const row of mediaRows) {
    if (row.ownerType !== 'PRODUCT') continue;
    const owners = productOwnersByRole.get(row.role) ?? new Set<string>();
    owners.add(row.ownerId);
    productOwnersByRole.set(row.role, owners);
  }
  assert(
    'media.role.under-six-products',
    MEDIA_ROLES.filter((role) => (productOwnersByRole.get(role)?.size ?? 0) < 6).length,
    0,
  );

  // AC 2: every PUBLISHED Product has a HERO and >= 2 Media; the DRAFT alone has none.
  const productTitleById = new Map(
    SEED_PRODUCTS.map((row) => [seedProductId(row.slug), row.title] as const),
  );
  const mediaByOwner = new Map<string, typeof mediaRows>();
  for (const row of mediaRows) {
    const list = mediaByOwner.get(row.ownerId) ?? [];
    list.push(row);
    mediaByOwner.set(row.ownerId, list);
  }
  const noHeroSlugs: string[] = [];
  const underTwoSlugs: string[] = [];
  for (const row of productRows) {
    const owned = mediaByOwner.get(row.id) ?? [];
    if (!owned.some((m) => m.role === 'HERO')) noHeroSlugs.push(row.slug);
    if (owned.length < 2) underTwoSlugs.push(row.slug);
  }
  assert('media.no-hero.products', noHeroSlugs.sort().join(','), 'kohbar-study-in-red-ochre');
  assert('media.under-two.products', underTwoSlugs.sort().join(','), 'kohbar-study-in-red-ochre');

  // AC 3 (NN-03): no empty/short altText, never the owner's title, no duplicate per owner.
  const collectionTitleById = new Map(
    SEED_COLLECTIONS.map((row) => [seedCollectionId(row.slug), row.title] as const),
  );
  let altViolations = 0;
  let altDuplicates = 0;
  let positionViolations = 0;
  let fieldViolations = 0;
  for (const [ownerId, owned] of mediaByOwner) {
    const seen = new Set<string>();
    const ownerTitle = productTitleById.get(ownerId) ?? collectionTitleById.get(ownerId) ?? null;
    for (const row of owned) {
      if (row.altText.trim().length < 10 || row.altText === ownerTitle) altViolations += 1;
      if (seen.has(row.altText)) altDuplicates += 1;
      seen.add(row.altText);
      if (
        row.cloudinaryPublicId.length === 0 ||
        row.zoomAssetPublicId === null ||
        row.dominantHex === null ||
        row.width <= 0 ||
        row.height <= 0 ||
        row.isVideo
      ) {
        fieldViolations += 1;
      }
    }
    const positions = owned
      .map((row) => row.position)
      .sort((a, b) => a - b)
      .join(',');
    const contiguous = Array.from({ length: owned.length }, (_, i) => i).join(',');
    if (positions !== contiguous) positionViolations += 1;
  }
  assert('media.alt.violations', altViolations, 0);
  assert('media.alt.duplicates-per-owner', altDuplicates, 0);
  assert('media.position.violations', positionViolations, 0);
  assert('media.fields.violations', fieldViolations, 0);

  const expectedMediaDigest = digest(
    expectedMediaRows.map(
      (row) =>
        `${row.id}|${row.ownerType}|${row.ownerId}|${row.role}|${String(row.position)}|${row.altText}`,
    ),
  );
  const actualMediaDigest = digest(
    mediaRows.map(
      (row) =>
        `${row.id}|${row.ownerType}|${row.ownerId}|${row.role}|${String(row.position)}|${row.altText}`,
    ),
  );
  assert('media.digest', actualMediaDigest, expectedMediaDigest);

  // No PIECE-owned Media (06c §2.1 — a Piece's own photographs are the Console's job).
  const pieceMediaRows = await db
    .select({ id: media.id })
    .from(media)
    .where(inArray(media.ownerId, pieceIds));
  assert('media.on-piece-rows', pieceMediaRows.length, 0);

  // ── Collections (phase 06c AC 4/AC 5 — the six launch Collections) ────────────────────
  const collectionIds = SEED_COLLECTIONS.map((row) => seedCollectionId(row.slug));
  const collectionRows = await db
    .select({
      id: collection.id,
      slug: collection.slug,
      title: collection.title,
      heroMediaId: collection.heroMediaId,
      startsAt: collection.startsAt,
      endsAt: collection.endsAt,
      isFeatured: collection.isFeatured,
      robots: collection.robots,
    })
    .from(collection)
    .where(and(inArray(collection.id, collectionIds), isNull(collection.deletedAt)));
  assert('collection.total', collectionRows.length, 6);
  // The two dropped wool-era slugs must not exist as ANY live row (AMENDMENT-02 §2).
  const droppedRows = await db
    .select({ id: collection.id })
    .from(collection)
    .where(
      and(
        inArray(collection.slug, ['winter-wool-2026', 'the-nursery-edit']),
        isNull(collection.deletedAt),
      ),
    );
  assert('collection.dropped-slugs.present', droppedRows.length, 0);
  assert(
    'collection.hero.violations',
    collectionRows.filter((row) => {
      const bySlug = SEED_COLLECTIONS.find((entry) => entry.slug === row.slug);
      return bySlug === undefined || row.heroMediaId !== seedCollectionHeroMediaId(bySlug.slug);
    }).length,
    0,
  );
  assert(
    'collection.schedule.set',
    collectionRows.filter((row) => row.startsAt !== null || row.endsAt !== null).length,
    0,
  );
  assert(
    'collection.robots.sold-archive',
    collectionRows.find((row) => row.slug === 'the-sold-archive')?.robots ?? '-',
    'noindex, follow',
  );
  assert(
    'collection.robots.indexable',
    collectionRows.filter((row) => row.robots === 'index, follow').length,
    5,
  );

  const memberRowsDb = await db
    .select({
      collectionId: collectionMember.collectionId,
      productId: collectionMember.productId,
      position: collectionMember.position,
    })
    .from(collectionMember)
    .where(inArray(collectionMember.collectionId, collectionIds));
  const membersByCollection = new Map<string, { productId: string; position: number }[]>();
  for (const row of memberRowsDb) {
    const list = membersByCollection.get(row.collectionId) ?? [];
    list.push({ productId: row.productId, position: row.position });
    membersByCollection.set(row.collectionId, list);
  }
  let memberPositionViolations = 0;
  for (const entry of SEED_COLLECTIONS) {
    const members = membersByCollection.get(seedCollectionId(entry.slug)) ?? [];
    assert(`collection.members.${entry.slug}`, members.length, entry.memberSlugs.length);
    const positions = members
      .map((member) => member.position)
      .sort((a, b) => a - b)
      .join(',');
    const contiguous = Array.from({ length: members.length }, (_, i) => i).join(',');
    if (positions !== contiguous) memberPositionViolations += 1;
  }
  assert('collection.member.position.violations', memberPositionViolations, 0);
  // The DRAFT belongs to no Collection at all (AC 5).
  assert(
    'collection.member.draft',
    memberRowsDb.filter((row) => row.productId === seedProductId('kohbar-study-in-red-ochre'))
      .length,
    0,
  );
  // Membership truth (AC 5), re-proven from the DB rows, not the fixture data alone.
  const soldIds = new Set(
    SEED_PRODUCTS.filter((row) => row.availabilityType === 'SOLD_ARCHIVED').map((row) =>
      seedProductId(row.slug),
    ),
  );
  const soldMembers = membersByCollection.get(seedCollectionId('the-sold-archive')) ?? [];
  assert(
    'collection.sold-archive.exact',
    soldMembers.length === soldIds.size && soldMembers.every((m) => soldIds.has(m.productId))
      ? 'yes'
      : 'no',
    'yes',
  );
  const underMembers = membersByCollection.get(seedCollectionId('gifts-under-3000')) ?? [];
  assert(
    'collection.under-3000.violations',
    underMembers.filter((member) => {
      const price = defaultInrByProductId.get(member.productId);
      return price === undefined || price >= 300000n;
    }).length,
    0,
  );
  const availabilityByProductId = new Map(
    SEED_PRODUCTS.map((row) => [seedProductId(row.slug), row.availabilityType] as const),
  );
  const oneOfOneMembers = membersByCollection.get(seedCollectionId('one-of-one')) ?? [];
  assert(
    'collection.one-of-one.violations',
    oneOfOneMembers.filter(
      (member) => availabilityByProductId.get(member.productId) !== 'ONE_OF_A_KIND',
    ).length,
    0,
  );
  const mtoMembers = membersByCollection.get(seedCollectionId('made-to-order')) ?? [];
  assert(
    'collection.made-to-order.violations',
    mtoMembers.filter((member) => availabilityByProductId.get(member.productId) !== 'MADE_TO_ORDER')
      .length,
    0,
  );

  const expectedCollectionDigest = digest(
    SEED_COLLECTIONS.flatMap((entry) => [
      `${seedCollectionId(entry.slug)}|${entry.slug}|${entry.robots}|${String(entry.isFeatured)}`,
      ...entry.memberSlugs.map(
        (memberSlug, index) =>
          `${seedCollectionId(entry.slug)}>${seedProductId(memberSlug)}@${String(index)}`,
      ),
    ]),
  );
  const actualCollectionDigest = digest([
    ...collectionRows.map((row) => `${row.id}|${row.slug}|${row.robots}|${String(row.isFeatured)}`),
    ...memberRowsDb.map((row) => `${row.collectionId}>${row.productId}@${String(row.position)}`),
  ]);
  assert('collection.digest', actualCollectionDigest, expectedCollectionDigest);

  // ── The Customer (phase 06d AC 3) ─────────────────────────────────────────────────────
  const customerRows = await db
    .select({
      id: customer.id,
      email: customer.email,
      firstName: customer.firstName,
      lastName: customer.lastName,
      lifetimeValueMinor: customer.lifetimeValueMinor,
      lastOrderAt: customer.lastOrderAt,
    })
    .from(customer)
    .where(and(eq(customer.id, seedCustomerId()), isNull(customer.deletedAt)));
  assert('customer.total', customerRows.length, 1);
  assert('customer.email', customerRows[0]?.email ?? '-', SEED_CUSTOMER.email);
  assert(
    'customer.name',
    `${customerRows[0]?.firstName ?? '-'} ${customerRows[0]?.lastName ?? '-'}`,
    `${SEED_CUSTOMER.firstName} ${SEED_CUSTOMER.lastName}`,
  );
  assert(
    'customer.lifetimeValueMinor',
    String(customerRows[0]?.lifetimeValueMinor ?? -1n),
    String(ORDER_MONEY.totalMinor),
  );
  assert(
    'customer.lastOrderAt.set',
    customerRows[0]?.lastOrderAt !== null && customerRows[0]?.lastOrderAt !== undefined
      ? 'yes'
      : 'no',
    'yes',
  );

  // ── The Order LO-10001 (phase 06d AC 4) ───────────────────────────────────────────────
  const orderRows = await db
    .select({
      id: order.id,
      orderNumber: order.orderNumber,
      customerId: order.customerId,
      status: order.status,
      paymentStatus: order.paymentStatus,
      fulfillmentStatus: order.fulfillmentStatus,
      currency: order.currency,
      subtotalMinor: order.subtotalMinor,
      shippingMinor: order.shippingMinor,
      taxMinor: order.taxMinor,
      discountMinor: order.discountMinor,
      totalMinor: order.totalMinor,
      billingAddressSnapshotJson: order.billingAddressSnapshotJson,
      shippingAddressSnapshotJson: order.shippingAddressSnapshotJson,
      placedAt: order.placedAt,
    })
    .from(order)
    .where(and(eq(order.id, seedOrderId()), isNull(order.deletedAt)));
  const orderRow = orderRows[0];
  assert('order.total', orderRows.length, 1);
  assert(
    'order.number',
    orderRow?.orderNumber ?? '-',
    prefix.length > 0 ? seedHumanCode(prefix, 'ORDER', ORDER_NUMBER_N) : '-',
  );
  assert(
    'order.axes',
    `${orderRow?.status ?? '-'}/${orderRow?.paymentStatus ?? '-'}/${orderRow?.fulfillmentStatus ?? '-'}`,
    'DELIVERED/PAID/DELIVERED',
  );
  assert('order.currency', orderRow?.currency ?? '-', 'INR');
  assert('order.customer', orderRow?.customerId ?? '-', seedCustomerId());
  assert(
    'order.money',
    [
      orderRow?.subtotalMinor,
      orderRow?.shippingMinor,
      orderRow?.taxMinor,
      orderRow?.discountMinor,
      orderRow?.totalMinor,
    ]
      .map((value) => String(value ?? '-'))
      .join('/'),
    [
      ORDER_MONEY.subtotalMinor,
      ORDER_MONEY.shippingMinor,
      ORDER_MONEY.taxMinor,
      ORDER_MONEY.discountMinor,
      ORDER_MONEY.totalMinor,
    ]
      .map(String)
      .join('/'),
  );
  // subtotal + shipping + tax − discount = total, exactly, in bigint (PRD §20.10.2 MONEY).
  assert(
    'order.money.identity',
    orderRow !== undefined &&
      orderRow.subtotalMinor +
        orderRow.shippingMinor +
        orderRow.taxMinor -
        orderRow.discountMinor ===
        orderRow.totalMinor
      ? 'yes'
      : 'no',
    'yes',
  );
  const addressLooksReal = (value: unknown): boolean => {
    if (typeof value !== 'object' || value === null) return false;
    const record = value as Record<string, unknown>;
    return (
      typeof record.line1 === 'string' &&
      record.line1.length > 0 &&
      typeof record.city === 'string' &&
      typeof record.postalCode === 'string' &&
      record.countryCode === 'IN'
    );
  };
  assert(
    'order.addresses.real',
    addressLooksReal(orderRow?.billingAddressSnapshotJson) &&
      addressLooksReal(orderRow?.shippingAddressSnapshotJson)
      ? 'yes'
      : 'no',
    'yes',
  );
  assert(
    'order.placedAt.set',
    orderRow?.placedAt !== null && orderRow?.placedAt !== undefined ? 'yes' : 'no',
    'yes',
  );

  // ── The OrderLine — all twelve DM-02 snapshots (phase 06d AC 5) ───────────────────────
  const orderLineRows = await db
    .select()
    .from(orderLine)
    .where(and(eq(orderLine.id, seedOrderLineId()), isNull(orderLine.deletedAt)));
  const lineRow = orderLineRows[0];
  assert('orderline.total', orderLineRows.length, 1);
  const SNAPSHOT_FIELDS = [
    'titleSnapshot',
    'skuSnapshot',
    'productSlugSnapshot',
    'mediaUrlSnapshot',
    'unitPriceMinor',
    'currency',
    'taxRatePct',
    'taxAmountMinor',
    'availabilityTypeSnapshot',
    'leadTimeDaysSnapshot',
    'hsCodeSnapshot',
    'countryOfOriginSnapshot',
  ] as const;
  assert(
    'orderline.snapshots.null-fields',
    lineRow === undefined
      ? -1
      : SNAPSHOT_FIELDS.filter((field) => lineRow[field] === null || lineRow[field] === undefined)
          .length,
    0,
  );
  // DM-02's whole point: the snapshot says what it WAS when bought; the live Product says
  // SOLD_ARCHIVED today (asserted by product.availability.sold-archived above).
  assert(
    'orderline.availability-snapshot',
    lineRow?.availabilityTypeSnapshot ?? '-',
    'ONE_OF_A_KIND',
  );
  assert(
    'orderline.snapshot.digest',
    lineRow === undefined
      ? '-'
      : [
          lineRow.titleSnapshot,
          lineRow.skuSnapshot,
          lineRow.productSlugSnapshot,
          lineRow.mediaUrlSnapshot,
          String(lineRow.unitPriceMinor),
          lineRow.currency,
          String(lineRow.taxAmountMinor),
          String(lineRow.leadTimeDaysSnapshot),
          lineRow.hsCodeSnapshot,
          lineRow.countryOfOriginSnapshot,
        ].join('|'),
    [
      ORDER_LINE_SNAPSHOTS.titleSnapshot,
      ORDER_LINE_SNAPSHOTS.skuSnapshot,
      ORDER_LINE_SNAPSHOTS.productSlugSnapshot,
      ORDER_LINE_SNAPSHOTS.mediaUrlSnapshot,
      String(ORDER_LINE_SNAPSHOTS.unitPriceMinor),
      ORDER_LINE_SNAPSHOTS.currency,
      String(ORDER_LINE_SNAPSHOTS.taxAmountMinor),
      String(ORDER_LINE_SNAPSHOTS.leadTimeDaysSnapshot),
      ORDER_LINE_SNAPSHOTS.hsCodeSnapshot,
      ORDER_LINE_SNAPSHOTS.countryOfOriginSnapshot,
    ].join('|'),
  );
  assert('orderline.isVoided', String(lineRow?.isVoided ?? '-'), 'false');
  assert('orderline.order', lineRow?.orderId ?? '-', seedOrderId());
  assert('orderline.piece', lineRow?.pieceId ?? '-', seedPieceId(SOLD_PRODUCT_SLUG));

  // ── The NN-04 round-trip (phase 06d AC 6) ─────────────────────────────────────────────
  const soldPieceRow = pieceRows.find((row) => row.id === seedPieceId(SOLD_PRODUCT_SLUG));
  assert('piece.sold.round-trip', soldPieceRow?.soldOrderLineId ?? '-', seedOrderLineId());
  const soldSlugs = new Set(
    SEED_PRODUCTS.filter((row) => row.availabilityType === 'SOLD_ARCHIVED').map((row) => row.slug),
  );
  assert(
    'piece.sold.others-null',
    pieceRows.filter((row) => {
      const fixtureEntry = SEED_PIECE_FIXTURES.find(
        ({ product: fixture }) => seedPieceId(fixture.slug) === row.id,
      );
      return (
        fixtureEntry !== undefined &&
        soldSlugs.has(fixtureEntry.product.slug) &&
        fixtureEntry.product.slug !== SOLD_PRODUCT_SLUG &&
        row.soldOrderLineId === null
      );
    }).length,
    4,
  );
  const soldCoaRows = await db
    .select({ orderId: coa.orderId })
    .from(coa)
    .where(and(eq(coa.id, seedCoaId(SOLD_PRODUCT_SLUG)), isNull(coa.deletedAt)));
  assert('coa.sold.order', soldCoaRows[0]?.orderId ?? '-', seedOrderId());

  // ── Not a payment model (phase 06d AC 8) — scoped to the seed's graph, parallel-safe ──
  const paymentRows = await db
    .select({ id: payment.id })
    .from(payment)
    .where(eq(payment.orderId, seedOrderId()));
  assert('payment.on-seed-order', paymentRows.length, 0);
  const refundRows = await db
    .select({ id: refund.id })
    .from(refund)
    .where(eq(refund.orderId, seedOrderId()));
  assert('refund.on-seed-order', refundRows.length, 0);
  const shipmentRows = await db
    .select({ id: shipment.id })
    .from(shipment)
    .where(eq(shipment.orderId, seedOrderId()));
  assert('shipment.on-seed-order', shipmentRows.length, 0);
  const cartRows = await db
    .select({ id: cart.id })
    .from(cart)
    .where(eq(cart.customerId, seedCustomerId()));
  assert('cart.on-seed-customer', cartRows.length, 0);
  const reservationRows = await db
    .select({ id: reservation.id })
    .from(reservation)
    .where(inArray(reservation.variantId, variantIds));
  assert('reservation.on-seed-variants', reservationRows.length, 0);

  // ── The order surface on seed variants: LO-10001's one line (06d) plus 34b's nine
  //    dashboard-fixture lines, which reuse the sold product's default variant as their
  //    reporting-only `variantId` (DM-02 — the snapshot, not the variant, is what an Order
  //    renders from). Ten in all; the count is deterministic, so the idempotency report is stable.
  const orderLinesOnSeedVariants = await db
    .select({ id: orderLine.id })
    .from(orderLine)
    .where(inArray(orderLine.variantId, variantIds));
  assert('orderline.on-seed-variants', orderLinesOnSeedVariants.length, 10);

  // The ORDER sequence is past the seed (phase 06d AC 2): burn-tolerant (parallel tests
  // only ever move a sequence FORWARDS), while the INFO lines below print exact positions.
  const orderSeqResult = await db.execute(
    sql`SELECT last_value AS "lastValue", is_called AS "isCalled" FROM "order_number_seq"`,
  );
  const orderSeqRow = orderSeqResult.rows[0] as {
    lastValue: string | number | bigint;
    isCalled: boolean;
  };
  assert(
    'sequence.order.past-seed',
    BigInt(orderSeqRow.lastValue) > BigInt(ORDER_NUMBER_N) ||
      (BigInt(orderSeqRow.lastValue) === BigInt(ORDER_NUMBER_N) && orderSeqRow.isCalled)
      ? 'yes'
      : 'no',
    'yes',
  );

  // ── The 10a trust-module fixtures (phase 10a §2.7) ────────────────────────────────────
  const artisanKeys = ARTISAN_SETTINGS.map((row) => row.key);
  const artisanRows = await db
    .select({ key: setting.key, valueJson: setting.valueJson })
    .from(setting)
    .where(
      and(
        inArray(setting.key, artisanKeys),
        eq(setting.scope, 'GLOBAL'),
        isNull(setting.deletedAt),
      ),
    );
  assert('artisan.settings.present', artisanRows.length, artisanKeys.length);
  const portraitRows = await db
    .select({ id: media.id, ownerType: media.ownerType })
    .from(media)
    .where(and(eq(media.id, ARTISAN_PORTRAIT_MEDIA_ID), isNull(media.deletedAt)));
  assert('artisan.portrait.present', portraitRows.length, 1);
  const returnWindowRows = await db
    .select({ valueJson: setting.valueJson })
    .from(setting)
    .where(
      and(
        eq(setting.key, 'returnWindowDays'),
        eq(setting.scope, 'GLOBAL'),
        isNull(setting.deletedAt),
      ),
    );
  // Migration 0009 seeds 14; FR-PDP-006 interpolates every returns string from this row.
  assert('setting.returnWindowDays', JSON.stringify(returnWindowRows[0]?.valueJson), '14');
  assert(
    'product.provenance.populated',
    productRows.filter((row) => row.provenanceItemsJson !== null).length,
    3,
  );

  // ── The 10C embedding backfill (phase 10C §2.5) — scoped to seed ids, parallel-safe ───
  const embeddingResult = await db.execute(sql`
    SELECT count("embedding")::int AS "embedded",
           count(DISTINCT vector_dims("embedding"))::int AS "dimCounts",
           min(vector_dims("embedding"))::int AS "dims"
    FROM "Product"
    WHERE "id" = ANY(ARRAY[${sql.join(
      productIds.map((id) => sql`${id}`),
      sql`, `,
    )}]::uuid[]) AND "deletedAt" IS NULL
  `);
  const embeddingRow = embeddingResult.rows[0] as {
    embedded: number;
    dimCounts: number;
    dims: number | null;
  };
  // Every seeded Product — the DRAFT and the five SOLD_ARCHIVED included — carries a
  // deterministic embedding of exactly 768 dims (canon §8.2 #1; adapters/local).
  assert('product.embedding.set', embeddingRow.embedded, 43);
  assert(
    'product.embedding.dims',
    `${String(embeddingRow.dimCounts)}x${String(embeddingRow.dims)}`,
    '1x768',
  );

  // ── Human-code sequences (phase 06a AC 6) — positions only, never nextval ─────────────
  for (const sequenceName of SEQUENCES) {
    const result = await db.execute(
      sql`SELECT last_value AS "lastValue", is_called AS "isCalled" FROM ${sql.raw(`"${sequenceName}"`)}`,
    );
    const row = result.rows[0] as { lastValue: string | number | bigint; isCalled: boolean };
    infos.push(
      `INFO sequence ${sequenceName} = ${String(row.lastValue)} (is_called=${String(row.isCalled)})`,
    );
  }

  // ── The report — fixed order, no timestamps ───────────────────────────────────────────
  console.log('db:verify-seed');
  let failed = 0;
  for (const entry of assertions) {
    const ok = entry.actual === entry.expected;
    if (!ok) failed += 1;
    console.log(
      `ASSERT ${entry.name} = ${entry.actual} (expected ${entry.expected}) ${ok ? 'OK' : 'FAIL'}`,
    );
  }
  for (const line of infos) {
    console.log(line);
  }
  console.log(`RESULT ${String(assertions.length - failed)}/${String(assertions.length)} passed`);
  if (failed > 0) {
    process.exitCode = 1;
  }
} catch (error) {
  console.error('verify-seed: FAILED —', error);
  process.exitCode = 1;
} finally {
  await pools.poolUnpooled.end();
  await pools.pool.end();
}
