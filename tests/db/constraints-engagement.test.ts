import { newId } from '@repo/core';
import { pools } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';

import { makeProductFixture } from './helpers/product-fixture';

/**
 * Phase 5d acceptance (§5 AC 3, 4, 5, 6, 9; §6) — every fulfilment/engagement constraint
 * of migrations 0016/0017, proven against the REAL database with the app not running. Each
 * refusal asserts the POSTGRES error (the constraint or index name the server reports),
 * never a JS throw; the waitlist partial unique is proven on the reject path AND the
 * must-succeed path after notifiedAt is set — the partial predicate is the point.
 *
 * Parallel-safe by construction: every test mints its own fixtures (uuid-suffixed order
 * numbers, emails, codes) and deletes its own rows. No TRUNCATE, ever. Nothing here burns
 * order_number_seq (fixture order numbers are literal `LO-${uuid}` strings) — the absolute
 * 1,000-code assertion in human-codes.test.ts stays undisturbed (the 5b trap).
 */

async function query<Row>(text: string, params: unknown[] = []): Promise<Row[]> {
  const result = await pools.poolUnpooled.query(text, params);
  return result.rows as Row[];
}

type PgError = { code?: string; constraint?: string; message?: string };

/** Runs a statement Postgres must refuse, and asserts WHICH constraint refused it. */
async function expectRefusedBy(constraintName: string, text: string, params: unknown[] = []) {
  let caught: PgError | undefined;
  try {
    await pools.poolUnpooled.query(text, params);
  } catch (error) {
    caught = error as PgError;
  }
  expect(caught, `expected Postgres to refuse via ${constraintName}`).toBeDefined();
  expect(caught?.constraint, caught?.message).toBe(constraintName);
}

async function makeCustomer() {
  const id = newId();
  const suffix = newId();
  await query(
    `INSERT INTO "Customer" ("id", "email", "locale", "isTrade", "lifetimeValueMinor")
     VALUES ($1, $2, 'en-IN', false, 0)`,
    [id, `sneha-${suffix}@example.test`],
  );
  return { id, suffix, cleanup: () => query(`DELETE FROM "Customer" WHERE "id" = $1`, [id]) };
}

async function makeOrder() {
  const id = newId();
  const suffix = newId();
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
    [id, `LO-${suffix}`, `meera-${suffix}@example.test`],
  );
  return { id, suffix, cleanup: () => query(`DELETE FROM "Order" WHERE "id" = $1`, [id]) };
}

/** A minimal legal OrderLine INSERT (copied from constraints-commerce.test.ts). */
const INSERT_ORDER_LINE = `
  INSERT INTO "OrderLine" (
    "id", "orderId", "variantId", "pieceId",
    "titleSnapshot", "skuSnapshot", "productSlugSnapshot", "mediaUrlSnapshot",
    "unitPriceMinor", "currency", "taxRatePct", "taxAmountMinor",
    "availabilityTypeSnapshot", "leadTimeDaysSnapshot", "hsCodeSnapshot",
    "countryOfOriginSnapshot", "quantity", "fulfillmentStatus", "isFinalSale"
  ) VALUES (
    $1, $2, $3, $4, 'Indigo Fields No. 7', 'LO-CP-X', 'indigo-fields-no-7',
    'https://res.cloudinary.com/demo/hero.jpg', $5, 'INR', '12.00', 90000,
    'ONE_OF_A_KIND', 2, '9701', 'IN', $6, 'UNFULFILLED', false
  )`;

async function makeShipment(orderId: string) {
  const id = newId();
  await query(
    `INSERT INTO "Shipment" (
       "id", "orderId", "carrier", "service", "insuredValueMinor", "parcelWeightGrams"
     ) VALUES ($1, $2, 'Shiprocket X', 'Surface', 840000, 1200)`,
    [id, orderId],
  );
  return { id, cleanup: () => query(`DELETE FROM "Shipment" WHERE "id" = $1`, [id]) };
}

const INSERT_WAITLIST_ENTRY = `
  INSERT INTO "WaitlistEntry" ("id", "email", "productId", "type", "consentSource")
  VALUES ($1, $2, $3, 'BACK_IN_STOCK', 'pdp-waitlist-form')`;

