import { newId } from '@repo/core';
import { dbUnpooled, pools } from '@repo/db';
import { collection, edition, media, redirect, tag, variantPrice } from '@repo/db/schema';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { makeProductFixture } from './helpers/product-fixture';

/**
 * Phase 4a acceptance (§5): the 13 catalogue tables, their shapes and their FKs — proven
 * against the REAL database, not a mock (canon §8, Tests). Same harness as phase 3's
 * audit-log tests: the shared pools, closed in afterAll.
 *
 * Parallel-safe by construction: every fixture mints its own ids and unique slugs/SKUs
 * (uuid-suffixed) and deletes its own rows. No TRUNCATE, ever — a shared truncate races
 * every other worker.
 *
 * Fixtures come from ./helpers/product-fixture (4a's helper, extracted in 4b) and are
 * written to survive 4b and 4c: leaf (depth-2) Category, leadTimeDays legal for the
 * availabilityType, ≥1 ProductVariant, an INR VariantPrice, quantity = 1 for ONE_OF_A_KIND,
 * altText ≥ 10 chars and never the title.
 */

const ENTITY_TABLES = [
  'Category',
  'Collection',
  'Edition',
  'InventoryItem',
  'Media',
  'Piece',
  'Product',
  'ProductVariant',
  'Redirect',
  'Tag',
  'VariantPrice',
] as const;

const JOIN_TABLES = ['CollectionMember', 'ProductTag'] as const;

const UNIVERSAL_COLUMNS = [
  'id',
  'createdAt',
  'updatedAt',
  'deletedAt',
  'deletedBy',
  'deleteReason',
  'version',
] as const;

async function query<Row>(text: string, params: unknown[] = []): Promise<Row[]> {
  const result = await pools.poolUnpooled.query(text, params);
  return result.rows as Row[];
}

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('the 13 catalogue tables exist (AC 3)', () => {
  it('given migration 0005, when reading information_schema.tables, then all 13 tables exist', async () => {
    const rows = await query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1)`,
      [[...ENTITY_TABLES, ...JOIN_TABLES]],
    );
    expect(rows.map((r) => r.table_name).sort()).toEqual([...ENTITY_TABLES, ...JOIN_TABLES].sort());
  });
});

describe('universal columns (AC 4 — PRD §20.4.3)', () => {
  it.each([...ENTITY_TABLES])(
    'given entity table %s, when reading information_schema.columns, then it carries all seven universal columns',
    async (tableName) => {
      const rows = await query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1`,
        [tableName],
      );
      const columns = rows.map((r) => r.column_name);
      for (const universal of UNIVERSAL_COLUMNS) {
        expect(columns, `${tableName} is missing ${universal}`).toContain(universal);
      }
    },
  );

  it('given join table ProductTag, when reading its columns, then it is exactly the composite key plus createdAt', async () => {
    const rows = await query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'ProductTag'`,
    );
    expect(rows.map((r) => r.column_name).sort()).toEqual(['createdAt', 'productId', 'tagId']);
  });

  it('given join table CollectionMember, when reading its columns, then it is exactly the composite key, position and createdAt', async () => {
    const rows = await query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'CollectionMember'`,
    );
    expect(rows.map((r) => r.column_name).sort()).toEqual([
      'collectionId',
      'createdAt',
      'position',
      'productId',
    ]);
  });

  it('given the two join tables, when reading pg_constraint, then each has its composite primary key', async () => {
    const rows = await query<{ conname: string }>(
      `SELECT conname FROM pg_constraint
       WHERE contype = 'p' AND conrelid::regclass::text IN ('"ProductTag"', '"CollectionMember"')`,
    );
    expect(rows.map((r) => r.conname).sort()).toEqual([
      'CollectionMember_collectionId_productId_pk',
      'ProductTag_productId_tagId_pk',
    ]);
  });
});

