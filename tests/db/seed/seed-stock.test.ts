import { db, pools } from '@repo/db';
import { inventoryItem, product } from '@repo/db/schema';
import { SEED_PRODUCTS, seedProductId, seedVariantId } from '@repo/db/seed/data/products';
import { and, inArray, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runSeedScript } from './run-seed-script';

/**
 * Phase 06b AC 8 — STOCK, every clause, against the real database. The five NN-02
 * badge-boundary quantities (1 / 4 / 5 / 6 / 9 of an original 12) are asserted BY SLUG:
 * phase 07 AC 5 renders "Last one", "Small batch · N of 12 remaining" and the two
 * no-badge cases from exactly these fixtures. Scarcity is stated, never staged.
 */

const VARIANT_IDS = SEED_PRODUCTS.flatMap((fixture) =>
  fixture.variants.map((variant) => seedVariantId(fixture.slug, variant.variantSlug)),
);

/** productSlug per seeded variant id — inventory rows key on variantId. */
const PRODUCT_SLUG_BY_VARIANT_ID = new Map(
  SEED_PRODUCTS.flatMap((fixture) =>
    fixture.variants.map(
      (variant) => [seedVariantId(fixture.slug, variant.variantSlug), fixture.slug] as const,
    ),
  ),
);

beforeAll(() => {
  const result = runSeedScript('index.ts');
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
}, 120_000);

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

async function loadSeedInventory() {
  return db
    .select({
      variantId: inventoryItem.variantId,
      quantity: inventoryItem.quantity,
      reservedQuantity: inventoryItem.reservedQuantity,
      trackInventory: inventoryItem.trackInventory,
    })
    .from(inventoryItem)
    .where(and(inArray(inventoryItem.variantId, VARIANT_IDS), isNull(inventoryItem.deletedAt)));
}

describe('stock per availability type (AC 8 — canon §5.1, DM-07)', () => {
  it('given the seeded inventory, when read per availability type, then ONE_OF_A_KIND is quantity 1, SOLD_ARCHIVED 0, MADE_TO_ORDER untracked, and reservedQuantity 0 everywhere but the 7B badge fixture', async () => {
    const rows = await loadSeedInventory();
    expect(rows).toHaveLength(46);

    const availabilityBySlug = new Map(
      SEED_PRODUCTS.map((fixture) => [fixture.slug, fixture.availabilityType] as const),
    );
    for (const row of rows) {
      const slug = PRODUCT_SLUG_BY_VARIANT_ID.get(row.variantId);
      expect(slug, `unknown seed variant ${row.variantId}`).toBeDefined();
      if (slug === undefined) continue;
      const availability = availabilityBySlug.get(slug);

      // Reservation ROWS are phase 20's — the seed never fakes one. The single nonzero
      // reservedQuantity is phase 7B §2.2's quantity-6/reserved-2 badge fixture, whose
      // `available` must compute to 4 of 12 (never from raw quantity).
      expect(row.reservedQuantity, slug).toBe(slug === 'gond-birds-giclee-run' ? 2 : 0);

      if (availability === 'ONE_OF_A_KIND') {
        expect(row.quantity, slug).toBe(1);
        expect(row.trackInventory, slug).toBe(true);
      }
      if (availability === 'SOLD_ARCHIVED') {
        expect(row.quantity, slug).toBe(0);
        expect(row.trackInventory, slug).toBe(true);
      }
      if (availability === 'MADE_TO_ORDER') {
        // Not tracked — gated by capacitySlotsPerMonth instead (canon §5.1).
        expect(row.trackInventory, slug).toBe(false);
      }
      if (availability === 'LIMITED_STOCK') {
        expect(row.trackInventory, slug).toBe(true);
      }
    }
  });

  it('given the MADE_TO_ORDER fixtures, when capacity is read, then all five carry capacitySlotsPerMonth (1..8) and exactly one — the lotus pichwai — carries capacity 1 for phase 36', async () => {
    const mtoIds = SEED_PRODUCTS.filter((f) => f.availabilityType === 'MADE_TO_ORDER').map((f) =>
      seedProductId(f.slug),
    );
    const rows = await db
      .select({
        slug: product.slug,
        capacitySlotsPerMonth: product.capacitySlotsPerMonth,
        leadTimeDays: product.leadTimeDays,
      })
      .from(product)
      .where(and(inArray(product.id, mtoIds), isNull(product.deletedAt)));
    expect(rows).toHaveLength(5);
    for (const row of rows) {
      expect(row.capacitySlotsPerMonth, row.slug).not.toBeNull();
      if (row.capacitySlotsPerMonth === null) continue;
      expect(row.capacitySlotsPerMonth, row.slug).toBeGreaterThanOrEqual(1);
      expect(row.capacitySlotsPerMonth, row.slug).toBeLessThanOrEqual(8);
      // chk_product_lead_time: MADE_TO_ORDER is 7–45 at the database too.
      expect(row.leadTimeDays, row.slug).toBeGreaterThanOrEqual(7);
      expect(row.leadTimeDays, row.slug).toBeLessThanOrEqual(45);
    }
    expect(rows.filter((row) => row.capacitySlotsPerMonth === 1).map((row) => row.slug)).toEqual([
      'a-lotus-pichwai-to-order',
    ]);
  });

  it('given the AMENDMENT-02 mix, when PRE_ORDER fixtures are looked for, then there are none — the type is exercised by unit tests, not the seed', () => {
    expect(SEED_PRODUCTS.filter((f) => f.availabilityType === 'PRE_ORDER')).toEqual([]);
  });

  it('given the five NN-02 giclée runs, when each is queried BY SLUG, then the quantities are exactly 1, 4, 5, 6 and 9 of an original 12', async () => {
    const expected: Record<string, number> = {
      'kalamkari-panel-giclee-run': 1, // → "Last one"
      'tree-of-life-giclee-print-run': 4, // → "Small batch · 4 of 12 remaining"
      'festival-elephants-giclee-run': 5, // → "Small batch · 5 of 12 remaining"
      'gond-birds-giclee-run': 6, // quantity 6, reserved 2 → available 4 → "4 of 12 remaining"
      'gond-night-sky-giclee-run': 9, // → NO badge (count shown only when <= 5)
    };
    const rows = await loadSeedInventory();
    const actual: Record<string, number> = {};
    for (const row of rows) {
      const slug = PRODUCT_SLUG_BY_VARIANT_ID.get(row.variantId);
      if (slug !== undefined && slug in expected) actual[slug] = row.quantity;
    }
    expect(actual).toEqual(expected);
  });
});
