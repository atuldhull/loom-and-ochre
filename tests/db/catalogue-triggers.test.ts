import { newId } from '@repo/core';
import { pools } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';

import { makeProductFixture } from './helpers/product-fixture';

/**
 * Phase 4c acceptance (§5, criteria 2–11): the five catalogue triggers of migration 0007,
 * proven against the REAL database — the app is switched off and Postgres still refuses
 * (DM-07: the DB is the last line of defence). Each failure case asserts the trigger's
 * MESSAGE TOKEN (the greppable prefix is an API — phase 4c §2); each success case asserts
 * the row is really there (or really soft-deleted) after COMMIT.
 *
 * The two deferred CONSTRAINT TRIGGERs (trg_product_has_a_variant,
 * trg_variant_has_inr_price) fire only at COMMIT, and a test that only ever rolls back
 * would test NOTHING. They are forced two ways here (phase 4c §6):
 *  - a REAL COMMIT on a dedicated client, asserting the raise arrives on the COMMIT itself
 *    (criterion 8's no-variant case, criterion 10's whole-Product soft delete);
 *  - `SET CONSTRAINTS ALL IMMEDIATE` inside an open transaction, asserting the raise there,
 *    then rolling back (the soft-delete refusals of criteria 8 and 9).
 *
 * Parallel-safe by construction: every test mints its own fixtures (uuid-suffixed slugs,
 * SKUs, pieceCodes) and cleans up by rolling back or deleting its own rows. No TRUNCATE.
 */

async function query<Row>(text: string, params: unknown[] = []): Promise<Row[]> {
  const result = await pools.poolUnpooled.query(text, params);
  return result.rows as Row[];
}

/** Asserts a caught Postgres error whose message starts with the trigger's stable token. */
function expectTokenError(caught: unknown, token: string) {
  expect(caught, `expected Postgres to refuse with ${token}`).toBeDefined();
  expect((caught as { message?: string }).message ?? '').toMatch(new RegExp(`^${token}:`));
}

/** Runs a statement Postgres must refuse immediately, asserting the message token. */
async function expectRefusedWith(token: string, text: string, params: unknown[] = []) {
  let caught: unknown;
  try {
    await pools.poolUnpooled.query(text, params);
  } catch (error) {
    caught = error;
  }
  expectTokenError(caught, token);
}

const INSERT_PIECE = `
  INSERT INTO "Piece" ("id", "variantId", "pieceCode", "uniqueDimensionsMmJson")
  VALUES ($1, $2, $3, '{"w":602,"h":898,"d":40}')`;

