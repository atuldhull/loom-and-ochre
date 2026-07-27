import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';

import { appendOnlyColumns, citext, universalColumns } from './_columns';
import { availabilityType, productStatus, restockPolicy } from './enums';
import { category } from './taxonomy';

/**
 * Edition (canon §8.2 #42, DM-13) — the grouping entity for an editioned run. An edition is
 * never two scalars on a Product; `editionSize` lives HERE and only here.
 *
 * Deferred deliberately: the sequence that mints `editionCode` values (`LO-E-0004`, DM-03) is
 * phase 5a's — nothing in phase 4 generates one; the
 * `editionSize`-immutability-once-a-member-is-PUBLISHED guard belongs to the publish gate, a
 * later phase; the `editionNumber <= editionSize` rule is `trg_edition_number_within_size`
 * on Product (0007 — SQL-only, Drizzle cannot express a trigger).
 */
export const edition = pgTable(
  'Edition',
  {
    ...universalColumns,
    editionCode: text('editionCode').notNull(), // human, prefixed — LO-E-0004 (DM-03)
    title: text('title').notNull(),
    editionSize: integer('editionSize').notNull(),
  },
  (table) => [
    unique('uq_edition_edition_code').on(table.editionCode),
    check('chk_edition_size_positive', sql`"editionSize" > 0`),
  ],
);

/**
 * Product (PRD §20.4.4 #1, as amended by canon DM-12/DM-13) — the listable catalogue entry.
 *
 * GONE by canon: `basePriceMinor`/`currency` (price lives only on VariantPrice, DM-12) and
 * `editionSize` (lives only on Edition, DM-13). NOT here yet: `searchVector` (search phase);
 * `embedding vector(768)` arrived with phase 10C (canon §8.2 #1 — the schema catching up,
 * not a new invention).
 *
 * SQL-only, in 0006 and NOT mirrored here (a CASE CHECK is beyond a Drizzle `check()`
 * declaration this codebase will trust — the migration is the source of truth, phase 4b §1):
 * `chk_product_lead_time` — the five-branch per-availability lead-time rule (canon §5.1),
 * with `SOLD_ARCHIVED THEN "leadTimeDays" >= 0` so the ONE_OF_A_KIND → SOLD_ARCHIVED sale is
 * never refused by this CHECK.
 *
 * SQL-only, in 0007 (Drizzle cannot express a trigger — phase 4c): four of 4c's five
 * triggers sit on THIS table. `trg_product_category_is_leaf` (canon §4.1 — the target
 * Category must be depth 2), `trg_edition_number_within_size` (DM-13 — editionNumber <=
 * Edition.editionSize, read from Edition), `trg_piece_requires_one_of_a_kind` (DM-08 — a
 * Product cannot leave ONE_OF_A_KIND/SOLD_ARCHIVED while a non-deleted Piece hangs off it),
 * and the Product leg of the deferred `trg_product_has_a_variant` (canon §8.2 #2 — every
 * non-deleted Product has >= 1 non-deleted variant at COMMIT).
 */
