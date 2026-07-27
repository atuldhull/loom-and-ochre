import { newId } from '@repo/core';
import { pools } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';

import { makeProductFixture } from './helpers/product-fixture';

/**
 * Phase 4b acceptance (§5, criteria 2–13): every catalogue CHECK, UNIQUE, partial unique and
 * query index of migration 0006, proven against the REAL database — the app is switched off
 * and Postgres still refuses (DM-07: the DB is the last line of defence). Each failure case
 * asserts the POSTGRES error — the constraint or index name the server reports — never a
 * generic JS throw.
 *
 * Parallel-safe by construction: every test mints its own fixtures (uuid-suffixed slugs,
 * SKUs, pieceCodes) and deletes its own rows. No TRUNCATE, ever.
 */

async function query<Row>(text: string, params: unknown[] = []): Promise<Row[]> {
  const result = await pools.poolUnpooled.query(text, params);
  return result.rows as Row[];
}

/** Runs a statement Postgres must refuse, and asserts WHICH constraint/index refused it. */
async function expectRefusedBy(constraintName: string, text: string, params: unknown[] = []) {
  let caught: { constraint?: string; message?: string } | undefined;
  try {
    await pools.poolUnpooled.query(text, params);
  } catch (error) {
    caught = error as { constraint?: string; message?: string };
  }
  expect(caught, `expected Postgres to refuse via ${constraintName}`).toBeDefined();
  expect(caught?.constraint, caught?.message).toBe(constraintName);
}

/**
 * A raw Product INSERT for the refusal cases — column-by-column so a deliberate violation
 * (weight 0, lead time 30, a missing capacity) is the ONLY illegal thing in the row.
 */
const INSERT_PRODUCT = `
  INSERT INTO "Product" (
    "id", "slug", "title", "availabilityType", "categoryId", "leadTimeDays",
    "capacitySlotsPerMonth", "releaseDate", "editionId", "editionNumber",
    "hsCode", "countryOfOrigin", "materialsDeclaration", "isHandmadeDeclaration",
    "netWeightGrams", "customsValueUsdMinor"
  ) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
    '9701', 'IN', 'Oil paint on cotton canvas', true, $11, $12
  )`;

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('Category depth (criterion 2 — canon §4.1, chk_category_depth / chk_category_root_iff_no_parent)', () => {
  // ~27 sequential round-trips through the wsproxy: comfortably <10s alone, but the project's
  // 30s testTimeout flaked once with 21 other files hammering the same local Postgres.
  it(
    'given the canon §4.1 tree, when inserting 5 L1 parents and 19 leaves, then all insert — and depth 3, a parentless leaf and a parented L1 are each refused by name',
    { timeout: 120_000 },
    async () => {
      const suffix = newId();
      // The locked tree, canon §4.1 — slugs uuid-suffixed for parallel safety (the literal
      // slugs are phase 6 seed data; the shape is what 4b constrains).
      const tree: Record<string, string[]> = {
        paintings: ['canvas-paintings', 'works-on-paper', 'miniatures', 'framed-art'],
        'wool-crafts': ['hand-knits', 'woven-wall-art', 'felted-objects', 'yarn-and-swatches'],
        crochet: ['crochet-homeware', 'crochet-accessories', 'crochet-decor'],
        toys: ['amigurumi-toys', 'soft-toys', 'keepsake-dolls', 'rattles-and-first-toys'],
        'home-decor': ['wall-decor', 'tabletop', 'cushions-and-throws', 'ornaments-and-hangings'],
      };
      const l1Ids: string[] = [];
      const leafIds: string[] = [];
      try {
        for (const [l1Slug, leaves] of Object.entries(tree)) {
          const l1Id = newId();
          l1Ids.push(l1Id);
          await query(
            `INSERT INTO "Category" ("id", "slug", "title", "parentId", "depth", "position")
           VALUES ($1, $2, $3, NULL, 1, 1)`,
            [l1Id, `${l1Slug}-${suffix}`, l1Slug],
          );
          for (const leafSlug of leaves) {
            const leafId = newId();
            leafIds.push(leafId);
            await query(
              `INSERT INTO "Category" ("id", "slug", "title", "parentId", "depth", "position")
             VALUES ($1, $2, $3, $4, 2, 1)`,
              [leafId, `${leafSlug}-${suffix}`, leafSlug, l1Id],
            );
          }
        }
        expect(leafIds).toHaveLength(19);
        expect(l1Ids).toHaveLength(5);

        // A third level is refused — exactly two levels, ever.
        await expectRefusedBy(
          'chk_category_depth',
          `INSERT INTO "Category" ("id", "slug", "title", "parentId", "depth", "position")
         VALUES ($1, $2, 'Too Deep', $3, 3, 1)`,
          [newId(), `too-deep-${suffix}`, leafIds[0]],
        );
        // A depth-2 row must have a parent…
        await expectRefusedBy(
          'chk_category_root_iff_no_parent',
          `INSERT INTO "Category" ("id", "slug", "title", "parentId", "depth", "position")
         VALUES ($1, $2, 'Orphan Leaf', NULL, 2, 1)`,
          [newId(), `orphan-leaf-${suffix}`],
        );
        // …and a depth-1 row must not.
        await expectRefusedBy(
          'chk_category_root_iff_no_parent',
          `INSERT INTO "Category" ("id", "slug", "title", "parentId", "depth", "position")
         VALUES ($1, $2, 'Parented Root', $3, 1, 1)`,
          [newId(), `parented-root-${suffix}`, l1Ids[0]],
        );
      } finally {
        await query(`DELETE FROM "Category" WHERE "id" = ANY($1)`, [leafIds]);
        await query(`DELETE FROM "Category" WHERE "id" = ANY($1)`, [l1Ids]);
      }
    },
  );
});

