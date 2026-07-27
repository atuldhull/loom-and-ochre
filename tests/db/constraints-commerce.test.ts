import { newId } from '@repo/core';
import { pools } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';

import { makeProductFixture } from './helpers/product-fixture';

/**
 * Phase 5c acceptance (§5 AC 8, 9, 10, 12, 13; §6) — every order/payment constraint of
 * migrations 0014/0015, proven against the REAL database with the app not running. Each
 * refusal asserts the POSTGRES error (the constraint, index or trigger token the server
 * reports), never a JS throw; the over-refund trigger is proven on the INSERT path, the
 * UPDATE path (the double-count trap), AND its must-succeed counterparts (FAILED, EXPIRED
 * and soft-deleted refunds do not count).
 *
 * Parallel-safe by construction: every test mints its own fixtures (uuid-suffixed order
 * numbers, intents, keys) and deletes its own rows. No TRUNCATE, ever.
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

/** Runs a statement a trigger must refuse, and asserts the message begins with the token. */
async function expectRefusedByToken(token: string, text: string, params: unknown[] = []) {
  let caught: PgError | undefined;
  try {
    await pools.poolUnpooled.query(text, params);
  } catch (error) {
    caught = error as PgError;
  }
  expect(caught, `expected Postgres to refuse via ${token}`).toBeDefined();
  expect(caught?.message, caught?.message).toMatch(new RegExp(`^${token}`));
}