export const product = pgTable(
  'Product',
  {
    ...universalColumns,
    slug: citext('slug').notNull(), // UNIQUE + immutable-once-published are 4b's; a change writes a Redirect
    title: text('title').notNull(),
    subtitle: text('subtitle'),
    descriptionHtml: text('descriptionHtml'), // sanitised on write (DOMPurify-equivalent) — a later phase's write path
    storyHtml: text('storyHtml'), // the maker story
    availabilityType: availabilityType('availabilityType').notNull(), // canon §5 — the single switch
    categoryId: uuid('categoryId').notNull(), // exactly one leaf Category (canon §4.1) — trg_product_category_is_leaf (0007)
    leadTimeDays: integer('leadTimeDays').notNull(), // the per-availability CHECK is 4b's
    capacitySlotsPerMonth: integer('capacitySlotsPerMonth'), // required for MADE_TO_ORDER — chk_product_made_to_order_capacity (0006)
    releaseDate: date('releaseDate'), // required for PRE_ORDER — chk_product_pre_order_release_date (0006)
    restockPolicy: restockPolicy('restockPolicy').notNull().default('NEVER'),
    editionId: uuid('editionId'), // DM-13; UNIQUE (editionId, editionNumber) is 4b's
    editionNumber: integer('editionNumber'), // both null or both set — that CHECK is 4b's
    hoursToMake: numeric('hoursToMake', { precision: 5, scale: 1 }), // hours, not money (NN-10)
    provenanceItemsJson: jsonb('provenanceItemsJson'), // named materials, dye lots, sources
    // TSG-01 toy-safety facts MOVED to the 1:1 "ProductToySafety" table (phase 35a, migration
    // 0027): a child-safety fact must have exactly ONE home. Phase 4's three wrongly-named toy
    // columns were backfilled into that table and DROPPED here — see `productToySafety` below,
    // whose PRD-named columns (`ageSuitabilityMonths` / `hasLoosePartsDeclaration`) supersede them.
    // Customs is first-class (canon §4.2) but recorded BEFORE PUBLISH, not before insert
    // (ADM-058): phase 35a (0027) relaxed the six columns below to NULL-able so a DRAFT is
    // insertable at all (SM-07 — customs/price never autosave). The 35c publish gate is the
    // enforcer; ADM-060 #7 makes the six a gate item.
    hsCode: text('hsCode'),
    countryOfOrigin: char('countryOfOrigin', { length: 2 }),
    materialsDeclaration: text('materialsDeclaration'),
    isHandmadeDeclaration: boolean('isHandmadeDeclaration'),
    netWeightGrams: integer('netWeightGrams'),
    // DM-01: bigint minor units. Customs declarations are USD-denominated, so the currency
    // lives in the NAME — deliberately no sibling currency column.
    customsValueUsdMinor: bigint('customsValueUsdMinor', { mode: 'bigint' }),
    siblingOfProductId: uuid('siblingOfProductId'), // close-cousin links only — never an edition mechanism (DM-13)
    isGiftable: boolean('isGiftable').notNull().default(true),
    isPersonalisable: boolean('isPersonalisable').notNull().default(false), // [BLOCKED: OQ-12]
    seoTitle: text('seoTitle'),
    seoDescription: text('seoDescription'),
    status: productStatus('status').notNull().default('DRAFT'),
    publishedAt: timestamp('publishedAt', { withTimezone: true }),
    soldAt: timestamp('soldAt', { withTimezone: true }), // drives "This one found a home in March 2026."
    // Phase 7B §2.1 — the three PLP listing columns (0018). Exactly three; a fourth is a flag,
    // not a column.
    // The §6.5.2 Featured score, persisted. The pure function (core/catalog/featured-score.ts)
    // returns a FRACTIONAL score (freshness decays continuously); the column is int by the 7B
    // phase file, so the writer rounds DELIBERATELY to the nearest integer — the sub-point
    // freshness tail is recovered by the #9 tie-break (publishedAt DESC), which sorts newer
    // first exactly as the fractional component would have.
    featuredScore: integer('featuredScore').notNull().default(0),
    // PRD §6.5.2 FR-PLP-007 / §6.6.3 — scoped pinning: renders first on ITS OWN Category or
    // Subcategory PLP under `featured` only. null = unpinned.
    pinnedPosition: integer('pinnedPosition'),
    // The ORIGINAL batch count behind the LIMITED_STOCK "4 of 12 remaining" badge (canon §5.1,
    // NN-02). NOT derivable from InventoryItem.quantity, which decrements as the batch sells.
    batchSize: integer('batchSize'),
    // Phase 9a §2.2 — the one-line *why* under a long lead time ("Hand-dyed, rested 48 hours,
    // then blocked."), in her voice, AC-PDP-07. Null renders nothing: an invented reason is a
    // lie about how the object is made. NOT in canon §8.2 #1 — proposed canon addition,
    // flagged for the Lead PM (phase 9a report, escalation 2).
    leadTimeWhy: text('leadTimeWhy'),
    // Phase 10C §2.1 — canon §8.2 #1's `embedding vector(768)` + HNSW, for the "similar
    // pieces" rail (§7.25 tier 1). NULLABLE: a Product with no embedding is simply not a
    // similarity candidate, and its own rail is absent (never an error). Written by the
    // seed backfill today (adapters/local through core/search's EmbeddingPort); the real
    // provider is an open item (PRD E-06) — no runtime embedding call exists anywhere.
    embedding: vector('embedding', { dimensions: 768 }),
  },
  (table) => [
    foreignKey({
      name: 'fk_product_category_id',
      columns: [table.categoryId],
      foreignColumns: [category.id],
    }),
    foreignKey({
      name: 'fk_product_edition_id',
      columns: [table.editionId],
      foreignColumns: [edition.id],
    }),
    foreignKey({
      name: 'fk_product_sibling_of_product_id',
      columns: [table.siblingOfProductId],
      foreignColumns: [table.id],
    }),
    index('idx_product_category_id').on(table.categoryId),
    index('idx_product_edition_id').on(table.editionId),
    index('idx_product_sibling_of_product_id').on(table.siblingOfProductId),
    // 4b — canon §4.4: a published slug is immutable and globally unique.
    unique('uq_product_slug').on(table.slug),
    // 4b — DM-13: two Products can never both claim No. 7 of one Edition. NULLS DISTINCT
    // (the default) is correct: un-editioned Products all carry (NULL, NULL).
    unique('uq_product_edition_id_edition_number').on(table.editionId, table.editionNumber),
    // Phase 35a (0027): NULL-able now (a DRAFT has no customs yet, SM-07) — the value rule
    // holds only when present; the 35c publish gate enforces presence before PUBLISH.
    check(
      'chk_product_net_weight_grams_positive',
      sql`"netWeightGrams" IS NULL OR "netWeightGrams" > 0`,
    ),
    check(
      'chk_product_customs_value_usd_minor_positive',
      sql`"customsValueUsdMinor" IS NULL OR "customsValueUsdMinor" > 0`,
    ),
    // DM-13: editionId and editionNumber are both null or both set.
    check(
      'chk_product_edition_both_or_neither',
      sql`("editionId" IS NULL) = ("editionNumber" IS NULL)`,
    ),
    // Canon §5.1 — ONE-DIRECTIONAL on purpose: a MADE_TO_ORDER that sells out becomes
    // SOLD_ARCHIVED while KEEPING its capacity, and a PRE_ORDER becomes LIMITED_STOCK at
    // release while KEEPING its releaseDate. "Null otherwise" (PRD §20.4.4) would make both
    // legal transitions impossible, so it is deliberately not enforced (phase 4b §2.2).
    check(
      'chk_product_made_to_order_capacity',
      sql`"availabilityType" <> 'MADE_TO_ORDER' OR "capacitySlotsPerMonth" IS NOT NULL`,
    ),
    check(
      'chk_product_pre_order_release_date',
      sql`"availabilityType" <> 'PRE_ORDER' OR "releaseDate" IS NOT NULL`,
    ),
    // 4b — the PRD §18.12 read indexes that live on Product (Q-2 badges, Q-3 PLP, Q-19 sitemap).
    index('idx_product_availability_type').on(table.availabilityType),
    index('idx_product_category_id_status_published_at').on(
      table.categoryId,
      table.status,
      table.publishedAt.desc(),
    ),
    index('idx_product_status_published_at')
      .on(table.status, table.publishedAt)
      .where(sql`"status" = 'PUBLISHED' AND "deletedAt" IS NULL`),
    // 10C — canon §8.2 #1's HNSW(embedding), cosine ops (`<=>` is the rail's operator). The
    // name is the phase file's, verbatim (`product_embedding_hnsw`) — deliberately outside
    // the `idx_*` namespace the exhaustive catalogue-schema test pins.
    index('product_embedding_hnsw').using('hnsw', table.embedding.op('vector_cosine_ops')),
  ],
);

