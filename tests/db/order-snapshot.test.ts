import { newId } from '@repo/core';
import { pools } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';

import { makeProductFixture } from './helpers/product-fixture';

/**
 * Phase 5c acceptance — AC 5: DM-02 holds under change. An OrderLine's twelve snapshot
 * columns are copies, not references: after the price, the title and the slug all change
 * and the Product is soft-deleted, every snapshot value re-reads byte-for-byte unchanged.
 * Editing a price today must not change what someone bought yesterday (NFR-ARCH-004).
 *
 * Proven against the REAL database with raw SQL — bigint and numeric come back as strings
 * from the driver, which is exactly what "byte-for-byte" wants.
 */

async function query<Row>(text: string, params: unknown[] = []): Promise<Row[]> {
  const result = await pools.poolUnpooled.query(text, params);
  return result.rows as Row[];
}

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('DM-02 holds under change (AC 5)', () => {
  it('given an Order + OrderLine snapshotted at purchase, when the VariantPrice, Product.title and Product.slug all change and the Product is soft-deleted, then every one of the twelve snapshot values is byte-for-byte unchanged', async () => {
    const fixture = await makeProductFixture(); // ONE_OF_A_KIND at ₹8,400.00, leadTimeDays 2
    const suffix = fixture.suffix;
    const orderId = newId();
    const lineId = newId();

    // The twelve values as they stood at "purchase" — copied from the live fixture rows,
    // exactly as phase 24's placement transaction will copy them.
    const snapshots = {
      titleSnapshot: 'Indigo Fields No. 7',
      skuSnapshot: `LO-CP-${suffix}`,
      productSlugSnapshot: `indigo-fields-no-7-${suffix}`,
      mediaUrlSnapshot: `https://res.cloudinary.com/demo/products/indigo-fields-${suffix}.jpg`,
      unitPriceMinor: '840000',
      currency: 'INR',
      taxRatePct: '12.00',
      taxAmountMinor: '90000',
      availabilityTypeSnapshot: 'ONE_OF_A_KIND',
      leadTimeDaysSnapshot: 2,
      hsCodeSnapshot: '9701',
      countryOfOriginSnapshot: 'IN',
    };

    try {
      await query(
        `INSERT INTO "Order" (
           "id", "orderNumber", "email", "status", "paymentStatus", "fulfillmentStatus",
           "currency", "subtotalMinor", "shippingMinor", "taxMinor", "discountMinor",
           "totalMinor", "taxBreakdownJson", "billingAddressSnapshotJson",
           "shippingAddressSnapshotJson", "isGift", "channel", "placedAt"
         ) VALUES (
           $1, $2, $3, 'PLACED', 'PAID', 'UNFULFILLED', 'INR', 840000, 0, 90000, 0, 930000,
           '{"igstPct": 12}'::jsonb,
           '{"name": "Julian", "city": "London", "countryCode": "GB"}'::jsonb,
           '{"name": "Julian", "city": "London", "countryCode": "GB"}'::jsonb,
           false, 'WEB', now()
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
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
           1, 'UNFULFILLED', false
         )`,
        [
          lineId,
          orderId,
          fixture.ids.variantId,
          fixture.ids.pieceId,
          snapshots.titleSnapshot,
          snapshots.skuSnapshot,
          snapshots.productSlugSnapshot,
          snapshots.mediaUrlSnapshot,
          snapshots.unitPriceMinor,
          snapshots.currency,
          snapshots.taxRatePct,
          snapshots.taxAmountMinor,
          snapshots.availabilityTypeSnapshot,
          snapshots.leadTimeDaysSnapshot,
          snapshots.hsCodeSnapshot,
          snapshots.countryOfOriginSnapshot,
        ],
      );

      // The world moves on: the price is repriced, the title and slug are rewritten, and
      // the Product is soft-deleted outright (DM-04 — nothing is hard-deleted).
      await query(`UPDATE "VariantPrice" SET "priceMinor" = 1200000 WHERE "id" = $1`, [
        fixture.ids.variantPriceId,
      ]);
      await query(
        `UPDATE "Product" SET "title" = 'Renamed After The Sale', "slug" = $2 WHERE "id" = $1`,
        [fixture.ids.productId, `renamed-after-the-sale-${suffix}`],
      );
      await query(
        `UPDATE "Product" SET "deletedAt" = now(), "deleteReason" = 'phase 5c AC 5 fixture'
         WHERE "id" = $1`,
        [fixture.ids.productId],
      );

      // The Order re-reads from ITSELF — the twelve values are exactly what was written.
      const rows = await query<Record<string, unknown>>(
        `SELECT "titleSnapshot", "skuSnapshot", "productSlugSnapshot", "mediaUrlSnapshot",
                "unitPriceMinor", "currency", "taxRatePct", "taxAmountMinor",
                "availabilityTypeSnapshot", "leadTimeDaysSnapshot", "hsCodeSnapshot",
                "countryOfOriginSnapshot"
           FROM "OrderLine" WHERE "id" = $1`,
        [lineId],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toEqual(snapshots);
    } finally {
      await query(`DELETE FROM "OrderLine" WHERE "id" = $1`, [lineId]);
      await query(`DELETE FROM "Order" WHERE "id" = $1`, [orderId]);
      await fixture.cleanup();
    }
  });
});
