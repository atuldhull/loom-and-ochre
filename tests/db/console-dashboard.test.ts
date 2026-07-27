import { newId } from '@repo/core';
import {
  adminUser,
  commissionRequest,
  enquiryMessage,
  inventoryItem,
  order,
  orderLine,
  payment,
  productVariant,
  product,
  refund,
  returnTable,
  review,
} from '@repo/db/schema';
import * as dash from '@repo/db/repositories/console-dashboard';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { pools } from '@repo/db';

import type { Tx } from '@repo/db/human-codes';
import { inRollbackTx } from './helpers/listing-world';

/**
 * The dashboard repository against a REAL Postgres (phase 34b §6). Everything is built INSIDE a
 * rolled-back transaction (`inRollbackTx`) and the repository runs on the SAME `tx`, so the tests
 * are parallel-safe and never commit. Counts are asserted as the DELTA a fixture introduces
 * (baseline + fixture − baseline), which is robust to whatever the shared, seeded DB already
 * holds — the exact same technique the phase file's "one predicate ⇒ count === list.length"
 * property relies on.
 */

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

// A fixed instant whose IST day is 2026-07-25 (IST day 25 spans UTC [24 18:30, 25 18:30)).
const NOW = new Date('2026-07-25T10:00:00.000Z');
const IST_DAY_END = new Date('2026-07-25T18:30:00.000Z');

const ADDRESS = { name: 'A Guest', line1: '1 Studio Lane', city: 'Bengaluru', stateOrProvince: 'KA', postalCode: '560003', countryCode: 'IN' };

let orderSeq = 0;
async function insertOrder(
  tx: Tx,
  fields: {
    status: string;
    fulfillmentStatus?: string;
    paymentStatus?: string;
    promisedShipDate?: string | null;
    queuePosition?: number | null;
    placedAt?: Date | null;
    orderNumber?: string;
    cancellationReason?: string | null;
    holdReason?: string | null;
  },
): Promise<string> {
  const id = newId();
  orderSeq += 1;
  await tx.insert(order).values({
    id,
    orderNumber: fields.orderNumber ?? `TEST-${id.slice(0, 8)}-${orderSeq}`,
    email: 'guest@example.test',
    status: fields.status as never,
    paymentStatus: (fields.paymentStatus ?? 'PAID') as never,
    fulfillmentStatus: (fields.fulfillmentStatus ?? 'UNFULFILLED') as never,
    currency: 'INR',
    subtotalMinor: 100000n,
    shippingMinor: 0n,
    taxMinor: 0n,
    discountMinor: 0n,
    totalMinor: 100000n,
    taxBreakdownJson: {},
    billingAddressSnapshotJson: ADDRESS,
    shippingAddressSnapshotJson: ADDRESS,
    isGift: false,
    channel: 'WEB',
    promisedShipDate: fields.promisedShipDate ?? null,
    queuePosition: fields.queuePosition ?? null,
    placedAt: fields.placedAt ?? null,
    cancellationReason: fields.cancellationReason ?? null,
    holdReason: (fields.holdReason ?? null) as never,
  });
  return id;
}

async function insertOrderLine(tx: Tx, orderId: string, variantId: string, availabilitySnapshot: string): Promise<void> {
  await tx.insert(orderLine).values({
    id: newId(),
    orderId,
    variantId,
    titleSnapshot: 'Fixture',
    skuSnapshot: `SKU-${newId().slice(0, 8)}`,
    productSlugSnapshot: 'fixture',
    mediaUrlSnapshot: 'x',
    unitPriceMinor: 100000n,
    currency: 'INR',
    taxRatePct: '0',
    taxAmountMinor: 0n,
    availabilityTypeSnapshot: availabilitySnapshot as never,
    leadTimeDaysSnapshot: 14,
    hsCodeSnapshot: '97011090',
    countryOfOriginSnapshot: 'IN',
    quantity: 1,
    fulfillmentStatus: 'IN_PRODUCTION',
    isFinalSale: false,
  });
}