/**
 * ProductVariant (PRD §20.4.4 #2, as amended by DM-12) — the purchasable option. Every
 * Product has ≥1, even if it is a hidden "Default" — the deferred `trg_product_has_a_variant`
 * (0007, on Product AND on this table) refuses a variant-less live Product at COMMIT, and
 * the deferred `trg_variant_has_inr_price` (0007, on this table AND VariantPrice) refuses a
 * live variant with no non-deleted INR price row at COMMIT (D1).
 *
 * GONE by canon: `priceMinor`/`compareAtPriceMinor`/`currency` — a single-currency price
 * field cannot express D1; the INR VariantPrice row IS the default price (DM-12).
 *
 * SQL-only, in 0006 and NOT mirrored here (a partial unique with a WHERE is beyond a Drizzle
 * `unique()` declaration — the migration is the source of truth, phase 4b §1):
 * `uq_product_variant_product_id_is_default` — `UNIQUE ("productId") WHERE "isDefault"`, the
 * predicate exactly as PRD §20.4.4 prints it (no `AND deletedAt IS NULL`).
 */
export const productVariant = pgTable(
  'ProductVariant',
  {
    ...universalColumns,
    productId: uuid('productId').notNull(),
    sku: citext('sku').notNull(), // SKU is a field, never an entity; UNIQUE is 4b's
    variantSlug: text('variantSlug').notNull(), // used as ?variant=
    title: text('title').notNull(),
    optionValuesJson: jsonb('optionValuesJson'), // {size, colourway, yarnWeight, framed}
    weightGrams: integer('weightGrams').notNull(),
    dimensionsMmJson: jsonb('dimensionsMmJson').notNull(), // {w,h,d}
    gtin: text('gtin'),
    position: integer('position').notNull(),
    isDefault: boolean('isDefault').notNull(), // the partial unique (one default per Product) is 4b's
  },
  (table) => [
    foreignKey({
      name: 'fk_product_variant_product_id',
      columns: [table.productId],
      foreignColumns: [product.id],
    }),
    index('idx_product_variant_product_id').on(table.productId),
    // 4b — SKU is a globally unique FIELD (citext: a case-differing duplicate is a duplicate).
    unique('uq_product_variant_sku').on(table.sku),
    // 9a §2.3 — `?variant={variantSlug}` must resolve to at most ONE variant per Product
    // (§7-local FR-PDP-014). Phase 4 built the column and was told to leave the uniqueness
    // rule to a later phase; this is that phase (Lead-PM flag, escalation 4).
    unique('uq_product_variant_product_id_variant_slug').on(table.productId, table.variantSlug),
    // 4b — PRD §18.12 Q-1: the PDP loads a Product's variants in position order.
    index('idx_product_variant_product_id_position').on(table.productId, table.position),
  ],
);