describe('Tag vocabulary (criterion 3 — canon §4.2, uq_tag_type_slug)', () => {
  it('given the 9 tag_type values, when inserting one Tag per type, then all insert — and a duplicate (type, slug) is refused by uq_tag_type_slug', async () => {
    const suffix = newId();
    const tagTypes = [
      'material',
      'technique',
      'colour-family',
      'room',
      'occasion',
      'size-class',
      'price-band',
      'availability-type',
      'care',
    ];
    const tagIds: string[] = [];
    try {
      for (const type of tagTypes) {
        const id = newId();
        tagIds.push(id);
        await query(
          `INSERT INTO "Tag" ("id", "type", "slug", "label", "isDerived")
           VALUES ($1, $2, $3, $4, $5)`,
          [
            id,
            type,
            `value-${suffix}`,
            'Value',
            type === 'price-band' || type === 'availability-type',
          ],
        );
      }
      // The same slug under 9 DIFFERENT types just succeeded — the pair is the identity.
      expect(tagIds).toHaveLength(9);
      await expectRefusedBy(
        'uq_tag_type_slug',
        `INSERT INTO "Tag" ("id", "type", "slug", "label", "isDerived")
         VALUES ($1, 'material', $2, 'Value again', false)`,
        [newId(), `value-${suffix}`],
      );
    } finally {
      await query(`DELETE FROM "Tag" WHERE "id" = ANY($1)`, [tagIds]);
    }
  });
});

describe('VariantPrice CHECKs (criterion 4 — NN-12, DM-01, D1)', () => {
  it('given a variant, when writing a zero/negative price, a zero compare-at, a zero cost floor or a JPY row, then each is refused by name', async () => {
    const fixture = await makeProductFixture();
    const { variantId } = fixture.ids;
    const insertPrice = `
      INSERT INTO "VariantPrice" ("id", "variantId", "currency", "priceMinor", "compareAtPriceMinor", "costFloorMinor")
      VALUES ($1, $2, $3, $4, $5, $6)`;
    try {
      await expectRefusedBy('chk_variant_price_price_minor_positive', insertPrice, [
        newId(),
        variantId,
        'USD',
        0,
        null,
        null,
      ]);
      await expectRefusedBy('chk_variant_price_price_minor_positive', insertPrice, [
        newId(),
        variantId,
        'USD',
        -1,
        null,
        null,
      ]);
      await expectRefusedBy('chk_variant_price_compare_at_price_minor_positive', insertPrice, [
        newId(),
        variantId,
        'USD',
        990000,
        0,
        null,
      ]);
      await expectRefusedBy('chk_variant_price_cost_floor_minor_positive', insertPrice, [
        newId(),
        variantId,
        'USD',
        990000,
        null,
        0,
      ]);
      // D1: the v1 currency domain is closed. JPY is not hidden, not converted — refused.
      await expectRefusedBy('chk_variant_price_currency_v1_domain', insertPrice, [
        newId(),
        variantId,
        'JPY',
        990000,
        null,
        null,
      ]);
    } finally {
      await fixture.cleanup();
    }
  });
});

