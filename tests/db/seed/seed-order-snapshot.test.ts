import { db, pools } from '@repo/db';
import {
  cart,
  customer,
  order,
  orderLine,
  payment,
  product,
  refund,
  reservation,
  shipment,
} from '@repo/db/schema';
import { SEED_CUSTOMER, seedCustomerId } from '@repo/db/seed/data/customer';
import {
  ORDER_LINE_SNAPSHOTS,
  ORDER_MONEY,
  seedOrderId,
  seedOrderLineId,
  SOLD_PRODUCT_SLUG,
} from '@repo/db/seed/data/orders';
import { seedPieceId } from '@repo/db/seed/data/pieces';
import { SEED_PRODUCTS, seedProductId, seedVariantId } from '@repo/db/seed/data/products';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runSeedScript } from './run-seed-script';

/**
 * Phase 06d AC 3, 4, 5, 8 — the Customer, the Order LO-10001 and the OrderLine's twelve
 * DM-02 snapshot fields, against the real database. This is the test that proves an Order
 * does not join to a live Product to render itself: `availabilityTypeSnapshot` says
 * ONE_OF_A_KIND (what the painting was when bought) while the live Product row says
 * SOLD_ARCHIVED today.
 *
 * Every query is scoped to the seed's deterministic ids (06a trap #4 — parallel test files
 * plant their own fixture rows, so bare table totals are never assertable here; AC 8's
 * "Payment/Refund/Shipment/Cart/Reservation are empty" is asserted scoped to the seed graph
 * in-suite and as bare totals by the human §7 check on a fresh reset).
 */

const VARIANT_IDS = SEED_PRODUCTS.flatMap((fixture) =>
  fixture.variants.map((variant) => seedVariantId(fixture.slug, variant.variantSlug)),
);

beforeAll(() => {
  // The seed is idempotent, so planting it here is safe whatever ran before.
  const result = runSeedScript('index.ts');
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
}, 120_000);

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('the one Customer (AC 3)', () => {
  it('given the seed, when the Customer is read by its deterministic id, then it is Sneha Rao with honest derived rollups', async () => {
    const rows = await db
      .select()
      .from(customer)
      .where(and(eq(customer.id, seedCustomerId()), isNull(customer.deletedAt)));
    expect(rows).toHaveLength(1);
    const sneha = rows[0];
    expect(sneha?.email).toBe(SEED_CUSTOMER.email);
    expect(sneha?.firstName).toBe('Sneha');
    expect(sneha?.lastName).toBe('Rao');
    expect(sneha?.acceptsMarketing).toBe(false); // never pre-ticked (NN-01)
    expect(sneha?.preferredCurrency).toBe('INR'); // D1
    // Derived from the one DELIVERED, PAID Order — a bigint, never a float (DM-01).
    expect(sneha?.lifetimeValueMinor).toBe(ORDER_MONEY.totalMinor);
    expect(sneha?.lastOrderAt).not.toBeNull();
  });
});

describe('the Order LO-10001 (AC 4)', () => {
  it('given the seed, when the Order is read, then the three axes are DELIVERED/PAID/DELIVERED, the money is bigint minor units that sum exactly, and both address snapshots carry a real Indian address', async () => {
    const rows = await db
      .select()
      .from(order)
      .where(and(eq(order.id, seedOrderId()), isNull(order.deletedAt)));
    expect(rows).toHaveLength(1);
    const seeded = rows[0];
    if (seeded === undefined) throw new Error('the seeded Order is missing');

    expect(seeded.orderNumber).toBe('LO-10001');
    // The three axes are independent (_context.md §4) — all three set, none inferred.
    expect(seeded.status).toBe('DELIVERED');
    expect(seeded.paymentStatus).toBe('PAID');
    expect(seeded.fulfillmentStatus).toBe('DELIVERED');
    expect(seeded.currency).toBe('INR');
    expect(seeded.customerId).toBe(seedCustomerId());
    expect(seeded.channel).toBe('WEB');
    expect(seeded.placedAt).not.toBeNull();

    // Every money field is a bigint in minor units (DM-01) with the exact seeded values…
    expect(typeof seeded.subtotalMinor).toBe('bigint');
    expect(typeof seeded.totalMinor).toBe('bigint');
    expect(seeded.subtotalMinor).toBe(ORDER_MONEY.subtotalMinor);
    expect(seeded.shippingMinor).toBe(ORDER_MONEY.shippingMinor);
    expect(seeded.taxMinor).toBe(ORDER_MONEY.taxMinor);
    expect(seeded.discountMinor).toBe(ORDER_MONEY.discountMinor);
    expect(seeded.totalMinor).toBe(ORDER_MONEY.totalMinor);
    // …and subtotal + shipping + tax − discount = total, exactly (PRD §20.10.2 MONEY).
    expect(
      seeded.subtotalMinor + seeded.shippingMinor + seeded.taxMinor - seeded.discountMinor,
    ).toBe(seeded.totalMinor);

    // Both snapshots are jsonb NOT NULL with a real Indian address (DM-02).
    for (const snapshot of [
      seeded.shippingAddressSnapshotJson,
      seeded.billingAddressSnapshotJson,
    ]) {
      const address = snapshot as Record<string, unknown>;
      expect(address.name).toBe('Sneha Rao');
      expect(address.city).toBe('Bengaluru');
      expect(address.stateOrProvince).toBe('Karnataka');
      expect(address.postalCode).toBe('560003');
      expect(address.countryCode).toBe('IN');
    }
  });
});