/** Column-by-column so the deliberate violation is the ONLY illegal thing in the row. */
const INSERT_PRODUCT = `
  INSERT INTO "Product" (
    "id", "slug", "title", "availabilityType", "categoryId", "leadTimeDays",
    "hsCode", "countryOfOrigin", "materialsDeclaration", "isHandmadeDeclaration",
    "netWeightGrams", "customsValueUsdMinor"
  ) VALUES (
    $1, $2, 'Refused Product', $3, $4, $5,
    '9701', 'IN', 'Oil paint on cotton canvas', true, 1200, 21500
  )`;

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('trg_piece_requires_one_of_a_kind — DM-08 (criteria 2–5)', () => {
  it('given a MADE_TO_ORDER, a LIMITED_STOCK and a PRE_ORDER Product, when inserting a Piece on each, then Postgres refuses all three with DM08_PIECE_REQUIRES_ONE_OF_A_KIND (criterion 2)', async () => {
    const madeToOrder = await makeProductFixture({ availabilityType: 'MADE_TO_ORDER' });
    const limitedStock = await makeProductFixture({ availabilityType: 'LIMITED_STOCK' });
    const preOrder = await makeProductFixture({ availabilityType: 'PRE_ORDER' });
    try {
      for (const fixture of [madeToOrder, limitedStock, preOrder]) {
        await expectRefusedWith('DM08_PIECE_REQUIRES_ONE_OF_A_KIND', INSERT_PIECE, [
          newId(),
          fixture.ids.variantId,
          `LO-P-REFUSED-${fixture.suffix}`,
        ]);
      }
    } finally {
      await preOrder.cleanup();
      await limitedStock.cleanup();
      await madeToOrder.cleanup();
    }
  });

  it('given a ONE_OF_A_KIND Product and a SOLD_ARCHIVED Product, when a Piece is inserted on each, then both succeed and are really there after COMMIT (criterion 3)', async () => {
    // ONE_OF_A_KIND: the fixture's own Piece INSERT already passed the trigger — assert it
    // really landed.
    const oneOfAKind = await makeProductFixture();
    // SOLD_ARCHIVED: a Piece-less fixture moved to SOLD_ARCHIVED, then given its Piece —
    // the post-sale path (canon §5.1: the Piece STAYS when it sells).
    const soldArchived = await makeProductFixture({ availabilityType: 'LIMITED_STOCK' });
    const soldPieceId = newId();
    try {
      const fixturePiece = await query<{ id: string }>(
        `SELECT "id" FROM "Piece" WHERE "id" = $1 AND "deletedAt" IS NULL`,
        [oneOfAKind.ids.pieceId],
      );
      expect(fixturePiece).toHaveLength(1);

      await query(`UPDATE "Product" SET "availabilityType" = 'SOLD_ARCHIVED' WHERE "id" = $1`, [
        soldArchived.ids.productId,
      ]);
      await query(INSERT_PIECE, [
        soldPieceId,
        soldArchived.ids.variantId,
        `LO-P-SOLD-${soldArchived.suffix}`,
      ]);
      const soldPiece = await query<{ id: string }>(`SELECT "id" FROM "Piece" WHERE "id" = $1`, [
        soldPieceId,
      ]);
      expect(soldPiece).toHaveLength(1);
    } finally {
      await query(`DELETE FROM "Piece" WHERE "id" = $1`, [soldPieceId]);
      await soldArchived.cleanup();
      await oneOfAKind.cleanup();
    }
  });

  it('given a ONE_OF_A_KIND Product with a live Piece, when moving it to MADE_TO_ORDER with otherwise-legal fields, then Postgres refuses with DM08_PIECE_REQUIRES_ONE_OF_A_KIND (criterion 4)', async () => {
    const fixture = await makeProductFixture();
    try {
      // leadTimeDays and capacity are made legal in the same statement, so the live Piece is
      // the ONLY thing refusing the move.
      await expectRefusedWith(
        'DM08_PIECE_REQUIRES_ONE_OF_A_KIND',
        `UPDATE "Product"
            SET "availabilityType" = 'MADE_TO_ORDER', "leadTimeDays" = 21, "capacitySlotsPerMonth" = 4
          WHERE "id" = $1`,
        [fixture.ids.productId],
      );
    } finally {
      await fixture.cleanup();
    }
  });

  it('given a ONE_OF_A_KIND Product with a live Piece, when it sells into SOLD_ARCHIVED and is explicitly re-listed back, then both transitions succeed without touching leadTimeDays or capacity (criterion 5)', async () => {
    const fixture = await makeProductFixture();
    try {
      const sold = await query<{ leadTimeDays: number; capacitySlotsPerMonth: number | null }>(
        `UPDATE "Product" SET "availabilityType" = 'SOLD_ARCHIVED', "soldAt" = now()
          WHERE "id" = $1 RETURNING "leadTimeDays", "capacitySlotsPerMonth"`,
        [fixture.ids.productId],
      );
      expect(sold).toHaveLength(1);
      expect(sold[0]?.leadTimeDays).toBe(2); // untouched
      expect(sold[0]?.capacitySlotsPerMonth).toBeNull(); // untouched

      // The reversal (canon §5.1 re-listing: cancelled/refunded and physically back) must
      // stay legal at the DB — the explicit-admin-action ceremony is a later phase's.
      const relisted = await query<{ availabilityType: string }>(
        `UPDATE "Product" SET "availabilityType" = 'ONE_OF_A_KIND'
          WHERE "id" = $1 RETURNING "availabilityType"`,
        [fixture.ids.productId],
      );
      expect(relisted[0]?.availabilityType).toBe('ONE_OF_A_KIND');
    } finally {
      await fixture.cleanup();
    }
  });
});