/** A LIMITED_STOCK (or any) product + one variant + its inventory, minimal. Returns the variant id. */
async function insertProductGraph(
  tx: Tx,
  availabilityType: string,
  quantity: number,
  reserved: number,
): Promise<string> {
  // canon §4.1: a Product must sit on a LEAF (depth-2) Category — the `product_category_is_leaf`
  // trigger fires per-statement (not deferred), so pick a depth-2 row.
  const categoryRows = await tx.execute(sql`SELECT "id" FROM "Category" WHERE "depth" = 2 LIMIT 1`);
  const categoryId = (categoryRows.rows as unknown as ReadonlyArray<{ id: string }>)[0]?.id;
  if (categoryId === undefined) throw new Error('no seeded leaf Category to attach a fixture Product to');
  const productId = newId();
  const suffix = productId; // the full uuid — uuidv7 shares a time prefix, so 8 chars can collide
  // canon §5.1 lead-time bands: 1–3 for stocked types, 7–45 for MADE_TO_ORDER.
  const leadTimeDays = availabilityType === 'MADE_TO_ORDER' ? 14 : 2;
  await tx.insert(product).values({
    id: productId,
    slug: `fixture-${suffix}`,
    title: 'Fixture',
    availabilityType: availabilityType as never,
    categoryId,
    leadTimeDays,
    capacitySlotsPerMonth: availabilityType === 'MADE_TO_ORDER' ? 10 : null,
    hsCode: '9701',
    countryOfOrigin: 'IN',
    materialsDeclaration: 'wool',
    isHandmadeDeclaration: true,
    netWeightGrams: 100,
    customsValueUsdMinor: 100n,
  });
  const variantId = newId();
  await tx.insert(productVariant).values({
    id: variantId,
    productId,
    sku: `sku-${suffix}`,
    variantSlug: `default-${suffix}`,
    title: 'Default',
    weightGrams: 100,
    dimensionsMmJson: { w: 10, h: 10, d: 1 },
    position: 0,
    isDefault: true,
  });
  await tx.insert(inventoryItem).values({ id: newId(), variantId, quantity, reservedQuantity: reserved });
  return variantId;
}

async function insertPayment(
  tx: Tx,
  orderId: string,
  fields: { status: string; currency: string; amountMinor: bigint; fxRate: string | null; capturedAt: Date | null },
): Promise<string> {
  const id = newId();
  await tx.insert(payment).values({
    id,
    orderId,
    gateway: fields.currency === 'INR' ? 'RAZORPAY' : 'STRIPE',
    gatewayIntentId: `intent-${id}`,
    kind: 'FULL',
    method: fields.currency === 'INR' ? 'UPI' : 'CARD',
    amountMinor: fields.amountMinor,
    currency: fields.currency,
    status: fields.status as never,
    fxRate: fields.fxRate,
    settlementCurrency: fields.currency,
    idempotencyKey: `key-${id}`,
    capturedAt: fields.capturedAt,
  });
  return id;
}

async function insertAdminUser(tx: Tx): Promise<string> {
  const id = newId();
  await tx.insert(adminUser).values({
    id,
    googleSubject: `sub-${id.slice(0, 12)}`,
    email: `admin-${id.slice(0, 8)}@example.test`,
    displayName: 'Test Admin',
    isActive: true,
  });
  return id;
}

describe('DASH-05 to pack — READY_TO_SHIP only; a CONFIRMED order is never counted (AC-3)', () => {
  it('four CONFIRMED + one READY_TO_SHIP ⇒ delta of 1 (not 5); four + two ⇒ delta of 2', async () => {
    await inRollbackTx(async (tx) => {
      const before = (await dash.loadToPack(tx)).count;

      const variant = await insertProductGraph(tx, 'LIMITED_STOCK', 3, 0);
      for (let i = 0; i < 4; i += 1) {
        const id = await insertOrder(tx, { status: 'CONFIRMED' });
        await insertOrderLine(tx, id, variant, 'LIMITED_STOCK');
      }
      const ready1 = await insertOrder(tx, { status: 'READY_TO_SHIP' });
      await insertOrderLine(tx, ready1, variant, 'LIMITED_STOCK');

      const singular = await dash.loadToPack(tx);
      expect(singular.count - before).toBe(1); // four CONFIRMED ignored, exactly one to pack
      expect(dash.toPackWhere).toBeTypeOf('function'); // the predicate is exported for phase 37

      const ready2 = await insertOrder(tx, { status: 'READY_TO_SHIP' });
      await insertOrderLine(tx, ready2, variant, 'LIMITED_STOCK');
      const plural = await dash.loadToPack(tx);
      expect(plural.count - before).toBe(2);
    });
  });
});