/**
 * VariantPrice (canon §8.2 #41, DM-12) — THE price. One row per (variantId, currency); the
 * row IS the price — no FX conversion, no rounding at display time. No row in a currency ⇒
 * CURRENCY_UNPRICED. The "an INR row is mandatory for every variant" guard (D1) is the
 * deferred `trg_variant_has_inr_price` (0007 — SQL-only, on ProductVariant AND this table);
 * everything the DB can say about one row is 4b's, below.
 */
export const variantPrice = pgTable(
  'VariantPrice',
  {
    ...universalColumns,
    variantId: uuid('variantId').notNull(),
    currency: char('currency', { length: 3 }).notNull(), // ISO-4217; v1 domain: INR | USD | GBP | EUR (D1)
    priceMinor: bigint('priceMinor', { mode: 'bigint' }).notNull(), // DM-01
    compareAtPriceMinor: bigint('compareAtPriceMinor', { mode: 'bigint' }), // never a staged discount (NN-01/NN-02)
    costFloorMinor: bigint('costFloorMinor', { mode: 'bigint' }), // the price guard's per-currency floor (§14.6 step 3, A-24-1)
  },
  (table) => [
    foreignKey({
      name: 'fk_variant_price_variant_id',
      columns: [table.variantId],
      foreignColumns: [productVariant.id],
    }),
    index('idx_variant_price_variant_id').on(table.variantId),
    // 4b — DM-12: a price in a currency either exists as ONE row, or does not exist.
    unique('uq_variant_price_variant_id_currency').on(table.variantId, table.currency),
    // NN-12 / canon §14.6 step 10: zero and negative prices are refused at the DATABASE.
    check('chk_variant_price_price_minor_positive', sql`"priceMinor" > 0`),
    check(
      'chk_variant_price_compare_at_price_minor_positive',
      sql`"compareAtPriceMinor" IS NULL OR "compareAtPriceMinor" > 0`,
    ),
    check(
      'chk_variant_price_cost_floor_minor_positive',
      sql`"costFloorMinor" IS NULL OR "costFloorMinor" > 0`,
    ),
    // D1: the v1 currency domain is closed — INR | USD | GBP | EUR.
    check('chk_variant_price_currency_v1_domain', sql`"currency" IN ('INR', 'USD', 'GBP', 'EUR')`),
    // 4b — the price-lookup index a currency-scoped scan (the derived price-band tag, §4.2)
    // leans on. Not an FK index and not one of the §18.12 read indexes (phase 4b §2.3).
    index('idx_variant_price_currency_price_minor').on(table.currency, table.priceMinor),
  ],
);

