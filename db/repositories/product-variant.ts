import type { Tx } from '@repo/core/actions';
import { sql } from 'drizzle-orm';

/**
 * db/repositories/product-variant — the default `ProductVariant`'s SHIPPING facts, read and written
 * for `product.update` (phase 35g.1 §B): `weightGrams` and `dimensionsMmJson` (`{w, h, d}`), the two
 * gate-condition-8 fields (ADM-060.8) a piece needs before a shipping quote can be produced.
 *
 * **These are SHIPPING/customs facts, NOT availability.** Quantity, capacity, lead time, release
 * date and restock policy stay phase 36's editor — none of them is touched here (a forged one never
 * reaches this repository; `product.update`'s `.strict()` schema lists only these two).
 *
 * `product.create` seeds the hidden Default variant with `weightGrams = 0` and `{w:0,h:0,d:0}` —
 * "not recorded" — and both columns are `NOT NULL`, so this setter never nulls them: it raises them
 * to real, positive figures. The gate refuses `<= 0` until it does.
 *
 * No version guard here: `product.update`'s handler claims the `Product` row's optimistic version
 * (via `updateProductText`) once per edit; this write lands on the SEPARATE default-variant row, so
 * it bumps THAT row's own `version` (an honest edit to it) and stamps `updatedAt`. Raw, readable
 * SQL; takes the caller's transaction first and opens none of its own (canon §6 rule 8).
 */

export type DimensionsMm = { readonly w: number; readonly h: number; readonly d: number };

export type VariantShipping = {
  readonly variantId: string;
  readonly weightGrams: number;
  readonly dimensionsMm: DimensionsMm;
};

/** An absent key means "leave it alone". */
export type VariantShippingPatch = {
  readonly weightGrams?: number;
  readonly dimensionsMm?: DimensionsMm;
};

type RawVariant = {
  id: string;
  weightGrams: number | string;
  dimensionsMmJson: { w?: number; h?: number; d?: number } | null;
};

function toVariantShipping(row: RawVariant): VariantShipping {
  const dims = row.dimensionsMmJson;
  return {
    variantId: row.id,
    weightGrams: typeof row.weightGrams === 'string' ? Number.parseInt(row.weightGrams, 10) : row.weightGrams,
    dimensionsMm:
      dims === null || dims === undefined
        ? { w: 0, h: 0, d: 0 }
        : { w: dims.w ?? 0, h: dims.h ?? 0, d: dims.d ?? 0 },
  };
}

/**
 * Read the default variant's shipping facts for one Product, or `null` when it has no default
 * variant (DM-08 — every Product has exactly one hidden Default; `null` is the defensive answer).
 */
export async function readDefaultVariantShipping(
  tx: Tx,
  productId: string,
): Promise<VariantShipping | null> {
  const result = await tx.execute(sql`
    SELECT "id", "weightGrams", "dimensionsMmJson"
    FROM "ProductVariant"
    WHERE "productId" = ${productId} AND "isDefault" = true AND "deletedAt" IS NULL
    LIMIT 1
  `);
  const row = (result.rows as unknown as readonly RawVariant[])[0];
  return row === undefined ? null : toVariantShipping(row);
}

/** Does this patch carry any shipping field? (Empty ⇒ skip the extra statement.) */
export function hasVariantShippingPatch(patch: VariantShippingPatch): boolean {
  return patch.weightGrams !== undefined || patch.dimensionsMm !== undefined;
}

/**
 * Set the default variant's shipping fields, returning the row's shipping as it now stands. An
 * absent key in the patch is left alone (`CASE`); a present `dimensionsMm` replaces the whole
 * `{w,h,d}` object. Returns `null` when the Product has no default variant.
 */
export async function updateDefaultVariantShipping(
  tx: Tx,
  input: { readonly productId: string; readonly patch: VariantShippingPatch },
): Promise<VariantShipping | null> {
  const { patch } = input;
  const dimsJson = patch.dimensionsMm === undefined ? null : JSON.stringify(patch.dimensionsMm);

  const result = await tx.execute(sql`
    UPDATE "ProductVariant" SET
      "weightGrams" = CASE WHEN ${patch.weightGrams === undefined} THEN "weightGrams" ELSE ${patch.weightGrams ?? 0} END,
      "dimensionsMmJson" = CASE WHEN ${patch.dimensionsMm === undefined} THEN "dimensionsMmJson" ELSE ${dimsJson}::jsonb END,
      "updatedAt" = now(),
      "version" = "version" + 1
    WHERE "productId" = ${input.productId} AND "isDefault" = true AND "deletedAt" IS NULL
    RETURNING "id", "weightGrams", "dimensionsMmJson"
  `);
  const row = (result.rows as unknown as readonly RawVariant[])[0];
  return row === undefined ? null : toVariantShipping(row);
}