describe('count === list.length for every "Needs you now" row, from the one predicate (AC-2, ADM-022)', () => {
  it('holds for all eight rows against a mixed fixture set', async () => {
    await inRollbackTx(async (tx) => {
      const admin = await insertAdminUser(tx);
      const variant = await insertProductGraph(tx, 'LIMITED_STOCK', 2, 0);

      const toPack = await insertOrder(tx, { status: 'READY_TO_SHIP' });
      await insertOrderLine(tx, toPack, variant, 'LIMITED_STOCK');
      const late = await insertOrder(tx, { status: 'CONFIRMED', promisedShipDate: '2026-07-20' });
      await insertOrderLine(tx, late, variant, 'LIMITED_STOCK');
      await insertOrder(tx, { status: 'ON_HOLD', holdReason: 'AWAITING_CUSTOMER_ANSWER' });
      const failedOrder = await insertOrder(tx, { status: 'AWAITING_PAYMENT', paymentStatus: 'FAILED' });
      await insertPayment(tx, failedOrder, { status: 'FAILED', currency: 'INR', amountMinor: 100000n, fxRate: null, capturedAt: null });
      const cbOrder = await insertOrder(tx, { status: 'CONFIRMED' });
      await insertPayment(tx, cbOrder, { status: 'CHARGEBACK', currency: 'INR', amountMinor: 100000n, fxRate: null, capturedAt: NOW });

      const commissionId = newId();
      await tx.insert(commissionRequest).values({ id: commissionId, commissionRef: `TC-${commissionId.slice(0, 8)}`, email: 'g@example.test', status: 'SUBMITTED', revisionsIncluded: 2, revisionsRemaining: 2, isFinalSale: true });

      const paidOrder = await insertOrder(tx, { status: 'DELIVERED' });
      const pay = await insertPayment(tx, paidOrder, { status: 'PAID', currency: 'INR', amountMinor: 100000n, fxRate: null, capturedAt: NOW });
      await tx.insert(refund).values({ id: newId(), orderId: paidOrder, paymentId: pay, amountMinor: 50000n, currency: 'INR', reason: 'x', status: 'REFUNDED', initiatedBy: admin, idempotencyKey: `rk-${newId().slice(0, 8)}` });
      await tx.insert(returnTable).values({ id: newId(), orderId: paidOrder, orderLineIds: [newId()], reason: 'DAMAGED_IN_TRANSIT', status: 'REQUESTED', returnShippingPaidBy: 'STUDIO', openedAt: NOW });

      const productForReview = await insertProductGraph(tx, 'ONE_OF_A_KIND', 1, 0);
      void productForReview;
      const productRows = await tx.execute(sql`SELECT "id" FROM "Product" ORDER BY "createdAt" DESC LIMIT 1`);
      const productId = (productRows.rows as unknown as ReadonlyArray<{ id: string }>)[0]?.id ?? newId();
      const custRows = await tx.execute(sql`SELECT "id" FROM "Customer" LIMIT 1`);
      const customerId = (custRows.rows as unknown as ReadonlyArray<{ id: string }>)[0]?.id;
      if (customerId !== undefined) {
        await tx.insert(review).values({ id: newId(), productId, customerId, orderId: paidOrder, rating: 5, status: 'PENDING' });
      }

      await tx.insert(enquiryMessage).values({ id: newId(), threadType: 'SUPPORT', threadId: newId(), direction: 'INBOUND', authorType: 'CUSTOMER', bodyText: 'hi', sentAt: NOW });

      const rows = await Promise.all([
        dash.loadToPack(tx),
        dash.loadLate(tx, NOW),
        dash.loadOnHold(tx),
        dash.loadPaymentsFailed(tx, NOW),
        dash.loadCommissionsWaiting(tx, NOW),
        dash.loadReviewsPending(tx),
        dash.loadReturnsToAction(tx),
        dash.loadUnansweredThreads(tx),
      ]);
      for (const r of rows) {
        expect(r.count).toBe(r.list.length);
      }
    });
  });
});