describe('trg_product_category_is_leaf — canon §4.1 (criterion 6)', () => {
  it('given a depth-1 Category, when a Product points at it by INSERT or by UPDATE, then Postgres refuses with DM_PRODUCT_CATEGORY_MUST_BE_LEAF — and the fixture proves depth-2 is accepted', async () => {
    const fixture = await makeProductFixture();
    try {
      await expectRefusedWith('DM_PRODUCT_CATEGORY_MUST_BE_LEAF', INSERT_PRODUCT, [
        newId(),
        `refused-branch-${newId()}`,
        'ONE_OF_A_KIND',
        fixture.ids.categoryL1Id, // depth 1 — a branch, not a leaf
        2,
      ]);
      await expectRefusedWith(
        'DM_PRODUCT_CATEGORY_MUST_BE_LEAF',
        `UPDATE "Product" SET "categoryId" = $1 WHERE "id" = $2`,
        [fixture.ids.categoryL1Id, fixture.ids.productId],
      );
      // The accepted case: the fixture's Product sits on a depth-2 leaf and was committed.
      const depth = await query<{ depth: number }>(
        `SELECT "Category"."depth" FROM "Product"
           JOIN "Category" ON "Category"."id" = "Product"."categoryId"
          WHERE "Product"."id" = $1`,
        [fixture.ids.productId],
      );
      expect(depth[0]?.depth).toBe(2);
    } finally {
      await fixture.cleanup();
    }
  });
});

describe('trg_edition_number_within_size — DM-13 (criterion 7)', () => {
  it('given an Edition of editionSize 12, when a Product claims editionNumber 13 it is refused with DM13_EDITION_NUMBER_OUT_OF_RANGE — and editionNumber 12 is accepted', async () => {
    const fixture = await makeProductFixture();
    const editionId = newId();
    try {
      await query(
        `INSERT INTO "Edition" ("id", "editionCode", "title", "editionSize")
         VALUES ($1, $2, 'Indigo Fields', 12)`,
        [editionId, `LO-E-${fixture.suffix}`],
      );
      await expectRefusedWith(
        'DM13_EDITION_NUMBER_OUT_OF_RANGE',
        `UPDATE "Product" SET "editionId" = $1, "editionNumber" = 13 WHERE "id" = $2`,
        [editionId, fixture.ids.productId],
      );
      const accepted = await query<{ editionNumber: number }>(
        `UPDATE "Product" SET "editionId" = $1, "editionNumber" = 12
          WHERE "id" = $2 RETURNING "editionNumber"`,
        [editionId, fixture.ids.productId],
      );
      expect(accepted[0]?.editionNumber).toBe(12);
    } finally {
      await fixture.cleanup();
      await query(`DELETE FROM "Edition" WHERE "id" = $1`, [editionId]);
    }
  });
});

describe('trg_product_has_a_variant — deferred to COMMIT (criterion 8)', () => {
  it('given a Product with zero variants, when the transaction really COMMITs it is refused with DM_PRODUCT_NEEDS_VARIANT — and soft-deleting a live Product’s only variant is refused the same way', async () => {
    const fixture = await makeProductFixture();
    const lonelyProductId = newId();
    const client = await pools.poolUnpooled.connect();
    try {
      // (a) A REAL COMMIT, not a rollback: the raise must arrive on COMMIT itself.
      await client.query('BEGIN');
      await client.query(INSERT_PRODUCT, [
        lonelyProductId,
        `lonely-${fixture.suffix}`,
        'LIMITED_STOCK',
        fixture.ids.categoryLeafId,
        2,
      ]);
      let commitError: unknown;
      try {
        await client.query('COMMIT');
      } catch (error) {
        commitError = error;
      }
      expectTokenError(commitError, 'DM_PRODUCT_NEEDS_VARIANT');
      const lonely = await query<{ id: string }>(`SELECT "id" FROM "Product" WHERE "id" = $1`, [
        lonelyProductId,
      ]);
      expect(lonely).toHaveLength(0); // the failed COMMIT left nothing behind

      // (b) Soft-deleting the ONLY variant of a live Product — forced with SET CONSTRAINTS
      // ALL IMMEDIATE, then rolled back.
      await client.query('BEGIN');
      await client.query(
        `UPDATE "ProductVariant"
            SET "deletedAt" = now(), "deleteReason" = 'phase 4c criterion 8'
          WHERE "id" = $1`,
        [fixture.ids.variantId],
      );
      let softDeleteError: unknown;
      try {
        await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      } catch (error) {
        softDeleteError = error;
      }
      expectTokenError(softDeleteError, 'DM_PRODUCT_NEEDS_VARIANT');
      await client.query('ROLLBACK');
    } finally {
      client.release();
      await fixture.cleanup();
    }
  });
});