async function makeAdmin() {
  const id = newId();
  const suffix = newId();
  await query(
    `INSERT INTO "AdminUser" ("id", "googleSubject", "email", "displayName", "isActive")
     VALUES ($1, $2, $3, 'Fixture Admin', true)`,
    [id, `sub-${suffix}`, `aarti-${suffix}@example.test`],
  );
  return { id, cleanup: () => query(`DELETE FROM "AdminUser" WHERE "id" = $1`, [id]) };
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

async function makePayment(orderId: string, amountMinor: number) {
  const id = newId();
  const suffix = newId();
  await query(
    `INSERT INTO "Payment" (
       "id", "orderId", "gateway", "gatewayIntentId", "kind", "method", "amountMinor",
       "currency", "status", "settlementCurrency", "idempotencyKey"
     ) VALUES ($1, $2, 'RAZORPAY', $3, 'FULL', 'UPI', $4, 'INR', 'PAID', 'INR', $5)`,
    [id, orderId, `pay_intent_${suffix}`, amountMinor, `pay-key-${suffix}`],
  );
  return { id, cleanup: () => query(`DELETE FROM "Payment" WHERE "id" = $1`, [id]) };
}

const INSERT_REFUND = `
  INSERT INTO "Refund" (
    "id", "orderId", "paymentId", "amountMinor", "currency", "reason", "status",
    "initiatedBy", "idempotencyKey", "deletedAt", "deleteReason"
  ) VALUES ($1, $2, $3, $4, 'INR', 'phase 5c fixture', $5, $6, $7, $8, $9)`;

/** A minimal legal OrderLine INSERT where the violation under test is the only illegal thing. */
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

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('the DM-11 idempotency uniques (AC 8)', () => {
  it('given a Payment, when a second Payment reuses its (orderId, idempotencyKey), then Postgres refuses with 23505 naming uq_payment_orderid_idempotencykey', async () => {
    const order = await makeOrder();
    const firstId = newId();
    try {
      await query(
        `INSERT INTO "Payment" (
           "id", "orderId", "gateway", "gatewayIntentId", "kind", "method", "amountMinor",
           "currency", "status", "settlementCurrency", "idempotencyKey"
         ) VALUES ($1, $2, 'RAZORPAY', $3, 'FULL', 'UPI', 840000, 'INR', 'PAID', 'INR', $4)`,
        [firstId, order.id, `pay_intent_a_${order.suffix}`, `key-${order.suffix}`],
      );
      let caught: PgError | undefined;
      try {
        // A different gateway intent — the KEY is what collides (DM-11: the retry reuses it).
        await pools.poolUnpooled.query(
          `INSERT INTO "Payment" (
             "id", "orderId", "gateway", "gatewayIntentId", "kind", "method", "amountMinor",
             "currency", "status", "settlementCurrency", "idempotencyKey"
           ) VALUES ($1, $2, 'RAZORPAY', $3, 'FULL', 'UPI', 840000, 'INR', 'PAID', 'INR', $4)`,
          [newId(), order.id, `pay_intent_b_${order.suffix}`, `key-${order.suffix}`],
        );
      } catch (error) {
        caught = error as PgError;
      }
      expect(caught, 'the duplicate idempotency key must be refused').toBeDefined();
      expect(caught?.code).toBe('23505');
      expect(caught?.constraint).toBe('uq_payment_orderid_idempotencykey');
    } finally {
      await query(`DELETE FROM "Payment" WHERE "orderId" = $1`, [order.id]);
      await order.cleanup();
    }
  });

  it('given a Refund, when a second Refund reuses its (orderId, paymentId, idempotencyKey), then Postgres refuses with 23505 naming uq_refund_orderid_paymentid_idempotencykey', async () => {
    const admin = await makeAdmin();
    const order = await makeOrder();
    const payment = await makePayment(order.id, 15000);
    const firstId = newId();
    try {
      // Both refunds are small enough that the over-refund trigger stays quiet — the
      // UNIQUE is the guard under test here.
      await query(INSERT_REFUND, [
        firstId,
        order.id,
        payment.id,
        5000,
        'PAID',
        admin.id,
        `refund-key-${order.suffix}`,
        null,
        null,
      ]);
      let caught: PgError | undefined;
      try {
        await pools.poolUnpooled.query(INSERT_REFUND, [
          newId(),
          order.id,
          payment.id,
          5000,
          'PAID',
          admin.id,
          `refund-key-${order.suffix}`,
          null,
          null,
        ]);
      } catch (error) {
        caught = error as PgError;
      }
      expect(caught, 'the duplicate refund key must be refused').toBeDefined();
      expect(caught?.code).toBe('23505');
      expect(caught?.constraint).toBe('uq_refund_orderid_paymentid_idempotencykey');
    } finally {
      await query(`DELETE FROM "Refund" WHERE "paymentId" = $1`, [payment.id]);
      await payment.cleanup();
      await order.cleanup();
      await admin.cleanup();
    }
  });
});

describe('the over-refund trigger (AC 9 — trg_refund_not_exceeding_payment, PRD §20.4.5 #17)', () => {
  it('given a ₹150 Payment with ₹100 already refunded, when a second ₹100 Refund is INSERTed, then REFUND_EXCEEDS_PAYMENT refuses it', async () => {
    const admin = await makeAdmin();
    const order = await makeOrder();
    const payment = await makePayment(order.id, 15000);
    const firstId = newId();
    try {
      await query(INSERT_REFUND, [
        firstId,
        order.id,
        payment.id,
        10000,
        'PAID',
        admin.id,
        `rk-a-${order.suffix}`,
        null,
        null,
      ]);
      await expectRefusedByToken('REFUND_EXCEEDS_PAYMENT', INSERT_REFUND, [
        newId(),
        order.id,
        payment.id,
        10000,
        'PAID',
        admin.id,
        `rk-b-${order.suffix}`,
        null,
        null,
      ]);
    } finally {
      await query(`DELETE FROM "Refund" WHERE "paymentId" = $1`, [payment.id]);
      await payment.cleanup();
      await order.cleanup();
      await admin.cleanup();
    }
  });

  it('given a legal ₹50 Refund against a ₹150 Payment, when UPDATEd to ₹200, then REFUND_EXCEEDS_PAYMENT refuses it — and when UPDATEd to exactly ₹150, then it is accepted (the row is not double-counted)', async () => {
    const admin = await makeAdmin();
    const order = await makeOrder();
    const payment = await makePayment(order.id, 15000);
    const refundId = newId();
    try {
      await query(INSERT_REFUND, [
        refundId,
        order.id,
        payment.id,
        5000,
        'PAID',
        admin.id,
        `rk-${order.suffix}`,
        null,
        null,
      ]);
      await expectRefusedByToken(
        'REFUND_EXCEEDS_PAYMENT',
        `UPDATE "Refund" SET "amountMinor" = 20000 WHERE "id" = $1`,
        [refundId],
      );
      // The double-count trap: a naive sum would see 5000 (the old row) + 15000 (the new
      // value) = 20000 and wrongly refuse this legal full-amount edit.
      const rows = await query<{ amountMinor: string }>(
        `UPDATE "Refund" SET "amountMinor" = 15000 WHERE "id" = $1 RETURNING "amountMinor"`,
        [refundId],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]!.amountMinor).toBe('15000');
    } finally {
      await query(`DELETE FROM "Refund" WHERE "paymentId" = $1`, [payment.id]);
      await payment.cleanup();
      await order.cleanup();
      await admin.cleanup();
    }
  });

  it('given a ₹150 Payment with a FAILED ₹150, an EXPIRED ₹150 and a soft-deleted ₹150 Refund, when a live ₹150 Refund is INSERTed, then it is accepted — none of the three counts towards the sum', async () => {
    const admin = await makeAdmin();
    const order = await makeOrder();
    const payment = await makePayment(order.id, 15000);
    const failedId = newId();
    const expiredId = newId();
    const softDeletedId = newId();
    const liveId = newId();
    try {
      await query(INSERT_REFUND, [
        failedId,
        order.id,
        payment.id,
        15000,
        'FAILED',
        admin.id,
        `rk-failed-${order.suffix}`,
        null,
        null,
      ]);
      await query(INSERT_REFUND, [
        expiredId,
        order.id,
        payment.id,
        15000,
        'EXPIRED',
        admin.id,
        `rk-expired-${order.suffix}`,
        null,
        null,
      ]);
      // DM-04: a soft-deleted Refund does not exist to the sum.
      await query(INSERT_REFUND, [
        softDeletedId,
        order.id,
        payment.id,
        15000,
        'PAID',
        admin.id,
        `rk-deleted-${order.suffix}`,
        new Date(),
        'phase 5c AC 9 fixture',
      ]);
      await query(INSERT_REFUND, [
        liveId,
        order.id,
        payment.id,
        15000,
        'PAID',
        admin.id,
        `rk-live-${order.suffix}`,
        null,
        null,
      ]);
      const rows = await query<{ count: string }>(
        `SELECT count(*) AS count FROM "Refund" WHERE "paymentId" = $1`,
        [payment.id],
      );
      expect(rows[0]!.count).toBe('4');
    } finally {
      await query(`DELETE FROM "Refund" WHERE "paymentId" = $1`, [payment.id]);
      await payment.cleanup();
      await order.cleanup();
      await admin.cleanup();
    }
  });
});