describe('money columns are bigint (AC 5 — DM-01)', () => {
  it('given every column ending in Minor, when reading information_schema.columns, then each is bigint and the set is exactly the four expected', async () => {
    const rows = await query<{ table_name: string; column_name: string; data_type: string }>(
      `SELECT table_name, column_name, data_type FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name LIKE '%Minor'
         AND table_name = ANY($1)`,
      [[...ENTITY_TABLES, ...JOIN_TABLES]],
    );
    for (const row of rows) {
      expect(row.data_type, `${row.table_name}.${row.column_name} must be bigint`).toBe('bigint');
    }
    expect(rows.map((r) => `${r.table_name}.${r.column_name}`).sort()).toEqual([
      'Product.customsValueUsdMinor',
      'VariantPrice.compareAtPriceMinor',
      'VariantPrice.costFloorMinor',
      'VariantPrice.priceMinor',
    ]);
  });

  it('given a VariantPrice of 2^53 + 1 written through Drizzle, when read back through Drizzle, then it is exactly 9007199254740993n — a bigint, never a number', async () => {
    const overSafeInteger = 9007199254740993n; // 2^53 + 1 — silently destroyed by mode: 'number'
    const fixture = await makeProductFixture({ priceMinor: overSafeInteger });
    try {
      const rows = await dbUnpooled
        .select({ priceMinor: variantPrice.priceMinor })
        .from(variantPrice)
        .where(eq(variantPrice.id, fixture.ids.variantPriceId));
      expect(rows).toHaveLength(1);
      expect(typeof rows[0]!.priceMinor).toBe('bigint');
      expect(rows[0]!.priceMinor).toBe(overSafeInteger);
    } finally {
      await fixture.cleanup();
    }
  });
});

describe('citext vs text (AC 6 — PRD §20.4.4)', () => {
  it('given the six slug-like columns, when reading udt_name, then Product.slug and ProductVariant.sku are citext and the other four are plain text', async () => {
    const rows = await query<{ table_name: string; column_name: string; udt_name: string }>(
      `SELECT table_name, column_name, udt_name FROM information_schema.columns
       WHERE table_schema = 'public'
         AND (table_name, column_name) IN (
           ('Product', 'slug'), ('ProductVariant', 'sku'),
           ('Category', 'slug'), ('Collection', 'slug'), ('Tag', 'slug'), ('Redirect', 'fromPath')
         )`,
    );
    const byColumn = new Map(rows.map((r) => [`${r.table_name}.${r.column_name}`, r.udt_name]));
    expect(byColumn.get('Product.slug')).toBe('citext');
    expect(byColumn.get('ProductVariant.sku')).toBe('citext');
    expect(byColumn.get('Category.slug')).toBe('text');
    expect(byColumn.get('Collection.slug')).toBe('text');
    expect(byColumn.get('Tag.slug')).toBe('text');
    expect(byColumn.get('Redirect.fromPath')).toBe('text');
  });
});