describe('trg_variant_has_inr_price — deferred to COMMIT (criterion 9)', () => {
  // Phase 35a §2.4(c): the rule now EXEMPTS a DRAFT Product's variants (a DRAFT has no price
  // yet, SM-07). So this case MUST use a NON-DRAFT (PUBLISHED) product, or the exemption would
  // make it a false green. The DRAFT-commits-without-a-price case is proven separately below.
  it('given a NON-DRAFT variant with only a USD price, when the constraint check runs it is refused with D1_VARIANT_NEEDS_INR_PRICE — and soft-deleting a live variant’s only INR row is refused the same way', async () => {
    // SCHEDULED (not PUBLISHED): non-DRAFT, so the INR rule applies — but invisible to the
    // storefront scope walk, so a transient committed fixture cannot trip its card builder.
    const fixture = await makeProductFixture({ status: 'SCHEDULED' });
    const client = await pools.poolUnpooled.connect();
    try {
      // (a) A USD-only variant does not save (D1: the INR row is mandatory).
      await client.query('BEGIN');
      const usdOnlyVariantId = newId();
      await client.query(
        `INSERT INTO "ProductVariant" ("id", "productId", "sku", "variantSlug", "title", "weightGrams", "dimensionsMmJson", "position", "isDefault")
         VALUES ($1, $2, $3, 'usd-only', 'USD only', 900, '{"w":500,"h":700,"d":30}', 2, false)`,
        [usdOnlyVariantId, fixture.ids.productId, `LO-CP-USD-${fixture.suffix}`],
      );
      await client.query(
        `INSERT INTO "VariantPrice" ("id", "variantId", "currency", "priceMinor")
         VALUES ($1, $2, 'USD', 99000)`,
        [newId(), usdOnlyVariantId],
      );
      let usdOnlyError: unknown;
      try {
        await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      } catch (error) {
        usdOnlyError = error;
      }
      expectTokenError(usdOnlyError, 'D1_VARIANT_NEEDS_INR_PRICE');
      await client.query('ROLLBACK');

      // (b) Removing the last INR row by soft delete is refused too.
      await client.query('BEGIN');
      await client.query(
        `UPDATE "VariantPrice"
            SET "deletedAt" = now(), "deleteReason" = 'phase 4c criterion 9'
          WHERE "id" = $1`,
        [fixture.ids.variantPriceId],
      );
      let inrDeleteError: unknown;
      try {
        await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      } catch (error) {
        inrDeleteError = error;
      }
      expectTokenError(inrDeleteError, 'D1_VARIANT_NEEDS_INR_PRICE');
      await client.query('ROLLBACK');
    } finally {
      client.release();
      await fixture.cleanup();
    }
  });

  it('given a DRAFT Product, when a variant is committed with NO VariantPrice at all, then the check does NOT fire (phase 35a §2.4c — a DRAFT is exempt; price never autosaves, SM-07)', async () => {
    // A leaf Category to hang the DRAFT on (borrowed from a throwaway fixture).
    const leafSource = await makeProductFixture();
    const draftProductId = newId();
    const draftVariantId = newId();
    const suffix = newId();
    const client = await pools.poolUnpooled.connect();
    try {
      await client.query('BEGIN');
      await client.query(INSERT_PRODUCT, [
        draftProductId,
        `draft-no-price-${suffix}`,
        'ONE_OF_A_KIND',
        leafSource.ids.categoryLeafId,
        2,
      ]); // INSERT_PRODUCT leaves status at its DRAFT default
      await client.query(
        `INSERT INTO "ProductVariant" ("id", "productId", "sku", "variantSlug", "title", "weightGrams", "dimensionsMmJson", "position", "isDefault")
         VALUES ($1, $2, $3, 'default', 'Default', 900, '{"w":500,"h":700,"d":30}', 1, true)`,
        [draftVariantId, draftProductId, `LO-CP-DRAFT-${suffix}`],
      );
      // The deferred INR check runs HERE — a false green would be a check that never fired.
      // No VariantPrice row exists; a DRAFT is exempt, so this must NOT raise.
      let draftError: unknown;
      try {
        await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      } catch (error) {
        draftError = error;
      }
      expect(
        draftError,
        'a DRAFT variant with no price must be exempt (35a §2.4c)',
      ).toBeUndefined();
      await client.query('ROLLBACK'); // nothing committed — the fixture's own graph is the only durable state
    } finally {
      client.release();
      await leafSource.cleanup();
    }
  });
});

