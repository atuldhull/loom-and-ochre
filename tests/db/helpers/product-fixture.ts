import { newId } from '@repo/core';
import { dbUnpooled } from '@repo/db';
import {
  category,
  inventoryItem,
  piece,
  product,
  productToySafety,
  productVariant,
  variantPrice,
} from '@repo/db/schema';
import { eq } from 'drizzle-orm';

/**
 * One fully valid catalogue object graph, minted with unique identifiers, cleaned up by id.
 * Shipped by 4a inside catalogue-schema.test.ts; extracted (and taught MADE_TO_ORDER /
 * PRE_ORDER) in 4b so catalogue-constraints.test.ts can reuse it instead of inventing a
 * second harness (phase 4b §6).
 *
 * Fixtures are written to survive 4b and 4c: leaf (depth-2) Category, leadTimeDays legal for
 * the availabilityType (canon §5.1), capacity for MADE_TO_ORDER, a releaseDate for PRE_ORDER,
 * ≥1 ProductVariant, an INR VariantPrice, quantity = 1 for ONE_OF_A_KIND.
 *
 * Parallel-safe by construction: every fixture mints its own ids and unique slugs/SKUs
 * (uuid-suffixed) and deletes its own rows. No TRUNCATE, ever — a shared truncate races
 * every other worker.
 *
 * Build and cleanup each run in ONE transaction since 4c: trg_product_has_a_variant and
 * trg_variant_has_inr_price are deferred CONSTRAINT TRIGGERs that check at COMMIT, so a
 * Product autocommitted before its variant (or a price deleted before its variant) would be
 * refused statement-by-statement. Atomic graphs are exactly what those triggers demand.
 */

type FixtureAvailabilityType = 'ONE_OF_A_KIND' | 'LIMITED_STOCK' | 'MADE_TO_ORDER' | 'PRE_ORDER';

// Canon §5.1: 1–3 for the stocked types, 7–45 for MADE_TO_ORDER, 0 from releaseDate for
// PRE_ORDER — the fixture defaults sit inside every band so 4b's chk_product_lead_time and
// 4c's triggers never refuse a fixture.
const DEFAULT_LEAD_TIME_DAYS: Record<FixtureAvailabilityType, number> = {
  ONE_OF_A_KIND: 2,
  LIMITED_STOCK: 2,
  MADE_TO_ORDER: 21,
  PRE_ORDER: 0,
};