describe('InventoryItem CHECKs and 1:1 (criterion 5 — DM-07, DM-08)', () => {
  it('given a stock row, when driving quantity or reservedQuantity negative, reserving past stock, or adding a second row per variant, then each is refused by name', async () => {
    const fixture = await makeProductFixture();
    const { inventoryItemId, variantId } = fixture.ids;
    try {
      await expectRefusedBy(
        'chk_inventory_item_quantity_non_negative',
        `UPDATE "InventoryItem" SET "quantity" = -1 WHERE "id" = $1`,
        [inventoryItemId],
      );
      await expectRefusedBy(
        'chk_inventory_item_reserved_quantity_non_negative',
        `UPDATE "InventoryItem" SET "reservedQuantity" = -1 WHERE "id" = $1`,
        [inventoryItemId],
      );
      // quantity = 1: reserving 2 promises stock that does not exist.
      await expectRefusedBy(
        'chk_inventory_item_reserved_within_quantity',
        `UPDATE "InventoryItem" SET "reservedQuantity" = 2 WHERE "id" = $1`,
        [inventoryItemId],
      );
      await expectRefusedBy(
        'uq_inventory_item_variant_id',
        `INSERT INTO "InventoryItem" ("id", "variantId", "quantity", "reservedQuantity")
         VALUES ($1, $2, 1, 0)`,
        [newId(), variantId],
      );
    } finally {
      await fixture.cleanup();
    }
  });
});

describe('one price row per (variantId, currency) (criterion 6 — DM-12)', () => {
  it('given a variant with an INR price, when inserting a second INR row, then uq_variant_price_variant_id_currency refuses it', async () => {
    const fixture = await makeProductFixture();
    try {
      await expectRefusedBy(
        'uq_variant_price_variant_id_currency',
        `INSERT INTO "VariantPrice" ("id", "variantId", "currency", "priceMinor")
         VALUES ($1, $2, 'INR', 910000)`,
        [newId(), fixture.ids.variantId],
      );
    } finally {
      await fixture.cleanup();
    }
  });
});

describe('editions are a group, not a scalar (criterion 7 — DM-13)', () => {
  it('given an Edition of 12, when two Products claim No. 7 or a Product sets only one edition field, then uq_product_edition_id_edition_number / chk_product_edition_both_or_neither refuse', async () => {
    const first = await makeProductFixture();
    const second = await makeProductFixture();
    const editionId = newId();
    try {
      await query(
        `INSERT INTO "Edition" ("id", "editionCode", "title", "editionSize")
         VALUES ($1, $2, 'Indigo Fields', 12)`,
        [editionId, `LO-E-${first.suffix}`],
      );
      // No. 7 goes to the first Product…
      await query(`UPDATE "Product" SET "editionId" = $1, "editionNumber" = 7 WHERE "id" = $2`, [
        editionId,
        first.ids.productId,
      ]);
      // …and can never be claimed twice.
      await expectRefusedBy(
        'uq_product_edition_id_edition_number',
        `UPDATE "Product" SET "editionId" = $1, "editionNumber" = 7 WHERE "id" = $2`,
        [editionId, second.ids.productId],
      );
      // Both-or-neither, in both directions.
      await expectRefusedBy(
        'chk_product_edition_both_or_neither',
        `UPDATE "Product" SET "editionId" = $1, "editionNumber" = NULL WHERE "id" = $2`,
        [editionId, second.ids.productId],
      );
      await expectRefusedBy(
        'chk_product_edition_both_or_neither',
        `UPDATE "Product" SET "editionId" = NULL, "editionNumber" = 8 WHERE "id" = $1`,
        [second.ids.productId],
      );
      // (editionNumber = 13 in an edition of 12 is 4c's criterion — it needs a trigger.)
    } finally {
      await second.cleanup();
      await first.cleanup();
      await query(`DELETE FROM "Edition" WHERE "id" = $1`, [editionId]);
    }
  });
});