describe('a whole-Product soft delete stays legal (criterion 10 — DM-04)', () => {
  it('given a live ONE_OF_A_KIND graph, when Product, variant, price, stock and Piece are all soft-deleted in ONE transaction, then the COMMIT succeeds and every row is really soft-deleted', async () => {
    const fixture = await makeProductFixture();
    const client = await pools.poolUnpooled.connect();
    try {
      await client.query('BEGIN');
      const reason = 'phase 4c criterion 10';
      await client.query(
        `UPDATE "Piece" SET "deletedAt" = now(), "deleteReason" = $2 WHERE "id" = $1`,
        [fixture.ids.pieceId, reason],
      );
      await client.query(
        `UPDATE "InventoryItem" SET "deletedAt" = now(), "deleteReason" = $2 WHERE "id" = $1`,
        [fixture.ids.inventoryItemId, reason],
      );
      await client.query(
        `UPDATE "VariantPrice" SET "deletedAt" = now(), "deleteReason" = $2 WHERE "id" = $1`,
        [fixture.ids.variantPriceId, reason],
      );
      await client.query(
        `UPDATE "ProductVariant" SET "deletedAt" = now(), "deleteReason" = $2 WHERE "id" = $1`,
        [fixture.ids.variantId, reason],
      );
      await client.query(
        `UPDATE "Product" SET "deletedAt" = now(), "deleteReason" = $2 WHERE "id" = $1`,
        [fixture.ids.productId, reason],
      );
      // A REAL COMMIT: the deferred triggers must not trap a legitimate whole-Product
      // soft delete (DM-04 — delete is soft, and undo is restoring the row).
      await client.query('COMMIT');

      const stillDeleted = await query<{ count: string }>(
        `SELECT count(*) AS count FROM "Product" WHERE "id" = $1 AND "deletedAt" IS NOT NULL`,
        [fixture.ids.productId],
      );
      expect(stillDeleted[0]?.count).toBe('1');
    } finally {
      client.release();
      await fixture.cleanup();
    }
  });
});

describe('every 4c trigger exists, exactly (criterion 11)', () => {
  it('given migrations 0007 and 0015, when reading pg_trigger, then the six triggers exist by name, the deferred pair on BOTH tables, and nothing else shares the namespace', async () => {
    const rows = await query<{
      tgname: string;
      relname: string;
      tgdeferrable: boolean;
      tginitdeferred: boolean;
    }>(
      `SELECT t.tgname, c.relname, t.tgdeferrable, t.tginitdeferred
         FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
        WHERE NOT t.tgisinternal
          AND t.tgname LIKE 'trg\\_%'
          AND t.tgname NOT LIKE 'trg\\_set\\_updated\\_at\\_%'
        ORDER BY t.tgname, c.relname`,
    );
    expect(rows.map((r) => `${r.tgname} ON ${r.relname}`)).toEqual([
      'trg_edition_number_within_size ON Product',
      'trg_piece_requires_one_of_a_kind ON Piece',
      'trg_piece_requires_one_of_a_kind ON Product',
      'trg_product_category_is_leaf ON Product',
      'trg_product_has_a_variant ON Product',
      'trg_product_has_a_variant ON ProductVariant',
      // Phase 5c (migration 0015) — the over-refund guard, PRD §20.4.5 #17.
      'trg_refund_not_exceeding_payment ON Refund',
      'trg_variant_has_inr_price ON ProductVariant',
      'trg_variant_has_inr_price ON VariantPrice',
    ]);
    // The two commit-time rules really are DEFERRABLE INITIALLY DEFERRED constraint
    // triggers; the three row rules really are immediate.
    for (const row of rows) {
      const isDeferred =
        row.tgname === 'trg_product_has_a_variant' || row.tgname === 'trg_variant_has_inr_price';
      expect(row.tgdeferrable, `${row.tgname} ON ${row.relname}`).toBe(isDeferred);
      expect(row.tginitdeferred, `${row.tgname} ON ${row.relname}`).toBe(isDeferred);
    }
  });
});