export async function makeProductFixture(options?: {
  availabilityType?: FixtureAvailabilityType;
  priceMinor?: bigint;
  leadTimeDays?: number;
  /**
   * 4d: listPublishedProductsByCategorySlug needs PUBLISHED and DRAFT graphs. 35a widened this
   * to the full ProductStatus so the DRAFT-exemption trigger test can use a NON-DRAFT status
   * that is NOT visible to the published storefront scope walk (SCHEDULED / ARCHIVED) — a
   * committed PUBLISHED-no-media fixture would trip catalog-listing.scope's card builder.
   */
  status?: 'DRAFT' | 'SCHEDULED' | 'PUBLISHED' | 'ARCHIVED';
  /**
   * Phase 35a: the TSG-01 facts live on the 1:1 ProductToySafety table now. Passing this
   * creates a ProductToySafety row for the fixture's Product (absent otherwise ⇒ both facts
   * read null). hasLoosePartsDeclaration is NOT NULL on the table, so it defaults to false.
   */
  toySafety?: {
    ageSuitabilityMonths?: number | null;
    hasLoosePartsDeclaration?: boolean;
  };
}) {
  const suffix = newId();
  const availabilityType = options?.availabilityType ?? 'ONE_OF_A_KIND';
  const ids = {
    categoryL1Id: newId(),
    categoryLeafId: newId(),
    productId: newId(),
    variantId: newId(),
    variantPriceId: newId(),
    inventoryItemId: newId(),
    pieceId: newId(),
  };

  await dbUnpooled.transaction(async (tx) => {
    await tx.insert(category).values({
      id: ids.categoryL1Id,
      slug: `paintings-${suffix}`,
      title: 'Paintings',
      parentId: null,
      depth: 1,
      position: 1,
    });
    await tx.insert(category).values({
      id: ids.categoryLeafId,
      slug: `canvas-paintings-${suffix}`,
      title: 'Canvas Paintings',
      parentId: ids.categoryL1Id,
      depth: 2, // exactly one LEAF Category per Product (canon §4.1) — survives 4c's guard
      position: 1,
    });
    await tx.insert(product).values({
      id: ids.productId,
      slug: `indigo-fields-no-7-${suffix}`,
      title: 'Indigo Fields No. 7',
      availabilityType,
      categoryId: ids.categoryLeafId,
      leadTimeDays: options?.leadTimeDays ?? DEFAULT_LEAD_TIME_DAYS[availabilityType],
      // chk_product_made_to_order_capacity / chk_product_pre_order_release_date (canon §5.1):
      // required for their type; legal (and kept) on any other.
      capacitySlotsPerMonth: availabilityType === 'MADE_TO_ORDER' ? 4 : null,
      releaseDate: availabilityType === 'PRE_ORDER' ? '2026-08-14' : null,
      status: options?.status ?? 'DRAFT',
      publishedAt: options?.status === 'PUBLISHED' ? new Date() : null,
      hsCode: '9701',
      countryOfOrigin: 'IN',
      materialsDeclaration: 'Oil paint on cotton canvas, wooden stretcher',
      isHandmadeDeclaration: true,
      netWeightGrams: 1200,
      customsValueUsdMinor: 21500n,
    });
    await tx.insert(productVariant).values({
      id: ids.variantId,
      productId: ids.productId,
      sku: `LO-CP-${suffix}`,
      variantSlug: 'default',
      title: 'Default',
      weightGrams: 1200,
      dimensionsMmJson: { w: 600, h: 900, d: 40 },
      position: 1,
      isDefault: true,
    });
    // The INR row is mandatory for every variant (D1, DM-12) — survives 4c's guard.
    await tx.insert(variantPrice).values({
      id: ids.variantPriceId,
      variantId: ids.variantId,
      currency: 'INR',
      priceMinor: options?.priceMinor ?? 840000n,
    });
    if (availabilityType !== 'MADE_TO_ORDER') {
      // MADE_TO_ORDER is never tracked — it is gated by capacity, not stock (canon §5.1).
      await tx.insert(inventoryItem).values({
        id: ids.inventoryItemId,
        variantId: ids.variantId,
        quantity: 1, // ONE_OF_A_KIND ⇒ quantity = 1 (DM-08)
        reservedQuantity: 0,
      });
    }
    if (availabilityType === 'ONE_OF_A_KIND') {
      // DM-08: a Piece exists only for ONE_OF_A_KIND / SOLD_ARCHIVED — survives 4c's trigger.
      await tx.insert(piece).values({
        id: ids.pieceId,
        variantId: ids.variantId,
        pieceCode: `LO-P-${suffix}`,
        uniqueDimensionsMmJson: { w: 602, h: 898, d: 40 },
        uniqueNotes: 'A faint ridge of impasto at the lower-left corner.',
      });
    }
    if (options?.toySafety !== undefined) {
      // Phase 35a: the 1:1 child-safety record. Absent ⇒ both facts read null (canon §4.5).
      await tx.insert(productToySafety).values({
        productId: ids.productId,
        ageSuitabilityMonths: options.toySafety.ageSuitabilityMonths ?? null,
        hasLoosePartsDeclaration: options.toySafety.hasLoosePartsDeclaration ?? false,
      });
    }
  });

  async function cleanup() {
    await dbUnpooled.transaction(async (tx) => {
      if (availabilityType === 'ONE_OF_A_KIND') {
        await tx.delete(piece).where(eq(piece.id, ids.pieceId));
      }
      if (availabilityType !== 'MADE_TO_ORDER') {
        await tx.delete(inventoryItem).where(eq(inventoryItem.id, ids.inventoryItemId));
      }
      await tx.delete(variantPrice).where(eq(variantPrice.id, ids.variantPriceId));
      await tx.delete(productVariant).where(eq(productVariant.id, ids.variantId));
      // Phase 35a: the 1:1 toy-safety row (FK → Product) must go before its Product. Harmless
      // no-op when the fixture created none.
      await tx.delete(productToySafety).where(eq(productToySafety.productId, ids.productId));
      await tx.delete(product).where(eq(product.id, ids.productId));
      await tx.delete(category).where(eq(category.id, ids.categoryLeafId));
      await tx.delete(category).where(eq(category.id, ids.categoryL1Id));
    });
  }

  return { ids, suffix, cleanup };
}