describe('DASH-02 captured today — IST boundaries, captures minus refunds, fxRate rule (AC-4/5/6)', () => {
  it('a Payment at 23:55 IST counts today; one at 00:05 IST (next day) does not', async () => {
    await inRollbackTx(async (tx) => {
      const before = (await dash.loadCapturedToday(tx, NOW)).capturedMinor;
      const o = await insertOrder(tx, { status: 'DELIVERED' });
      await insertPayment(tx, o, { status: 'PAID', currency: 'INR', amountMinor: 100000n, fxRate: null, capturedAt: new Date('2026-07-25T18:25:00.000Z') }); // 23:55 IST
      await insertPayment(tx, o, { status: 'PAID', currency: 'INR', amountMinor: 999999n, fxRate: null, capturedAt: new Date('2026-07-25T18:35:00.000Z') }); // 00:05 IST next day
      void IST_DAY_END;
      const after = (await dash.loadCapturedToday(tx, NOW)).capturedMinor;
      expect(after - before).toBe(100000n); // only the 23:55 IST payment
    });
  });

  it('captures minus refunds, as a bigint (DASH-02); the null-fxRate USD payment is excluded and counted', async () => {
    await inRollbackTx(async (tx) => {
      const admin = await insertAdminUser(tx);
      const base = await dash.loadCapturedToday(tx, NOW);
      const o = await insertOrder(tx, { status: 'DELIVERED' });
      // ₹1,000.00 captured today
      await insertPayment(tx, o, { status: 'PAID', currency: 'INR', amountMinor: 100000n, fxRate: null, capturedAt: NOW });
      // $120.00 at 83.5 ⇒ ₹10,020.00 = 1,002,000 paise, converted once
      await insertPayment(tx, o, { status: 'PAID', currency: 'USD', amountMinor: 12000n, fxRate: '83.50000000', capturedAt: NOW });
      // $90.00 with NO rate ⇒ excluded, and counted as "not converted"
      await insertPayment(tx, o, { status: 'PAID', currency: 'USD', amountMinor: 9000n, fxRate: null, capturedAt: NOW });
      // a ₹500.00 refund succeeded today
      const inrPay = await insertPayment(tx, o, { status: 'PAID', currency: 'INR', amountMinor: 100000n, fxRate: null, capturedAt: NOW });
      // A REFUNDED row's success instant is its `updatedAt` (the column refundRows() filters on).
      // Pin it to NOW like every payment's `capturedAt` above — without this it defaults to wall-clock
      // now() and falls outside NOW's IST day after date-rollover, silently dropping the refund.
      await tx.insert(refund).values({ id: newId(), orderId: o, paymentId: inrPay, amountMinor: 50000n, currency: 'INR', reason: 'x', status: 'REFUNDED', initiatedBy: admin, updatedAt: NOW, idempotencyKey: `rk-${newId().slice(0, 8)}` });

      const after = await dash.loadCapturedToday(tx, NOW);
      // (100000 + 1002000 + 100000) − 50000 = 1,152,000
      expect(after.capturedMinor - base.capturedMinor).toBe(1_152_000n);
      expect(typeof after.capturedMinor).toBe('bigint');
      expect(after.notConvertedCount - base.notConvertedCount).toBe(1);
      expect(after.currency).toBe('INR');
    });
  });
});

describe('DASH-01 / DASH-04 / DASH-10 / DASH-11', () => {
  it('DASH-01 counts orders placed today (IST) and excludes cancellations, reporting them separately', async () => {
    await inRollbackTx(async (tx) => {
      const before = await dash.loadOrdersToday(tx, NOW);
      await insertOrder(tx, { status: 'PLACED', placedAt: NOW });
      await insertOrder(tx, { status: 'CANCELLED', placedAt: NOW, orderNumber: `C-${newId()}`, cancellationReason: 'test' });
      const after = await dash.loadOrdersToday(tx, NOW);
      expect(after.count - before.count).toBe(1);
      expect(after.cancelledCount - before.cancelledCount).toBe(1);
    });
  });

  it('DASH-04 is fourteen IST days of bigint minor units, ending today, with no gap dropped', async () => {
    await inRollbackTx(async (tx) => {
      const series = await dash.loadCapturedSparkline(tx, NOW);
      expect(series).toHaveLength(14);
      expect(series[series.length - 1]?.date).toBe('2026-07-25');
      expect(series[0]?.date).toBe('2026-07-12');
      for (const point of series) expect(typeof point.capturedMinor).toBe('bigint');
    });
  });

  it('DASH-10 counts LIMITED_STOCK variants at/under 5 and NEVER a ONE_OF_A_KIND (AC-5)', async () => {
    await inRollbackTx(async (tx) => {
      const before = await dash.loadLowStock(tx);
      await insertProductGraph(tx, 'ONE_OF_A_KIND', 1, 0); // one of one — never "low stock"
      expect((await dash.loadLowStock(tx)) - before).toBe(0);
      await insertProductGraph(tx, 'LIMITED_STOCK', 3, 0); // 3 − 0 ≤ 5 ⇒ low
      await insertProductGraph(tx, 'LIMITED_STOCK', 20, 0); // 20 > 5 ⇒ not low
      expect((await dash.loadLowStock(tx)) - before).toBe(1);
    });
  });

  it('DASH-11 uses Setting.capacitySlotsPerMonth; capacity is null (—) when the Setting is absent', async () => {
    await inRollbackTx(async (tx) => {
      const result = await dash.loadCapacityUsed(tx, NOW);
      expect(result.usedSlots).toBeGreaterThanOrEqual(0);
      // No GLOBAL capacitySlotsPerMonth Setting is seeded ⇒ capacity unknown, ratio unknown.
      expect(result.capacity).toBeNull();
      expect(result.ratioPct).toBeNull();
    });
  });
});