const INSERT_COA = `
  INSERT INTO "COA" ("id", "pieceId", "coaNumber") VALUES ($1, $2, $3)`;

const INSERT_REVIEW = `
  INSERT INTO "Review" ("id", "productId", "customerId", "orderId", "rating", "title", "body", "status")
  VALUES ($1, $2, $3, $4, $5, 'True to colour', 'The indigo reads exactly as photographed.', 'PENDING')`;

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('ShipmentLine — a join table that does not cascade (AC 3 — DM-04)', () => {
  it('given a ShipmentLine at quantity 0, when inserted, then chk_shipment_line_quantity_positive refuses it — and quantity 1 is accepted', async () => {
    const fixture = await makeProductFixture();
    const order = await makeOrder();
    const shipment = await makeShipment(order.id);
    const lineId = newId();
    try {
      await query(INSERT_ORDER_LINE, [lineId, order.id, fixture.ids.variantId, null, 840000, 1]);
      await expectRefusedBy(
        'chk_shipment_line_quantity_positive',
        `INSERT INTO "ShipmentLine" ("shipmentId", "orderLineId", "quantity") VALUES ($1, $2, 0)`,
        [shipment.id, lineId],
      );
      await query(
        `INSERT INTO "ShipmentLine" ("shipmentId", "orderLineId", "quantity") VALUES ($1, $2, 1)`,
        [shipment.id, lineId],
      );
    } finally {
      await query(`DELETE FROM "ShipmentLine" WHERE "shipmentId" = $1`, [shipment.id]);
      await query(`DELETE FROM "OrderLine" WHERE "id" = $1`, [lineId]);
      await shipment.cleanup();
      await order.cleanup();
      await fixture.cleanup();
    }
  });

  it('given a Shipment that still has a ShipmentLine, when the Shipment is hard-DELETEd (as owner — the app role has no DELETE at all), then Postgres refuses with 23503 naming fk_shipment_line_shipment_id — nothing cascades', async () => {
    const fixture = await makeProductFixture();
    const order = await makeOrder();
    const shipment = await makeShipment(order.id);
    const lineId = newId();
    try {
      await query(INSERT_ORDER_LINE, [lineId, order.id, fixture.ids.variantId, null, 840000, 1]);
      await query(
        `INSERT INTO "ShipmentLine" ("shipmentId", "orderLineId", "quantity") VALUES ($1, $2, 1)`,
        [shipment.id, lineId],
      );
      let caught: PgError | undefined;
      try {
        await pools.poolUnpooled.query(`DELETE FROM "Shipment" WHERE "id" = $1`, [shipment.id]);
      } catch (error) {
        caught = error as PgError;
      }
      expect(caught, 'the DELETE must be refused').toBeDefined();
      expect(caught?.code).toBe('23503');
      expect(caught?.constraint).toBe('fk_shipment_line_shipment_id');
    } finally {
      await query(`DELETE FROM "ShipmentLine" WHERE "shipmentId" = $1`, [shipment.id]);
      await query(`DELETE FROM "OrderLine" WHERE "id" = $1`, [lineId]);
      await shipment.cleanup();
      await order.cleanup();
      await fixture.cleanup();
    }
  });
});