/**
 * Piece (PRD §20.4.4 #4, DM-08) — a one-of-one physical object. Exists only for
 * ONE_OF_A_KIND / editioned runs; then Product : Variant : InventoryItem : Piece = 1:1:1:1.
 *
 * `coaId` and `soldOrderLineId` are plain uuid-null columns with NO FK in any phase-4
 * migration — COA and OrderLine arrive in phase 5, which adds the FKs. The availability-type
 * rule (DM-08) is `trg_piece_requires_one_of_a_kind` (0007 — SQL-only, on this table AND on
 * Product): a non-deleted Piece exists only under a ONE_OF_A_KIND or SOLD_ARCHIVED Product.
 *
 * SQL-only, in 0006 and NOT mirrored here (a partial unique with a WHERE is beyond a Drizzle
 * `unique()` declaration — the migration is the source of truth, phase 4b §1):
 * `uq_piece_sold_order_line_id` — `UNIQUE ("soldOrderLineId") WHERE "soldOrderLineId" IS NOT
 * NULL`. GUARD 2 of NN-04 (DM-07b), built NOW, before OrderLine exists: the phase that adds
 * the FK must find it already there. A violation means PIECE_SOLD, never a 500 (DM-07c).
 */
export const piece = pgTable(
  'Piece',
  {
    ...universalColumns,
    variantId: uuid('variantId').notNull(), // 1:1 — the UNIQUE is 4b's
    pieceCode: text('pieceCode').notNull(), // LO-P-0007 (DM-03); UNIQUE is 4b's, the minting sequence phase 5a's
    uniqueDimensionsMmJson: jsonb('uniqueDimensionsMmJson').notNull(), // this object's actual dimensions
    uniqueNotes: text('uniqueNotes'), // the honest flaw — we photograph it (NN-10)
    madeOn: date('madeOn'),
    photographedOn: date('photographedOn'),
    // FK → COA.id is `fk_piece_coaid`, declared SQL-only at the end of 0016 (phase 5d §2.4
    // — the name is the phase file's, verbatim; Drizzle stays bare to avoid the
    // catalogue.ts ↔ fulfilment.ts import cycle).
    coaId: uuid('coaId'),
    // FK → OrderLine.id is `fk_piece_soldorderlineid`, declared SQL-only in 0014 (phase 5c
    // §2.4 — the name is the phase file's, verbatim; Drizzle stays bare to avoid the
    // catalogue.ts ↔ orders.ts import cycle). uq_piece_sold_order_line_id (0006) survives it.
    soldOrderLineId: uuid('soldOrderLineId'),
  },
  (table) => [
    foreignKey({
      name: 'fk_piece_variant_id',
      columns: [table.variantId],
      foreignColumns: [productVariant.id],
    }),
    index('idx_piece_variant_id').on(table.variantId),
    // 4b — DM-03: pieceCode (LO-P-0007) is the human identity of the object; one each.
    unique('uq_piece_piece_code').on(table.pieceCode),
    // 4b — DM-08: Product : Variant : InventoryItem : Piece = 1 : 1 : 1 : 1.
    unique('uq_piece_variant_id').on(table.variantId),
  ],
);