describe('a Piece is sold once — GUARD 2 of NN-04 (criterion 8 — DM-07b, uq_piece_sold_order_line_id)', () => {
  it('given two Pieces, when both carry a null soldOrderLineId both live — and when both claim one soldOrderLineId the second is refused', async () => {
    const first = await makeProductFixture();
    const second = await makeProductFixture();
    // The guard was built in 4b, BEFORE OrderLine existed; 5c added fk_piece_soldorderlineid
    // (phase 5c §2.4), so claiming a Piece now needs a REAL OrderLine — a random uuid would
    // trip the FK before the unique index gets its say.
    const orderId = newId();
    const orderLineId = newId();
    const suffix = newId();
    try {
      // Two null soldOrderLineIds coexist: the partial predicate ignores unsold Pieces.
      const unsold = await query<{ count: string }>(
        `SELECT count(*) AS count FROM "Piece" WHERE "id" = ANY($1) AND "soldOrderLineId" IS NULL`,
        [[first.ids.pieceId, second.ids.pieceId]],
      );
      expect(unsold[0]?.count).toBe('2');

      await query(
        `INSERT INTO "Order" (
           "id", "orderNumber", "email", "status", "paymentStatus", "fulfillmentStatus",
           "currency", "subtotalMinor", "shippingMinor", "taxMinor", "discountMinor",
           "totalMinor", "taxBreakdownJson", "billingAddressSnapshotJson",
           "shippingAddressSnapshotJson", "isGift", "channel"
         ) VALUES (
           $1, $2, $3, 'PLACED', 'PAID', 'UNFULFILLED', 'INR', 840000, 0, 0, 0, 840000,
           '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, false, 'WEB'
         )`,
        [orderId, `LO-${suffix}`, `julian-${suffix}@example.test`],
      );
      await query(
        `INSERT INTO "OrderLine" (
           "id", "orderId", "variantId", "pieceId",
           "titleSnapshot", "skuSnapshot", "productSlugSnapshot", "mediaUrlSnapshot",
           "unitPriceMinor", "currency", "taxRatePct", "taxAmountMinor",
           "availabilityTypeSnapshot", "leadTimeDaysSnapshot", "hsCodeSnapshot",
           "countryOfOriginSnapshot", "quantity", "fulfillmentStatus", "isFinalSale"
         ) VALUES (
           $1, $2, $3, $4, 'Indigo Fields No. 7', 'LO-CP-X', 'indigo-fields-no-7',
           'https://res.cloudinary.com/demo/hero.jpg', 840000, 'INR', '12.00', 90000,
           'ONE_OF_A_KIND', 2, '9701', 'IN', 1, 'UNFULFILLED', false
         )`,
        [orderLineId, orderId, first.ids.variantId, first.ids.pieceId],
      );

      await query(`UPDATE "Piece" SET "soldOrderLineId" = $1 WHERE "id" = $2`, [
        orderLineId,
        first.ids.pieceId,
      ]);
      // The same order line can never buy a second Piece: PIECE_SOLD, never a 500 (DM-07c).
      await expectRefusedBy(
        'uq_piece_sold_order_line_id',
        `UPDATE "Piece" SET "soldOrderLineId" = $1 WHERE "id" = $2`,
        [orderLineId, second.ids.pieceId],
      );
    } finally {
      await query(`UPDATE "Piece" SET "soldOrderLineId" = NULL WHERE "id" = $1`, [
        first.ids.pieceId,
      ]);
      await query(`DELETE FROM "OrderLine" WHERE "id" = $1`, [orderLineId]);
      await query(`DELETE FROM "Order" WHERE "id" = $1`, [orderId]);
      await second.cleanup();
      await first.cleanup();
    }
  });
});