describe('Review — 1..5, one per purchase (AC 4 — canon #28, PRD §20.4.8)', () => {
  it('given a Review at rating 0 and at rating 6, when inserted, then chk_review_rating_range refuses both — and a second Review for the same (orderId, productId) is refused with 23505 naming uq_review_order_id_product_id', async () => {
    const fixture = await makeProductFixture();
    const customer = await makeCustomer();
    const order = await makeOrder();
    const firstId = newId();
    try {
      await expectRefusedBy('chk_review_rating_range', INSERT_REVIEW, [
        newId(),
        fixture.ids.productId,
        customer.id,
        order.id,
        0,
      ]);
      await expectRefusedBy('chk_review_rating_range', INSERT_REVIEW, [
        newId(),
        fixture.ids.productId,
        customer.id,
        order.id,
        6,
      ]);
      // A low rating is a LEGAL rating — displayed, never suppressed (NN-10).
      await query(INSERT_REVIEW, [firstId, fixture.ids.productId, customer.id, order.id, 1]);
      let caught: PgError | undefined;
      try {
        await pools.poolUnpooled.query(INSERT_REVIEW, [
          newId(),
          fixture.ids.productId,
          customer.id,
          order.id,
          5,
        ]);
      } catch (error) {
        caught = error as PgError;
      }
      expect(caught, 'the second review from one purchase must be refused').toBeDefined();
      expect(caught?.code).toBe('23505');
      expect(caught?.constraint).toBe('uq_review_order_id_product_id');
    } finally {
      await query(`DELETE FROM "Review" WHERE "orderId" = $1`, [order.id]);
      await order.cleanup();
      await customer.cleanup();
      await fixture.cleanup();
    }
  });
});

describe('WaitlistEntry — unique while un-notified, rejoinable after (AC 5 — PRD §20.4.6 #27)', () => {
  it('given an un-notified WaitlistEntry, when the same (email, productId, type) joins again, then 23505 naming uq_waitlist_entry_email_product_id_type — and once notifiedAt is set, the same triple is ACCEPTED (the index is partial, and that is the point)', async () => {
    const fixture = await makeProductFixture();
    const suffix = newId();
    const email = `sneha-${suffix}@example.test`;
    const firstId = newId();
    const rejoinId = newId();
    try {
      await query(INSERT_WAITLIST_ENTRY, [firstId, email, fixture.ids.productId]);
      let caught: PgError | undefined;
      try {
        await pools.poolUnpooled.query(INSERT_WAITLIST_ENTRY, [
          newId(),
          email,
          fixture.ids.productId,
        ]);
      } catch (error) {
        caught = error as PgError;
      }
      expect(caught, 'the duplicate un-notified entry must be refused').toBeDefined();
      expect(caught?.code).toBe('23505');
      expect(caught?.constraint).toBe('uq_waitlist_entry_email_product_id_type');
      // She was notified, the piece sold again — she may join the list again.
      await query(`UPDATE "WaitlistEntry" SET "notifiedAt" = now() WHERE "id" = $1`, [firstId]);
      await query(INSERT_WAITLIST_ENTRY, [rejoinId, email, fixture.ids.productId]);
      const rows = await query<{ count: string }>(
        `SELECT count(*) AS count FROM "WaitlistEntry" WHERE "email" = $1`,
        [email],
      );
      expect(rows[0]!.count).toBe('2');
    } finally {
      await query(`DELETE FROM "WaitlistEntry" WHERE "email" = $1`, [email]);
      await fixture.cleanup();
    }
  });
});

describe('COA — one certificate per Piece, one number ever (AC 6 — canon #32, DM-03)', () => {
  it('given a COA for a Piece, when a second COA claims the same pieceId, then 23505 naming uq_coa_piece_id — and when a second COA reuses the coaNumber on another Piece, then 23505 naming uq_coa_coa_number', async () => {
    const fixtureA = await makeProductFixture();
    const fixtureB = await makeProductFixture();
    const suffix = newId();
    const firstId = newId();
    try {
      // Fixture value only — the minting sequence is nextHumanCode's (human-codes.test.ts).
      await query(INSERT_COA, [firstId, fixtureA.ids.pieceId, `LO-COA-${suffix}`]);
      let caughtPiece: PgError | undefined;
      try {
        await pools.poolUnpooled.query(INSERT_COA, [
          newId(),
          fixtureA.ids.pieceId,
          `LO-COA-b-${suffix}`,
        ]);
      } catch (error) {
        caughtPiece = error as PgError;
      }
      expect(caughtPiece, 'the second certificate for one Piece must be refused').toBeDefined();
      expect(caughtPiece?.code).toBe('23505');
      expect(caughtPiece?.constraint).toBe('uq_coa_piece_id');

      let caughtNumber: PgError | undefined;
      try {
        await pools.poolUnpooled.query(INSERT_COA, [
          newId(),
          fixtureB.ids.pieceId,
          `LO-COA-${suffix}`,
        ]);
      } catch (error) {
        caughtNumber = error as PgError;
      }
      expect(caughtNumber, 'the reused certificate number must be refused').toBeDefined();
      expect(caughtNumber?.code).toBe('23505');
      expect(caughtNumber?.constraint).toBe('uq_coa_coa_number');
    } finally {
      await query(`DELETE FROM "COA" WHERE "id" = $1`, [firstId]);
      await fixtureB.cleanup();
      await fixtureA.cleanup();
    }
  });

  it('given a Piece pointed at a COA that does not exist, when UPDATEd, then Postgres refuses with 23503 naming fk_piece_coaid — the §2.4 FK is real (AC 10)', async () => {
    const fixture = await makeProductFixture();
    try {
      let caught: PgError | undefined;
      try {
        await pools.poolUnpooled.query(`UPDATE "Piece" SET "coaId" = $1 WHERE "id" = $2`, [
          newId(),
          fixture.ids.pieceId,
        ]);
      } catch (error) {
        caught = error as PgError;
      }
      expect(caught, 'the dangling certificate reference must be refused').toBeDefined();
      expect(caught?.code).toBe('23503');
      expect(caught?.constraint).toBe('fk_piece_coaid');
    } finally {
      await fixture.cleanup();
    }
  });
});