describe('the commerce CHECKs, each by name (AC 10)', () => {
  it('given an OrderLine at unitPriceMinor 0, when inserted, then chk_order_line_unit_price_minor_positive refuses it (§14.6 step 10)', async () => {
    const fixture = await makeProductFixture();
    const order = await makeOrder();
    try {
      await expectRefusedBy('chk_order_line_unit_price_minor_positive', INSERT_ORDER_LINE, [
        newId(),
        order.id,
        fixture.ids.variantId,
        null,
        0,
        1,
      ]);
      await expectRefusedBy('chk_order_line_unit_price_minor_positive', INSERT_ORDER_LINE, [
        newId(),
        order.id,
        fixture.ids.variantId,
        null,
        -1,
        1,
      ]);
    } finally {
      await order.cleanup();
      await fixture.cleanup();
    }
  });

  it('given an OrderLine at quantity 0, when inserted, then chk_order_line_quantity_positive refuses it', async () => {
    const fixture = await makeProductFixture();
    const order = await makeOrder();
    try {
      await expectRefusedBy('chk_order_line_quantity_positive', INSERT_ORDER_LINE, [
        newId(),
        order.id,
        fixture.ids.variantId,
        null,
        840000,
        0,
      ]);
    } finally {
      await order.cleanup();
      await fixture.cleanup();
    }
  });

  it('given an Order moved to ON_HOLD with a NULL holdReason, when UPDATEd, then chk_order_on_hold_has_reason refuses it — and with a reason it is accepted', async () => {
    const order = await makeOrder();
    try {
      await expectRefusedBy(
        'chk_order_on_hold_has_reason',
        `UPDATE "Order" SET "status" = 'ON_HOLD' WHERE "id" = $1`,
        [order.id],
      );
      const rows = await query<{ status: string }>(
        `UPDATE "Order" SET "status" = 'ON_HOLD', "holdReason" = 'CUSTOMS_QUERY'
         WHERE "id" = $1 RETURNING "status"`,
        [order.id],
      );
      expect(rows[0]!.status).toBe('ON_HOLD');
    } finally {
      await order.cleanup();
    }
  });

  it('given an Order moved to CANCELLED with a NULL cancellationReason, when UPDATEd, then chk_order_cancelled_has_reason refuses it', async () => {
    const order = await makeOrder();
    try {
      await expectRefusedBy(
        'chk_order_cancelled_has_reason',
        `UPDATE "Order" SET "status" = 'CANCELLED' WHERE "id" = $1`,
        [order.id],
      );
    } finally {
      await order.cleanup();
    }
  });

  it('given an Order at totalMinor -1, when inserted, then chk_order_total_minor_non_negative refuses it', async () => {
    await expectRefusedBy(
      'chk_order_total_minor_non_negative',
      `INSERT INTO "Order" (
         "id", "orderNumber", "email", "status", "paymentStatus", "fulfillmentStatus",
         "currency", "subtotalMinor", "shippingMinor", "taxMinor", "discountMinor",
         "totalMinor", "taxBreakdownJson", "billingAddressSnapshotJson",
         "shippingAddressSnapshotJson", "isGift", "channel"
       ) VALUES (
         $1, $2, 'meera@example.test', 'PLACED', 'PAID', 'UNFULFILLED', 'INR',
         0, 0, 0, 0, -1, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, false, 'WEB'
       )`,
      [newId(), `LO-${newId()}`],
    );
  });

  it('given a Coupon at percent 0 and percent 101, when inserted, then chk_coupon_percent_range refuses both — and NULL percent (a FIXED coupon) is accepted', async () => {
    const insertCoupon = `
      INSERT INTO "Coupon" ("id", "code", "type", "percent", "valueMinor", "appliesTo", "purpose")
      VALUES ($1, $2, $3, $4, $5, 'ORDER', 'WELCOME')`;
    const fixedId = newId();
    try {
      await expectRefusedBy('chk_coupon_percent_range', insertCoupon, [
        newId(),
        `WELCOME0-${newId()}`,
        'PERCENT',
        0,
        null,
      ]);
      await expectRefusedBy('chk_coupon_percent_range', insertCoupon, [
        newId(),
        `WELCOME101-${newId()}`,
        'PERCENT',
        101,
        null,
      ]);
      await query(insertCoupon, [fixedId, `FIXED500-${newId()}`, 'FIXED', null, 50000]);
    } finally {
      await query(`DELETE FROM "Coupon" WHERE "id" = $1`, [fixedId]);
    }
  });

  it('given a GiftNote message of 301 characters, when inserted, then chk_gift_note_message_length refuses it — and 300 characters are accepted', async () => {
    const insertGiftNote = `
      INSERT INTO "GiftNote" ("id", "message", "isHandwritten", "hidePricesOnPackingSlip")
      VALUES ($1, $2, true, true)`;
    const okId = newId();
    try {
      await expectRefusedBy('chk_gift_note_message_length', insertGiftNote, [
        newId(),
        'x'.repeat(301),
      ]);
      await query(insertGiftNote, [okId, 'x'.repeat(300)]);
    } finally {
      await query(`DELETE FROM "GiftNote" WHERE "id" = $1`, [okId]);
    }
  });
});