/**
 * ProductToySafety (phase 35a §2.1; PRD §6.10.2, canon §4.5 TSG-01/TSG-03, OQ-15) — the 1:1
 * child-safety record for a Product. `productId` is BOTH the primary key AND the FK to
 * "Product"."id" (a shared-PK 1:1 table): a Product has at most one row, and its ABSENCE — or
 * a NULL field — both mean "not recorded yet". Required (by the 35c publish gate, NOT by the
 * DB) before any `toys`-leaf Product may publish.
 *
 * The surrogate `id` of `universalColumns` is deliberately dropped — `productId` IS the
 * identity — but the rest of the universal machinery is kept so `expectedVersion` (SM-12) and
 * DM-04 soft delete work.
 *
 * `fillMaterial` / `eyeType` are NULLABLE — a deliberate phase-35a correction of the parent
 * brief: §6.10.2 makes "fillMaterial recorded / eyeType recorded" a PUBLISH-GATE item, and a
 * NOT NULL would force the backfill to FABRICATE a child-safety fact for a toy that never
 * declared one. Value CHECK only when present; the 35c publish gate is the enforcer. Enum
 * values are SCREAMING_SNAKE_CASE (canon §4 beats §6.10.2's kebab-case).
 *
 * SQL-only in 0027 (declaring them in Drizzle would pull an import cycle into catalogue.ts —
 * the phase-4 convention for cross-table FKs): `fk_product_toy_safety_certificate_media_id`
 * → "Media"."id" and `fk_product_toy_safety_decided_by_admin_user_id` → "AdminUser"."id".
 * OQ-15 is NOT resolved here — this table only gives Aarti's decision a home and an audit trail.
 */
