import type { Tx } from '../human-codes';
import type { AvailabilityType } from '../schema/enums';
import { productTag } from '../schema/taxonomy';
import { SEED_PRODUCTS, defaultInrPrice, seedProductId } from './data/products';
import type { SeedProduct, SeedTagRef } from './data/products';
import { seedTagId } from './data/tags';

/**
 * ProductTag rows for the 42 fixtures — phase 06b §2.4. Hand-set tags come from the fixture
 * data; the two DERIVED types are computed here and are deliberately not representable in
 * the fixture type (canon §4.2 — derived, never hand-set):
 *
 *   - `price-band` — from the DEFAULT variant's INR `VariantPrice.priceMinor`, compared
 *     with bigint literals only (DM-01). One band per Product, from INR alone: the non-INR
 *     band boundaries are OQ-02(a), an open question, and ProductTag has no currency column
 *     — do not invent the other three (phase 06b §2.4).
 *   - `availability-type` — mirrors `Product.availabilityType`.
 */

/**
 * The INR price-band boundaries (AMENDMENT-02 §3), minor units, lower bound inclusive,
 * upper bound exclusive: exactly ₹3,000 (300000n) is `3000-7500`.
 */
export function priceBandSlug(priceMinor: bigint): string {
  if (priceMinor < 300000n) return 'under-3000';
  if (priceMinor < 750000n) return '3000-7500';
  if (priceMinor < 1500000n) return '7500-15000';
  if (priceMinor < 3000000n) return '15000-30000';
  if (priceMinor < 6000000n) return '30000-60000';
  return 'above-60000';
}

/** AvailabilityType → the derived availability-type tag slug (canon §4.2 / §5). */
export const AVAILABILITY_TAG_SLUG: Record<AvailabilityType, string> = {
  ONE_OF_A_KIND: 'one-of-a-kind',
  LIMITED_STOCK: 'limited-stock',
  MADE_TO_ORDER: 'made-to-order',
  PRE_ORDER: 'pre-order',
  SOLD_ARCHIVED: 'sold-archived',
};

/**
 * Every tag on one fixture — hand-set plus the two derived — validated against the §2.4
 * cardinality table so a bad fixture fails the seed loudly instead of seeding a violation.
 */
export function productTagRefs(fixture: SeedProduct): readonly SeedTagRef[] {
  const { tags } = fixture;
  if (tags.material.length < 1) throw new Error(`${fixture.slug}: needs >= 1 material tag`);
  if (tags.technique.length < 1) throw new Error(`${fixture.slug}: needs >= 1 technique tag`);
  if (tags.colourFamily.length < 1 || tags.colourFamily.length > 3) {
    throw new Error(`${fixture.slug}: needs 1..3 colour-family tags`);
  }

  const refs: SeedTagRef[] = [
    ...tags.material.map((slug) => ({ type: 'material' as const, slug })),
    ...tags.technique.map((slug) => ({ type: 'technique' as const, slug })),
    ...tags.colourFamily.map((slug) => ({ type: 'colour-family' as const, slug })),
    { type: 'size-class', slug: tags.sizeClass },
    ...tags.room.map((slug) => ({ type: 'room' as const, slug })),
    ...tags.occasion.map((slug) => ({ type: 'occasion' as const, slug })),
    ...tags.care.map((slug) => ({ type: 'care' as const, slug })),
    // The two derived tags — computed, never hand-typed (§2.4).
    { type: 'price-band', slug: priceBandSlug(defaultInrPrice(fixture).priceMinor) },
    { type: 'availability-type', slug: AVAILABILITY_TAG_SLUG[fixture.availabilityType] },
  ];
  return refs;
}

/**
 * Plant the ProductTag rows for all 42 fixtures — including the DRAFT painting (tags are
 * not a publish precondition, §2.4). Idempotent: upsert on the (productId, tagId) pk; the
 * join table carries nothing else to re-affirm.
 */
export async function seedProductTags(
  tx: Tx,
  products: readonly SeedProduct[] = SEED_PRODUCTS,
): Promise<void> {
  const rows = products.flatMap((fixture) =>
    productTagRefs(fixture).map((ref) => ({
      productId: seedProductId(fixture.slug),
      tagId: seedTagId(ref.type, ref.slug),
    })),
  );
  await tx
    .insert(productTag)
    .values(rows)
    .onConflictDoNothing({ target: [productTag.productId, productTag.tagId] });
}