describe('NN-04 Guard 2 survives the FK (AC 12 — DM-07b)', () => {
  it('given phase 4’s partial unique on Piece(soldOrderLineId), when read from pg_indexes after fk_piece_soldorderlineid landed, then it still exists with its predicate', async () => {
    const rows = await query<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes
       WHERE schemaname = 'public' AND indexname = 'uq_piece_sold_order_line_id'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.indexdef).toMatch(/UNIQUE/);
    expect(rows[0]!.indexdef).toMatch(/WHERE.*soldOrderLineId.*IS NOT NULL/);
  });

  it('given a Piece claimed by an OrderLine, when a second Piece claims the same soldOrderLineId, then Postgres refuses with 23505 naming uq_piece_sold_order_line_id', async () => {
    const fixtureA = await makeProductFixture();
    const fixtureB = await makeProductFixture();
    const order = await makeOrder();
    const lineId = newId();
    try {
      await query(INSERT_ORDER_LINE, [
        lineId,
        order.id,
        fixtureA.ids.variantId,
        fixtureA.ids.pieceId,
        840000,
        1,
      ]);
      await query(`UPDATE "Piece" SET "soldOrderLineId" = $1 WHERE "id" = $2`, [
        lineId,
        fixtureA.ids.pieceId,
      ]);
      let caught: PgError | undefined;
      try {
        await pools.poolUnpooled.query(
          `UPDATE "Piece" SET "soldOrderLineId" = $1 WHERE "id" = $2`,
          [lineId, fixtureB.ids.pieceId],
        );
      } catch (error) {
        caught = error as PgError;
      }
      expect(caught, 'the second claim on the OrderLine must be refused').toBeDefined();
      expect(caught?.code).toBe('23505');
      expect(caught?.constraint).toBe('uq_piece_sold_order_line_id');
    } finally {
      await query(`UPDATE "Piece" SET "soldOrderLineId" = NULL WHERE "id" = $1`, [
        fixtureA.ids.pieceId,
      ]);
      await query(`DELETE FROM "OrderLine" WHERE "id" = $1`, [lineId]);
      await order.cleanup();
      await fixtureB.cleanup();
      await fixtureA.cleanup();
    }
  });

  it('given a dangling soldOrderLineId, when a Piece is UPDATEd to it, then Postgres refuses with 23503 naming fk_piece_soldorderlineid — the §2.4 FK is real', async () => {
    const fixture = await makeProductFixture();
    try {
      let caught: PgError | undefined;
      try {
        await pools.poolUnpooled.query(
          `UPDATE "Piece" SET "soldOrderLineId" = $1 WHERE "id" = $2`,
          [newId(), fixture.ids.pieceId],
        );
      } catch (error) {
        caught = error as PgError;
      }
      expect(caught, 'the dangling reference must be refused').toBeDefined();
      expect(caught?.code).toBe('23503');
      expect(caught?.constraint).toBe('fk_piece_soldorderlineid');
    } finally {
      await fixture.cleanup();
    }
  });

  it('given OrderLine(pieceId), when reading pg_indexes, then NO unique index exists on it — the NN-04 Guard 1 partial unique is phase 25’s, deliberately absent here', async () => {
    const rows = await query<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = 'OrderLine'
         AND indexdef LIKE '%UNIQUE%' AND indexdef LIKE '%pieceId%'`,
    );
    expect(rows).toEqual([]);
  });
});

describe('Cart.giftNoteId’s FK is real (AC 13)', () => {
  it('given a Cart pointed at a GiftNote that does not exist, when inserted, then Postgres refuses with 23503 naming fk_cart_giftnoteid', async () => {
    let caught: PgError | undefined;
    try {
      await pools.poolUnpooled.query(
        `INSERT INTO "Cart" ("id", "token", "currency", "isGift", "giftNoteId", "expiresAt")
         VALUES ($1, $2, 'INR', true, $3, now() + interval '30 days')`,
        [newId(), newId(), newId()],
      );
    } catch (error) {
      caught = error as PgError;
    }
    expect(caught, 'the dangling gift note must be refused').toBeDefined();
    expect(caught?.code).toBe('23503');
    expect(caught?.constraint).toBe('fk_cart_giftnoteid');
  });

  it('given a Cart pointed at a real GiftNote, when inserted, then it is accepted', async () => {
    const giftNoteId = newId();
    const cartId = newId();
    try {
      await query(
        `INSERT INTO "GiftNote" ("id", "message", "isHandwritten", "hidePricesOnPackingSlip")
         VALUES ($1, 'Happy birthday, from all of us.', true, true)`,
        [giftNoteId],
      );
      await query(
        `INSERT INTO "Cart" ("id", "token", "currency", "isGift", "giftNoteId", "expiresAt")
         VALUES ($1, $2, 'INR', true, $3, now() + interval '30 days')`,
        [cartId, newId(), giftNoteId],
      );
    } finally {
      await query(`DELETE FROM "Cart" WHERE "id" = $1`, [cartId]);
      await query(`DELETE FROM "GiftNote" WHERE "id" = $1`, [giftNoteId]);
    }
  });
});

describe('nothing cascades (DM-04)', () => {
  it('given an Order that still has an OrderLine, when the Order is hard-DELETEd (as owner — the app role has no DELETE at all), then Postgres refuses with 23503 naming fk_order_line_order_id', async () => {
    const fixture = await makeProductFixture();
    const order = await makeOrder();
    const lineId = newId();
    try {
      await query(INSERT_ORDER_LINE, [lineId, order.id, fixture.ids.variantId, null, 840000, 1]);
      let caught: PgError | undefined;
      try {
        await pools.poolUnpooled.query(`DELETE FROM "Order" WHERE "id" = $1`, [order.id]);
      } catch (error) {
        caught = error as PgError;
      }
      expect(caught, 'the DELETE must be refused').toBeDefined();
      expect(caught?.code).toBe('23503');
      expect(caught?.constraint).toBe('fk_order_line_order_id');
    } finally {
      await query(`DELETE FROM "OrderLine" WHERE "id" = $1`, [lineId]);
      await order.cleanup();
      await fixture.cleanup();
    }
  });
});