describe('catalogue identity uniques (criterion 9 — DM-03, DM-08, PRD §20.4.4)', () => {
  it('given two full fixtures, when duplicating pieceCode, Piece.variantId, a case-differing SKU or a second default variant, then each is refused by name', async () => {
    const first = await makeProductFixture();
    const second = await makeProductFixture();
    const insertVariant = `
      INSERT INTO "ProductVariant" ("id", "productId", "sku", "variantSlug", "title", "weightGrams", "dimensionsMmJson", "position", "isDefault")
      VALUES ($1, $2, $3, $4, 'Second', 900, '{"w":500,"h":700,"d":30}', 2, $5)`;
    try {
      await expectRefusedBy(
        'uq_piece_piece_code',
        `UPDATE "Piece" SET "pieceCode" = $1 WHERE "id" = $2`,
        [`LO-P-${first.suffix}`, second.ids.pieceId],
      );
      await expectRefusedBy(
        'uq_piece_variant_id',
        `INSERT INTO "Piece" ("id", "variantId", "pieceCode", "uniqueDimensionsMmJson")
         VALUES ($1, $2, $3, '{"w":1,"h":1,"d":1}')`,
        [newId(), first.ids.variantId, `LO-P-DUP-${first.suffix}`],
      );
      // sku is citext: lo-cp-… IS LO-CP-… (criterion 9's case-differing duplicate).
      await expectRefusedBy('uq_product_variant_sku', insertVariant, [
        newId(),
        second.ids.productId,
        `lo-cp-${first.suffix}`,
        'second',
        false,
      ]);
      // One default variant per Product (partial unique WHERE "isDefault").
      await expectRefusedBy('uq_product_variant_product_id_is_default', insertVariant, [
        newId(),
        first.ids.productId,
        `LO-CP-B-${first.suffix}`,
        'second-default',
        true,
      ]);
    } finally {
      await second.cleanup();
      await first.cleanup();
    }
  });
});

describe('altText is a real sentence (criterion 10 — NN-03, chk_media_alt_text_min_length)', () => {
  it("given a Media row, when altText is '' or 'photo' it is refused — and a real ten-plus-character sentence is accepted", async () => {
    const fixture = await makeProductFixture();
    const mediaId = newId();
    const insertMedia = `
      INSERT INTO "Media" ("id", "cloudinaryPublicId", "ownerType", "ownerId", "role", "altText", "width", "height", "position", "isVideo")
      VALUES ($1, $2, 'PRODUCT', $3, 'HERO', $4, 2400, 3600, 1, false)`;
    try {
      await expectRefusedBy('chk_media_alt_text_min_length', insertMedia, [
        newId(),
        `products/indigo-${fixture.suffix}`,
        fixture.ids.productId,
        '',
      ]);
      await expectRefusedBy('chk_media_alt_text_min_length', insertMedia, [
        newId(),
        `products/indigo-${fixture.suffix}`,
        fixture.ids.productId,
        'photo',
      ]);
      await query(insertMedia, [
        mediaId,
        `products/indigo-${fixture.suffix}`,
        fixture.ids.productId,
        'A deep indigo abstract canvas leaning against a whitewashed studio wall.',
      ]);
    } finally {
      await query(`DELETE FROM "Media" WHERE "id" = $1`, [mediaId]);
      await fixture.cleanup();
    }
  });
});

describe('Product CHECKs (criterion 11 — customs, lead time, capacity, release date)', () => {
  it('given a leaf Category, when a Product has zero weight, zero customs value, a 30-day ONE_OF_A_KIND lead time, an MTO with no capacity or a PRE_ORDER with no release date, then each is refused by name', async () => {
    const fixture = await makeProductFixture();
    const { categoryLeafId } = fixture.ids;
    const productParams = (overrides: {
      availabilityType?: string;
      leadTimeDays?: number;
      capacitySlotsPerMonth?: number | null;
      releaseDate?: string | null;
      netWeightGrams?: number;
      customsValueUsdMinor?: number;
    }) => [
      newId(),
      `refused-${newId()}`,
      'Refused Product',
      overrides.availabilityType ?? 'ONE_OF_A_KIND',
      categoryLeafId,
      overrides.leadTimeDays ?? 2,
      overrides.capacitySlotsPerMonth ?? null,
      overrides.releaseDate ?? null,
      null,
      null,
      overrides.netWeightGrams ?? 1200,
      overrides.customsValueUsdMinor ?? 21500,
    ];
    try {
      await expectRefusedBy(
        'chk_product_net_weight_grams_positive',
        INSERT_PRODUCT,
        productParams({ netWeightGrams: 0 }),
      );
      await expectRefusedBy(
        'chk_product_customs_value_usd_minor_positive',
        INSERT_PRODUCT,
        productParams({ customsValueUsdMinor: 0 }),
      );
      // Canon §5.1: ONE_OF_A_KIND packs and dispatches in 1–3 days; 30 is a lie.
      await expectRefusedBy(
        'chk_product_lead_time',
        INSERT_PRODUCT,
        productParams({ leadTimeDays: 30 }),
      );
      await expectRefusedBy(
        'chk_product_made_to_order_capacity',
        INSERT_PRODUCT,
        productParams({
          availabilityType: 'MADE_TO_ORDER',
          leadTimeDays: 21,
          capacitySlotsPerMonth: null,
        }),
      );
      await expectRefusedBy(
        'chk_product_pre_order_release_date',
        INSERT_PRODUCT,
        productParams({ availabilityType: 'PRE_ORDER', leadTimeDays: 0, releaseDate: null }),
      );
    } finally {
      await fixture.cleanup();
    }
  });
});