describe('the OrderLine snapshots at purchase (AC 5 — DM-02)', () => {
  it('given the seeded OrderLine, when its twelve snapshot fields are read, then all are non-null and availabilityTypeSnapshot says ONE_OF_A_KIND while the live Product says SOLD_ARCHIVED', async () => {
    const rows = await db
      .select()
      .from(orderLine)
      .where(and(eq(orderLine.id, seedOrderLineId()), isNull(orderLine.deletedAt)));
    expect(rows).toHaveLength(1);
    const line = rows[0];
    if (line === undefined) throw new Error('the seeded OrderLine is missing');

    // All twelve DM-02 snapshot fields, non-null, exactly as frozen at purchase.
    expect(line.titleSnapshot).toBe(ORDER_LINE_SNAPSHOTS.titleSnapshot);
    expect(line.skuSnapshot).toBe(ORDER_LINE_SNAPSHOTS.skuSnapshot);
    expect(line.productSlugSnapshot).toBe(SOLD_PRODUCT_SLUG);
    expect(line.mediaUrlSnapshot).toBe(ORDER_LINE_SNAPSHOTS.mediaUrlSnapshot);
    expect(line.unitPriceMinor).toBe(ORDER_LINE_SNAPSHOTS.unitPriceMinor);
    expect(typeof line.unitPriceMinor).toBe('bigint'); // DM-01
    expect(line.currency).toBe('INR');
    expect(line.taxRatePct).toBe('12.00'); // numeric(5,2) — a rate, not money
    expect(line.taxAmountMinor).toBe(ORDER_LINE_SNAPSHOTS.taxAmountMinor);
    expect(line.availabilityTypeSnapshot).toBe('ONE_OF_A_KIND');
    expect(line.leadTimeDaysSnapshot).toBe(ORDER_LINE_SNAPSHOTS.leadTimeDaysSnapshot);
    expect(line.hsCodeSnapshot).toBe(ORDER_LINE_SNAPSHOTS.hsCodeSnapshot);
    expect(line.countryOfOriginSnapshot).toBe('IN');

    expect(line.orderId).toBe(seedOrderId());
    expect(line.pieceId).toBe(seedPieceId(SOLD_PRODUCT_SLUG));
    expect(line.quantity).toBe(1);
    expect(line.isVoided).toBe(false);

    // THE DM-02 GAP: the live Product moved on to SOLD_ARCHIVED; the snapshot did not.
    // An Order never joins to a live Product to render itself.
    const productRows = await db
      .select({ availabilityType: product.availabilityType })
      .from(product)
      .where(eq(product.id, seedProductId(SOLD_PRODUCT_SLUG)));
    expect(productRows[0]?.availabilityType).toBe('SOLD_ARCHIVED');
    expect(line.availabilityTypeSnapshot).not.toBe(productRows[0]?.availabilityType);
  });
});

describe('not a payment model (AC 8 — phase 06d §2.6)', () => {
  it('given the seed graph, when Payment, Refund, Shipment, Cart and Reservation are read against it, then zero rows — the Order proves DM-02 and NN-04, nothing else', async () => {
    const paymentRows = await db
      .select({ id: payment.id })
      .from(payment)
      .where(eq(payment.orderId, seedOrderId()));
    expect(paymentRows).toEqual([]);

    const refundRows = await db
      .select({ id: refund.id })
      .from(refund)
      .where(eq(refund.orderId, seedOrderId()));
    expect(refundRows).toEqual([]);

    const shipmentRows = await db
      .select({ id: shipment.id })
      .from(shipment)
      .where(eq(shipment.orderId, seedOrderId()));
    expect(shipmentRows).toEqual([]);

    const cartRows = await db
      .select({ id: cart.id })
      .from(cart)
      .where(eq(cart.customerId, seedCustomerId()));
    expect(cartRows).toEqual([]);

    const reservationRows = await db
      .select({ id: reservation.id })
      .from(reservation)
      .where(inArray(reservation.variantId, VARIANT_IDS));
    expect(reservationRows).toEqual([]);
  });
});