export const productToySafety = pgTable(
  'ProductToySafety',
  {
    // PK and FK → "Product"."id" (1:1). No surrogate id: productId IS the identity.
    productId: uuid('productId').primaryKey(),
    // min age in months the toy is suitable FROM; 36 = from three years (NOT under 3). NULL = unrecorded.
    ageSuitabilityMonths: integer('ageSuitabilityMonths'),
    // a row exists only once a declaration has been made — there is no half-declared state.
    hasLoosePartsDeclaration: boolean('hasLoosePartsDeclaration').notNull(),
    fillMaterial: text('fillMaterial'), // NULL until recorded — value CHECK only when present
    eyeType: text('eyeType'), // NULL until recorded — value CHECK only when present
    notUnder3DeclinedReason: text('notUnder3DeclinedReason'),
    certificationDecision: text('certificationDecision'), // CERTIFIED | NOT_CERTIFIED_INDIA_ONLY (OQ-15)
    certificateReference: text('certificateReference'),
    certificateMediaId: uuid('certificateMediaId'), // FK → "Media"."id" (SQL-only, 0027)
    decisionReason: text('decisionReason'),
    decidedByAdminUserId: uuid('decidedByAdminUserId'), // FK → "AdminUser"."id" (SQL-only, 0027)
    decidedAt: timestamp('decidedAt', { withTimezone: true }),
    // universalColumns MINUS the surrogate `id` (productId is the PK): version for
    // expectedVersion (SM-12), timestamps (set_updated_at attached in 0027), soft-delete trio.
    createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deletedAt', { withTimezone: true }),
    deletedBy: uuid('deletedBy'),
    deleteReason: text('deleteReason'),
    version: integer('version').notNull().default(1),
  },
  (table) => [
    foreignKey({
      name: 'fk_product_toy_safety_product_id',
      columns: [table.productId],
      foreignColumns: [product.id],
    }),
    index('idx_product_toy_safety_certificate_media_id').on(table.certificateMediaId),
    index('idx_product_toy_safety_decided_by_admin_user_id').on(table.decidedByAdminUserId),
    // §6.10.2 / canon §4.5: closed SCREAMING_SNAKE_CASE domains; the value rule holds only
    // when the (nullable) column is present.
    check(
      'chk_product_toy_safety_fill_material',
      sql`"fillMaterial" IS NULL OR "fillMaterial" IN ('POLYESTER_FILL', 'WOOL_FILL', 'COTTON_FILL', 'NONE')`,
    ),
    check(
      'chk_product_toy_safety_eye_type',
      sql`"eyeType" IS NULL OR "eyeType" IN ('EMBROIDERED', 'SAFETY_PLASTIC', 'NONE')`,
    ),
    check(
      'chk_product_toy_safety_certification_decision',
      sql`"certificationDecision" IS NULL OR "certificationDecision" IN ('CERTIFIED', 'NOT_CERTIFIED_INDIA_ONLY')`,
    ),
    // §6.10.2: safety-plastic eyes are refused below 36 months — and a NULL age is NOT a pass.
    check(
      'chk_product_toy_safety_plastic_eyes_need_age',
      sql`"eyeType" <> 'SAFETY_PLASTIC' OR ("ageSuitabilityMonths" IS NOT NULL AND "ageSuitabilityMonths" >= 36)`,
    ),
    // A CERTIFIED decision needs a non-empty reference OR a certificate Media row.
    check(
      'chk_product_toy_safety_certified_needs_evidence',
      sql`"certificationDecision" <> 'CERTIFIED' OR (COALESCE(length(trim("certificateReference")), 0) > 0 OR "certificateMediaId" IS NOT NULL)`,
    ),
    // A NOT_CERTIFIED_INDIA_ONLY decision needs a non-empty decisionReason.
    check(
      'chk_product_toy_safety_not_certified_needs_reason',
      sql`"certificationDecision" <> 'NOT_CERTIFIED_INDIA_ONLY' OR COALESCE(length(trim("decisionReason")), 0) > 0`,
    ),
  ],
);

/**
 * MediaUpload (phase 35a §2.2) — the staging table for the resumable upload queue (35e's
 * actions and 35h's browser queue FILL it; 35a only CREATES it). A staged upload is NOT a
 * Media row: it becomes one in 35e's `media.upload` only once alt text passes validation
 * (NN-03). Append-only shape (`id` + `createdAt`, no soft-delete, no version) — scratch space,
 * pruneable. The one durable copy of `originalFilename` lives here until 35e copies it onto Media.
 */
export const mediaUpload = pgTable(
  'MediaUpload',
  {
    ...appendOnlyColumns,
    productId: uuid('productId').notNull(),
    clientQueueId: text('clientQueueId').notNull(), // the browser's per-file id — a reload replays the queue
    cloudinaryPublicId: text('cloudinaryPublicId'),
    originalFilename: text('originalFilename').notNull(),
    bytes: integer('bytes').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    dominantHex: char('dominantHex', { length: 7 }),
    status: text('status').notNull(),
    errorMessage: text('errorMessage'),
  },
  (table) => [
    foreignKey({
      name: 'fk_media_upload_product_id',
      columns: [table.productId],
      foreignColumns: [product.id],
    }),
    index('idx_media_upload_product_id').on(table.productId),
    // A reload replays the queue and must not enqueue a second row for the same file.
    unique('uq_media_upload_product_id_client_queue_id').on(table.productId, table.clientQueueId),
    check(
      'chk_media_upload_status',
      sql`"status" IN ('PENDING', 'UPLOADING', 'UPLOADED', 'FAILED')`,
    ),
  ],
);