describe('the must-succeed transitions (criterion 12 — canon §5.1, "When it sells out")', () => {
  it('given a ONE_OF_A_KIND with leadTimeDays 2, when it sells and becomes SOLD_ARCHIVED, then chk_product_lead_time does not refuse it', async () => {
    const fixture = await makeProductFixture();
    try {
      const rows = await query<{ leadTimeDays: number }>(
        `UPDATE "Product" SET "availabilityType" = 'SOLD_ARCHIVED', "soldAt" = now()
         WHERE "id" = $1 RETURNING "leadTimeDays"`,
        [fixture.ids.productId],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.leadTimeDays).toBe(2); // untouched — the row keeps whatever it had
    } finally {
      await fixture.cleanup();
    }
  });

  it('given a MADE_TO_ORDER with capacity 4 and leadTimeDays 21, when it becomes SOLD_ARCHIVED, then it KEEPS its capacity', async () => {
    const fixture = await makeProductFixture({ availabilityType: 'MADE_TO_ORDER' });
    try {
      const rows = await query<{ capacitySlotsPerMonth: number; leadTimeDays: number }>(
        `UPDATE "Product" SET "availabilityType" = 'SOLD_ARCHIVED'
         WHERE "id" = $1 RETURNING "capacitySlotsPerMonth", "leadTimeDays"`,
        [fixture.ids.productId],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.capacitySlotsPerMonth).toBe(4); // "null otherwise" would forbid this
      expect(rows[0]?.leadTimeDays).toBe(21);
    } finally {
      await fixture.cleanup();
    }
  });

  it('given a PRE_ORDER, when it releases into LIMITED_STOCK with a legal lead time, then it KEEPS its releaseDate', async () => {
    const fixture = await makeProductFixture({ availabilityType: 'PRE_ORDER' });
    try {
      const rows = await query<{ releaseDate: string }>(
        `UPDATE "Product" SET "availabilityType" = 'LIMITED_STOCK', "leadTimeDays" = 2
         WHERE "id" = $1 RETURNING "releaseDate"`,
        [fixture.ids.productId],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.releaseDate).toBeTruthy(); // "null otherwise" would forbid this
    } finally {
      await fixture.cleanup();
    }
  });
});