describe('foreign keys and their indexes (AC 7)', () => {
  // Extended by phase 5a, deliberately: fk_admin_credential_admin_user_id,
  // fk_admin_recovery_code_admin_user_id and fk_setting_updated_by (migration 0009), plus
  // the seventeen fk_<table>_deleted_by → AdminUser.id of the DM-04 backfill (0011 — the
  // note phase 4 left about deletedBy being FK-less is resolved).
  // Extended by phase 5b, deliberately: the eleven relational FKs of the customer/cart
  // tables (migrations 0012/0013) plus their eight fk_<table>_deleted_by.
  // Extended by phase 5c, deliberately: the sixteen relational FKs of the order/payment
  // tables (migrations 0014/0015) plus their seven fk_<table>_deleted_by, and the two §2.4
  // cross-table FKs — fk_piece_soldorderlineid and fk_cart_giftnoteid (both names are the
  // 5c phase file's, verbatim — they deviate from the snake scheme on purpose).
  // Extended by phase 5d, deliberately: the eighteen relational FKs of the fulfilment/
  // engagement tables (migration 0016) plus their eight fk_<table>_deleted_by,
  // fk_piece_coaid (end of 0016) and the three Order ↔ CommissionRequest cycle FKs
  // (0017) — the last four names are the 5d phase file's ACs, verbatim (squished, like
  // 5c's pair).
  const EXPECTED_FKS = [
    'fk_address_customer_id',
    'fk_address_deleted_by',
    'fk_admin_credential_admin_user_id',
    'fk_admin_credential_deleted_by',
    'fk_admin_recovery_code_admin_user_id',
    'fk_admin_recovery_code_deleted_by',
    'fk_admin_user_deleted_by',
    'fk_alert_event_deleted_by',
    'fk_capacity_booking_order_line_id', // 9a — the X-22 ledger, read-only until phases 20/24/36
    'fk_capacity_booking_product_id', // 9a — denormalised deliberately (PRD §11.5.5.1)
    'fk_cart_customer_id',
    'fk_cart_deleted_by',
    'fk_cart_giftnoteid', // 5c — 5b's debt, paid in 0014
    'fk_cart_line_cart_id',
    'fk_cart_line_deleted_by',
    'fk_cart_line_variant_id',
    'fk_category_deleted_by',
    'fk_category_hero_media_id',
    'fk_category_parent_id',
    'fk_coa_deleted_by', // 5d
    'fk_coa_order_id', // 5d
    'fk_coa_piece_id', // 5d
    'fk_collection_deleted_by',
    'fk_collection_hero_media_id',
    'fk_collection_member_collection_id',
    'fk_collection_member_product_id',
    'fk_commission_request_customer_id', // 5d
    'fk_commission_request_deleted_by', // 5d
    'fk_commission_request_ref_product_id', // 5d
    'fk_commissionrequest_balanceorderid', // 5d — 0017, the phase file's AC 9 name, verbatim
    'fk_commissionrequest_depositorderid', // 5d — 0017, the phase file's AC 9 name, verbatim
    'fk_consent_record_deleted_by',
    'fk_coupon_deleted_by', // 5c
    'fk_coupon_redemption_coupon_id', // 5c
    'fk_coupon_redemption_customer_id', // 5c
    'fk_coupon_redemption_order_id', // 5c
    'fk_customer_default_address_id',
    'fk_customer_deleted_by',
    'fk_edition_deleted_by',
    'fk_enquiry_message_deleted_by', // 5d
    // 14e (migration 0021): FLOW-12.4 attaches the piece SERVER-SIDE from the PDP context, so a
    // dangling productId would be our bug, not a visitor's input — hence a real FK.
    'fk_enquiry_message_product_id', // 14e
    'fk_gift_card_deleted_by', // 5c
    'fk_gift_card_gift_note_id', // 5c
    'fk_gift_card_purchaser_customer_id', // 5c
    'fk_gift_note_deleted_by', // 5c
    'fk_inventory_item_deleted_by',
    'fk_inventory_item_variant_id',
    'fk_media_deleted_by',
    'fk_media_upload_product_id', // 35a — MediaUpload staging table (migration 0027)
    'fk_order_commissionrequestid', // 5d — 0017, the phase file's AC 9 name, verbatim
    'fk_order_customer_id', // 5c
    'fk_order_deleted_by', // 5c
    'fk_order_gift_note_id', // 5c
    'fk_order_line_deleted_by', // 5c
    'fk_order_line_order_id', // 5c
    'fk_order_line_piece_id', // 5c
    'fk_order_line_variant_id', // 5c — reporting only; no read path renders an Order through it (DM-02)
    'fk_payment_deleted_by', // 5c
    'fk_payment_order_id', // 5c
    'fk_piece_coaid', // 5d — phase 4's coaId finally gets its FK; the name is the phase file's, verbatim
    'fk_piece_deleted_by',
    'fk_piece_soldorderlineid', // 5c — NN-04 Guard 2's column finally gets its FK; the index survives
    'fk_piece_variant_id',
    'fk_product_category_id',
    'fk_product_deleted_by',
    'fk_product_edition_id',
    'fk_product_sibling_of_product_id',
    'fk_product_tag_product_id',
    'fk_product_tag_tag_id',
    // 35a — the 1:1 ProductToySafety table (migration 0027).
    'fk_product_toy_safety_certificate_media_id',
    'fk_product_toy_safety_decided_by_admin_user_id',
    'fk_product_toy_safety_deleted_by',
    'fk_product_toy_safety_product_id',
    'fk_product_variant_deleted_by',
    'fk_product_variant_product_id',
    'fk_production_update_commission_request_id', // 5d
    'fk_production_update_deleted_by', // 5d
    'fk_production_update_order_id', // 5d
    'fk_production_update_order_line_id', // 5d
    'fk_redirect_deleted_by',
    'fk_refund_deleted_by', // 5c
    'fk_refund_initiated_by', // 5c — every refund has a named admin actor (D5)
    'fk_refund_order_id', // 5c
    'fk_refund_payment_id', // 5c
    'fk_reservation_cart_id',
    'fk_reservation_deleted_by',
    'fk_reservation_piece_id',
    'fk_reservation_variant_id',
    'fk_return_deleted_by', // 5d
    'fk_return_order_id', // 5d
    'fk_review_customer_id', // 5d
    'fk_review_deleted_by', // 5d
    'fk_review_order_id', // 5d — verified purchase required (canon #28)
    'fk_review_product_id', // 5d
    'fk_session_deleted_by',
    'fk_setting_deleted_by',
    'fk_setting_updated_by',
    'fk_shipment_deleted_by', // 5d
    'fk_shipment_line_order_line_id', // 5d
    'fk_shipment_line_shipment_id', // 5d
    'fk_shipment_order_id', // 5d
    'fk_tag_deleted_by',
    'fk_variant_price_deleted_by',
    'fk_variant_price_variant_id',
    'fk_waitlist_entry_collection_id', // 5d
    'fk_waitlist_entry_converted_order_id', // 5d
    'fk_waitlist_entry_customer_id', // 5d
    'fk_waitlist_entry_deleted_by', // 5d
    'fk_waitlist_entry_product_id', // 5d
    'fk_wishlist_customer_id',
    'fk_wishlist_deleted_by',
    'fk_wishlist_item_deleted_by',
    'fk_wishlist_item_product_id',
    'fk_wishlist_item_wishlist_id',
  ];

  it('given the 114 named FKs, when reading pg_constraint, then every one exists by its exact fk_* name', async () => {
    const rows = await query<{ conname: string }>(
      `SELECT conname FROM pg_constraint WHERE contype = 'f' AND conname LIKE 'fk\\_%'`,
    );
    expect(rows.map((r) => r.conname).sort()).toEqual(EXPECTED_FKS);
  });

  // 4b's query indexes (phase 4b §2.3 — PRD §18.12 Q-1…Q-6, Q-19, plus the price-lookup
  // index), extended by phase 5a's two non-FK read indexes (canon #36/#39), phase 5b's
  // four (Session lookups, Cart expiry, the Reservation sweep — phase 5b §2.3), phase
  // 5c's six Order read indexes (PRD §20.4.5 #14 / phase 5c §2.5) and phase 5d's seven
  // (§2.3 — the Console queues, the PDP review read, the waitlist sweep, the enquiry
  // thread, the production timeline). 5c's idx_order_commission_request_id left this list
  // in 5d: 0017 renamed it to the FK-derived idx_order_commissionrequestid (the FK name is
  // the 5d phase file's AC 9 string, so the derived name is squished too). The idx_*
  // namespace is asserted EXHAUSTIVELY: any phase that adds one must extend this list,
  // deliberately.
  const QUERY_INDEXES = [
    'idx_admin_recovery_code_admin_user_id_used_at', // 31a — redemption + SEC-218's cool-down projection
    'idx_alert_event_type_created_at',
    'idx_capacity_booking_product_id_iso_month', // 9a — open bookings per (product, month), partial on releasedAt IS NULL
    'idx_cart_expires_at',
    'idx_collection_member_collection_id_position',
    'idx_commission_request_email', // 5d
    'idx_commission_request_status', // 5d
    'idx_consent_record_subject_key_purpose',
    'idx_enquiry_message_thread_type_thread_id_sent_at', // 5d
    'idx_media_owner_type_owner_id_position',
    'idx_order_customer_id_placed_at', // 5c — PRD §20.4.5 #14's composite; idx_order_customer_id is the FK index
    'idx_order_email', // 5c
    'idx_order_fulfillment_status', // 5c
    'idx_order_payment_status', // 5c
    'idx_order_status', // 5c
    'idx_product_availability_type',
    'idx_product_category_id_status_published_at',
    'idx_product_status_published_at',
    'idx_product_variant_product_id_position',
    'idx_production_update_created_at', // 5d
    'idx_rate_limit_counter_window_start', // 14e — so a later ops phase can sweep expired windows
    'idx_reservation_expires_at_status',
    'idx_return_status', // 5d
    'idx_review_product_id_status_published_at', // 5d
    'idx_session_expires_at',
    'idx_session_subject_type_subject_id',
    'idx_variant_price_currency_price_minor',
    'idx_waitlist_entry_product_id_type_notified_at', // 5d
  ];

  it('given every FK column and 4b query index, when reading pg_indexes, then an idx_* index exists for each by its exact name', async () => {
    const expectedIndexes = [
      ...EXPECTED_FKS.map((name) => name.replace(/^fk_/, 'idx_')),
      ...QUERY_INDEXES,
    ].sort();
    const rows = await query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'idx\\_%'`,
    );
    expect(rows.map((r) => r.indexname).sort()).toEqual(expectedIndexes);
  });
});

describe('customs relaxed and toy safety moved (AC 8 — phase 35a §2.4a/b, ADM-058/TSG-01)', () => {
  it('given Product, when reading its columns, then the six customs fields are now NULL-able and the three phase-4 toy columns are GONE (moved to ProductToySafety)', async () => {
    const rows = await query<{ column_name: string; is_nullable: string }>(
      `SELECT column_name, is_nullable FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'Product'`,
    );
    const nullable = new Map(rows.map((r) => [r.column_name, r.is_nullable]));
    // Phase 35a §2.4b: relaxed to NULL-able (a DRAFT has no customs yet, SM-07); the 35c
    // publish gate is the enforcer, and the "> 0" CHECKs became "IS NULL OR > 0".
    for (const customs of [
      'hsCode',
      'countryOfOrigin',
      'materialsDeclaration',
      'isHandmadeDeclaration',
      'netWeightGrams',
      'customsValueUsdMinor',
    ]) {
      expect(nullable.get(customs), `${customs} must be NULL-able now`).toBe('YES');
    }
    // Phase 35a §2.4a: the wrongly-named toy columns were backfilled into ProductToySafety and
    // dropped — a child-safety fact has exactly one home now. Names are assembled from
    // fragments so this guard never re-plants (for grep) the very identifiers it asserts gone.
    const droppedToyColumns = [
      ['age', 'Grading', 'Months', 'Min'].join(''),
      ['has', 'Small', 'Parts'].join(''),
      ['safety', 'Certification', 'Json'].join(''),
    ];
    for (const dropped of droppedToyColumns) {
      expect(nullable.get(dropped), `${dropped} must no longer exist on Product`).toBeUndefined();
    }
  });

  it('given ProductToySafety, when reading its columns, then the PRD-named facts exist and productId is its primary key', async () => {
    const rows = await query<{ column_name: string; is_nullable: string }>(
      `SELECT column_name, is_nullable FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'ProductToySafety'`,
    );
    const nullable = new Map(rows.map((r) => [r.column_name, r.is_nullable]));
    expect(nullable.get('ageSuitabilityMonths')).toBe('YES');
    expect(nullable.get('hasLoosePartsDeclaration')).toBe('NO'); // a row exists only once declared
    expect(nullable.get('fillMaterial')).toBe('YES'); // §2.1 correction — publish-gate item, not NOT NULL
    expect(nullable.get('eyeType')).toBe('YES');
    const pk = await query<{ attname: string }>(
      `SELECT a.attname FROM pg_index i
         JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
        WHERE i.indrelid = '"ProductToySafety"'::regclass AND i.indisprimary`,
    );
    expect(pk.map((r) => r.attname)).toEqual(['productId']);
  });
});

describe('the deferred FKs all landed (COA arrived in 5d; OrderLine arrived in 5c)', () => {
  it('given Piece, when reading pg_constraint, then its FKs are fk_piece_variant_id, 5a’s fk_piece_deleted_by, 5c’s fk_piece_soldorderlineid and 5d’s fk_piece_coaid', async () => {
    const rows = await query<{ conname: string }>(
      `SELECT conname FROM pg_constraint WHERE contype = 'f' AND conrelid = '"Piece"'::regclass`,
    );
    expect(rows.map((r) => r.conname).sort()).toEqual([
      'fk_piece_coaid', // 5d §2.4 — phase 4's debt, paid at the end of 0016
      'fk_piece_deleted_by',
      'fk_piece_soldorderlineid', // 5c §2.4 — the FK arrived; uq_piece_sold_order_line_id survives it
      'fk_piece_variant_id',
    ]);
  });

  it('given Piece.soldOrderLineId and Piece.coaId, when reading their columns, then both exist as nullable uuid', async () => {
    const rows = await query<{ column_name: string; udt_name: string; is_nullable: string }>(
      `SELECT column_name, udt_name, is_nullable FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'Piece'
         AND column_name IN ('soldOrderLineId', 'coaId')`,
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.udt_name).toBe('uuid');
      expect(row.is_nullable).toBe('YES');
    }
  });

  it('given polymorphic Media.ownerId, when reading pg_constraint, then Media carries only 5a’s fk_media_deleted_by — ownerId still has no FK', async () => {
    const rows = await query<{ conname: string }>(
      `SELECT conname FROM pg_constraint WHERE contype = 'f' AND conrelid = '"Media"'::regclass`,
    );
    expect(rows.map((r) => r.conname)).toEqual(['fk_media_deleted_by']);
  });
});

describe('updatedAt is trigger-maintained (AC 10 — DM-06)', () => {
  /**
   * The proof is deterministic, not timing-based: write updatedAt back to 2000-01-01 and
   * observe set_updated_at() overwrite it with now(). No trigger ⇒ the year 2000 survives.
   */
  async function assertUpdateBumps(tableName: string, id: string) {
    const rows = await query<{ updatedAt: Date }>(
      `UPDATE "${tableName}" SET "updatedAt" = '2000-01-01T00:00:00Z'
       WHERE "id" = $1 RETURNING "updatedAt"`,
      [id],
    );
    expect(rows, `${tableName}: fixture row not found`).toHaveLength(1);
    expect(
      rows[0]!.updatedAt.getFullYear(),
      `${tableName}: set_updated_at() is not attached`,
    ).toBeGreaterThan(2000);
  }

  it('given a row in each of the 11 entity tables, when UPDATEd, then set_updated_at() bumps updatedAt', async () => {
    const fixture = await makeProductFixture();
    const suffix = fixture.suffix;
    const editionId = newId();
    const mediaId = newId();
    const collectionId = newId();
    const tagId = newId();
    const redirectId = newId();
    try {
      await dbUnpooled.insert(edition).values({
        id: editionId,
        editionCode: `LO-E-${suffix}`, // fixture value only — the minting sequence is phase 5a's
        title: 'Indigo Fields',
        editionSize: 12,
      });
      await dbUnpooled.insert(media).values({
        id: mediaId,
        cloudinaryPublicId: `products/indigo-fields-${suffix}`,
        ownerType: 'PRODUCT',
        ownerId: fixture.ids.productId,
        role: 'HERO',
        // NN-03: real alt text, ≥10 chars, never the product title.
        altText: 'A deep indigo abstract canvas leaning against a whitewashed studio wall.',
        width: 2400,
        height: 3600,
        position: 1,
        isVideo: false,
      });
      await dbUnpooled.insert(collection).values({
        id: collectionId,
        slug: `new-arrivals-${suffix}`,
        title: 'New Arrivals',
        isFeatured: false,
        robots: 'index, follow',
      });
      await dbUnpooled.insert(tag).values({
        id: tagId,
        type: 'material',
        slug: `oil-paint-${suffix}`,
        label: 'Oil paint',
        isDerived: false,
      });
      await dbUnpooled.insert(redirect).values({
        id: redirectId,
        fromPath: `/products/indigo-fields-old-${suffix}`,
        toPath: `/products/indigo-fields-no-7-${suffix}`,
        reason: 'Slug corrected before publish',
      });

      await assertUpdateBumps('Product', fixture.ids.productId);
      await assertUpdateBumps('ProductVariant', fixture.ids.variantId);
      await assertUpdateBumps('VariantPrice', fixture.ids.variantPriceId);
      await assertUpdateBumps('InventoryItem', fixture.ids.inventoryItemId);
      await assertUpdateBumps('Piece', fixture.ids.pieceId);
      await assertUpdateBumps('Category', fixture.ids.categoryLeafId);
      await assertUpdateBumps('Edition', editionId);
      await assertUpdateBumps('Media', mediaId);
      await assertUpdateBumps('Collection', collectionId);
      await assertUpdateBumps('Tag', tagId);
      await assertUpdateBumps('Redirect', redirectId);
    } finally {
      await dbUnpooled.delete(redirect).where(eq(redirect.id, redirectId));
      await dbUnpooled.delete(tag).where(eq(tag.id, tagId));
      await dbUnpooled.delete(collection).where(eq(collection.id, collectionId));
      await dbUnpooled.delete(media).where(eq(media.id, mediaId));
      await dbUnpooled.delete(edition).where(eq(edition.id, editionId));
      await fixture.cleanup();
    }
  });
});