describe('the Order ↔ CommissionRequest cycle is real (AC 9)', () => {
  it('given an Order pointed at a CommissionRequest that does not exist, when inserted, then Postgres refuses with 23503 naming fk_order_commissionrequestid', async () => {
    let caught: PgError | undefined;
    try {
      await pools.poolUnpooled.query(
        `INSERT INTO "Order" (
           "id", "orderNumber", "email", "status", "paymentStatus", "fulfillmentStatus",
           "currency", "subtotalMinor", "shippingMinor", "taxMinor", "discountMinor",
           "totalMinor", "taxBreakdownJson", "billingAddressSnapshotJson",
           "shippingAddressSnapshotJson", "isGift", "channel", "commissionRequestId"
         ) VALUES (
           $1, $2, 'julian@example.test', 'PLACED', 'PAID', 'UNFULFILLED', 'INR',
           840000, 0, 0, 0, 840000, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, false, 'WEB', $3
         )`,
        [newId(), `LO-${newId()}`, newId()],
      );
    } catch (error) {
      caught = error as PgError;
    }
    expect(caught, 'the dangling commission reference must be refused').toBeDefined();
    expect(caught?.code).toBe('23503');
    expect(caught?.constraint).toBe('fk_order_commissionrequestid');
  });

  it('given a real CommissionRequest, when an Order references it and the CommissionRequest points back at the Order as its depositOrderId, then both directions of the cycle are accepted', async () => {
    const commissionId = newId();
    const suffix = newId();
    const order = await makeOrder();
    try {
      await query(
        `INSERT INTO "CommissionRequest" (
           "id", "commissionRef", "email", "status", "revisionsIncluded",
           "revisionsRemaining", "isFinalSale"
         ) VALUES ($1, $2, $3, 'AWAITING_DEPOSIT', 2, 2, true)`,
        [commissionId, `LO-C-${suffix}`, `priya-${suffix}@example.test`],
      );
      await query(`UPDATE "Order" SET "commissionRequestId" = $1 WHERE "id" = $2`, [
        commissionId,
        order.id,
      ]);
      await query(`UPDATE "CommissionRequest" SET "depositOrderId" = $1 WHERE "id" = $2`, [
        order.id,
        commissionId,
      ]);
      const rows = await query<{ depositOrderId: string }>(
        `SELECT "depositOrderId" FROM "CommissionRequest" WHERE "id" = $1`,
        [commissionId],
      );
      expect(rows[0]!.depositOrderId).toBe(order.id);
    } finally {
      await query(`UPDATE "Order" SET "commissionRequestId" = NULL WHERE "id" = $1`, [order.id]);
      await query(`DELETE FROM "CommissionRequest" WHERE "id" = $1`, [commissionId]);
      await order.cleanup();
    }
  });
});