describe('every 4b name exists, exactly (criterion 13)', () => {
  it('given migrations 0006, 0013, 0014/0015 and 0016, when reading pg_constraint, then the chk_* namespace is exactly the 17 catalogue CHECKs plus 5b’s cart CHECK plus 5c’s nine commerce CHECKs plus 5d’s three', async () => {
    const rows = await query<{ conname: string }>(
      `SELECT conname FROM pg_constraint WHERE contype = 'c' AND conname LIKE 'chk\\_%'`,
    );
    expect(rows.map((r) => r.conname).sort()).toEqual([
      'chk_cartline_quantity_positive', // 5b (migration 0013) — the phase file names it verbatim
      'chk_category_depth',
      'chk_category_root_iff_no_parent',
      'chk_coupon_percent_range', // 5c — 1..100 when set; NULL (FIXED/FREE_SHIPPING) passes
      'chk_edition_size_positive',
      'chk_gift_note_message_length', // 5c — ≤300 chars
      'chk_inventory_item_quantity_non_negative',
      'chk_inventory_item_reserved_quantity_non_negative',
      'chk_inventory_item_reserved_within_quantity',
      'chk_media_alt_text_min_length',
      'chk_media_upload_status', // 35a — MediaUpload staging status domain (migration 0027)
      'chk_order_cancelled_has_reason', // 5c
      'chk_order_line_quantity_positive', // 5c
      'chk_order_line_unit_price_minor_positive', // 5c — §14.6 step 10 / PRD §20.4.8
      'chk_order_on_hold_has_reason', // 5c
      'chk_order_total_minor_non_negative', // 5c
      'chk_payment_amount_minor_positive', // 5c
      'chk_product_customs_value_usd_minor_positive',
      'chk_product_edition_both_or_neither',
      'chk_product_lead_time',
      'chk_product_made_to_order_capacity',
      'chk_product_net_weight_grams_positive',
      'chk_product_pre_order_release_date',
      // 35a — the 1:1 ProductToySafety table (migration 0027).
      'chk_product_toy_safety_certification_decision',
      'chk_product_toy_safety_certified_needs_evidence',
      'chk_product_toy_safety_eye_type',
      'chk_product_toy_safety_fill_material',
      'chk_product_toy_safety_not_certified_needs_reason',
      'chk_product_toy_safety_plastic_eyes_need_age',
      'chk_production_update_percent_complete', // 5d — the locked 30|60|90 cadence (canon #31)
      'chk_refund_amount_minor_positive', // 5c
      'chk_review_rating_range', // 5d — 1..5 (canon #28)
      'chk_shipment_line_quantity_positive', // 5d
      'chk_variant_price_compare_at_price_minor_positive',
      'chk_variant_price_cost_floor_minor_positive',
      'chk_variant_price_currency_v1_domain',
      'chk_variant_price_price_minor_positive',
    ]);
  });

  it('given migrations 0006, 0009, 0012/0013, 0014/0015 and 0016, when reading pg_constraint, then the uq_* UNIQUE-constraint namespace is exactly the 12 catalogue + 4 ops/admin + 6 customer/cart + 6 order/payment + 4 fulfilment/engagement UNIQUEs', async () => {
    const rows = await query<{ conname: string }>(
      `SELECT conname FROM pg_constraint WHERE contype = 'u' AND conname LIKE 'uq\\_%'`,
    );
    expect(rows.map((r) => r.conname).sort()).toEqual([
      // Phase 5a (migration 0009) — canon #33, #34, #37, #38.
      'uq_admin_credential_credential_id',
      // Phase 30b (migration 0022) — the ON CONFLICT target of the admin sign-in counter.
      // Without it the increment is a read-then-write and the rate limit is a suggestion.
      'uq_admin_sign_in_attempt_bucket_key_window_started_at',
      'uq_admin_user_google_subject',
      'uq_capacity_booking_order_line_id', // 9a — one booking per OrderLine, forever (PRD §11.5.5.1)
      // Phase 5b (migrations 0012/0013) — canon #11, #23, #25, #26. The two 5b PARTIAL
      // uniques (uq_address_customerid_default, uq_reservation_pieceid_active) are
      // indexes, not constraints — asserted below with the phase-4 pair.
      'uq_cart_token',
      // Phase 4b (migration 0006).
      'uq_category_slug',
      'uq_coa_coa_number', // 5d — one certificate number, ever (DM-03)
      'uq_coa_piece_id', // 5d — one certificate per Piece (canon #32)
      'uq_collection_slug',
      'uq_commission_request_commission_ref', // 5d — LO-C-0031 is unique (DM-03)
      'uq_coupon_code', // 5c — citext: SUMMER10 and summer10 are the same code
      'uq_customer_email', // 5b — citext: case-insensitively unique
      'uq_edition_edition_code',
      'uq_gift_card_code_hash', // 5c — [BLOCKED: OQ-14], table only
      'uq_inventory_item_variant_id',
      'uq_media_upload_product_id_client_queue_id', // 35a — a reload must not enqueue a file twice
      'uq_order_order_number', // 5c — DM-03: LO-10042 is unique
      'uq_payment_gateway_gateway_intent_id', // 5c
      'uq_payment_orderid_idempotencykey', // 5c — DM-11 capture/void dedupe (phase-file name, verbatim)
      'uq_piece_piece_code',
      'uq_piece_variant_id',
      'uq_product_edition_id_edition_number',
      'uq_product_slug',
      'uq_product_variant_product_id_variant_slug', // 9a — ?variant= resolves to at most one (FR-PDP-014; phase 4's deferred rule)
      'uq_product_variant_sku',
      'uq_redirect_from_path',
      'uq_refund_orderid_paymentid_idempotencykey', // 5c — DM-11 refund dedupe (phase-file name, verbatim)
      'uq_review_order_id_product_id', // 5d — two reviews from one purchase (PRD §20.4.8)
      'uq_session_token_hash', // 5b
      'uq_setting_key_scope', // 5a
      'uq_tag_type_slug',
      'uq_variant_price_variant_id_currency',
      'uq_webhook_event_external_event_id', // 5a — the double-refund stopper (PRD §20.4.8)
      'uq_wishlist_customer_id', // 5b — one list per Customer at v1 (OQ-09)
      'uq_wishlist_item_wishlist_id_product_id', // 5b
      'uq_wishlist_share_token', // 5b
    ]);
  });

  it('given the five partial uniques (4b + 5b + 5d), when reading pg_indexes, then each exists by name WITH its WHERE predicate', async () => {
    const rows = await query<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef FROM pg_indexes
       WHERE schemaname = 'public'
         AND indexname IN ('uq_piece_sold_order_line_id', 'uq_product_variant_product_id_is_default',
                           'uq_address_customerid_default', 'uq_reservation_pieceid_active',
                           'uq_waitlist_entry_email_product_id_type')`,
    );
    const byName = new Map(rows.map((r) => [r.indexname, r.indexdef]));
    expect(byName.get('uq_piece_sold_order_line_id')).toMatch(/UNIQUE/);
    expect(byName.get('uq_piece_sold_order_line_id')).toMatch(
      /WHERE.*soldOrderLineId.*IS NOT NULL/,
    );
    expect(byName.get('uq_product_variant_product_id_is_default')).toMatch(/UNIQUE/);
    // The predicate is exactly PRD §20.4.4's — "isDefault", with no deletedAt clause.
    expect(byName.get('uq_product_variant_product_id_is_default')).toMatch(/WHERE\s+"isDefault"/);
    expect(byName.get('uq_product_variant_product_id_is_default')).not.toMatch(/deletedAt/);
    // 5b — at most one default Address per customer (phase 5b §2.3).
    expect(byName.get('uq_address_customerid_default')).toMatch(/UNIQUE/);
    expect(byName.get('uq_address_customerid_default')).toMatch(/WHERE\s+"isDefault"/);
    // 5b — NN-04: one live Reservation per Piece (PRD §20.4.8). The predicate is the point.
    expect(byName.get('uq_reservation_pieceid_active')).toMatch(/UNIQUE/);
    expect(byName.get('uq_reservation_pieceid_active')).toMatch(
      /WHERE.*status.*=.*'ACTIVE'::reservation_status/,
    );
    // 5d — one un-notified WaitlistEntry per (email, productId, type); once notified, the
    // triple may join again (PRD §20.4.6 #27 — the partial predicate is the point).
    expect(byName.get('uq_waitlist_entry_email_product_id_type')).toMatch(/UNIQUE/);
    expect(byName.get('uq_waitlist_entry_email_product_id_type')).toMatch(
      /WHERE.*notifiedAt.*IS NULL/,
    );
  });

  it('given PRD §18.12 Q-1…Q-6 and Q-19, when reading pg_indexes, then every named read index and the price-lookup index exist by name', async () => {
    // The exhaustive idx_* namespace assertion lives in catalogue-schema.test.ts; this is
    // criterion 13's by-name containment check for the §2.3 list.
    const expected = [
      'idx_collection_member_collection_id_position',
      'idx_media_owner_type_owner_id_position',
      'idx_product_availability_type',
      'idx_product_category_id_status_published_at',
      'idx_product_sibling_of_product_id',
      'idx_product_status_published_at',
      'idx_product_tag_tag_id', // the facet index (4a)
      'idx_product_variant_product_id_position',
      'idx_variant_price_currency_price_minor', // the price-lookup index (phase 4b §2.3)
    ];
    const rows = await query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY($1)`,
      [expected],
    );
    expect(rows.map((r) => r.indexname).sort()).toEqual(expected);
  });
});