describe('the studio queue — queuePosition order (nulls last), overdue by a days-remaining number (AC-9)', () => {
  it('returns IN_PRODUCTION MTO orders in queuePosition order, the overdue one flagged by a negative number', async () => {
    await inRollbackTx(async (tx) => {
      const variant = await insertProductGraph(tx, 'MADE_TO_ORDER', 5, 0);
      const q1 = await insertOrder(tx, { status: 'IN_PRODUCTION', fulfillmentStatus: 'IN_PRODUCTION', queuePosition: 901, promisedShipDate: '2026-07-20', orderNumber: 'Q-901' });
      await insertOrderLine(tx, q1, variant, 'MADE_TO_ORDER');
      const q2 = await insertOrder(tx, { status: 'IN_PRODUCTION', fulfillmentStatus: 'IN_PRODUCTION', queuePosition: 902, promisedShipDate: '2026-07-30', orderNumber: 'Q-902' });
      await insertOrderLine(tx, q2, variant, 'MADE_TO_ORDER');
      const q3 = await insertOrder(tx, { status: 'IN_PRODUCTION', fulfillmentStatus: 'IN_PRODUCTION', queuePosition: 903, promisedShipDate: '2026-08-05', orderNumber: 'Q-903' });
      await insertOrderLine(tx, q3, variant, 'MADE_TO_ORDER');

      const queue = await dash.loadStudioQueue(tx, NOW);
      const mine = queue.filter((e) => e.orderNumber?.startsWith('Q-90'));
      expect(mine.map((e) => e.orderNumber)).toEqual(['Q-901', 'Q-902', 'Q-903']);
      const overdue = mine.find((e) => e.orderNumber === 'Q-901');
      expect(overdue?.daysRemaining).toBeLessThan(0); // promised 2026-07-20, today 2026-07-25 ⇒ −5
      expect(overdue?.daysRemaining).toBe(-5);
    });
  });
});

describe('the 60 s cache and the lastUpdatedAt stamp (AC-11, ADM-024/125)', () => {
  it('returns lastUpdatedAt as a value, and a second call inside 60 s runs no further queries', async () => {
    await inRollbackTx(async (tx) => {
      let queryCount = 0;
      const counting = {
        execute: (query: Parameters<typeof tx.execute>[0]) => {
          queryCount += 1;
          return tx.execute(query);
        },
      } as unknown as dash.DashboardExecutor;
      const clock = { ms: NOW.getTime() };
      const board = dash.createConsoleDashboard(counting, () => new Date(clock.ms));

      const first = await board.getSnapshot();
      expect(first.lastUpdatedAt).toBe(NOW.toISOString());
      const afterFirst = queryCount;
      expect(afterFirst).toBeGreaterThan(0);

      clock.ms += 30_000; // still inside the 60 s window
      const second = await board.getSnapshot();
      expect(queryCount).toBe(afterFirst); // served from cache — no new query
      expect(second.lastUpdatedAt).toBe(first.lastUpdatedAt);

      clock.ms += 40_000; // now past 60 s from the cached stamp
      await board.getSnapshot();
      expect(queryCount).toBeGreaterThan(afterFirst); // recomputed
    });
  });
});

describe('a single row loader can be made to throw without taking the others down (AC-10, 34c AC-7)', () => {
  it('stubs exactly one query source to throw; the snapshot degrades that metric to null and resolves', async () => {
    await inRollbackTx(async (tx) => {
      let calls = 0;
      const hostileOnce = {
        execute: (query: Parameters<typeof tx.execute>[0]) => {
          calls += 1;
          if (calls === 1) return Promise.reject(new Error('one source down'));
          return tx.execute(query);
        },
      } as unknown as dash.DashboardExecutor;
      const board = dash.createConsoleDashboard(hostileOnce, () => NOW);
      const snapshot = await board.getSnapshot();
      // Exactly one metric could not be read; the rest resolved. needsYouNow is a total, so a
      // single missing row makes it unknown (null / —), not a wrong number.
      expect(snapshot.needsYouNow).toBeNull();
      expect(snapshot.lowStock).not.toBeNull();
    });
  });
});
