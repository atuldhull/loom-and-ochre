import type { Tx } from '@repo/core/actions';
import { sql } from 'drizzle-orm';

/**
 * db/repositories/product-attributes — the Product-row fields `product.update` writes BEYOND the
 * five text fields (phase 35c §2.3): the five non-text customs fields, the two SEO fields and the
 * leaf `categoryId`.
 *
 * **`materialsDeclaration` is NOT here** — it is one of the five text fields and stays in
 * `product-write.ts::updateProductText`, so it is not written twice.
 *
 * **No version bump and no version guard here.** `product.update`'s handler ALWAYS calls
 * `updateProductText` first, which claims the optimistic version once (`WHERE "version" = $n`,
 * `version = version + 1`) and locks the row inside the same transaction. This statement then sets
 * the remaining columns on that already-locked row by id — a second `version + 1` would double-bump
 * a single edit, and a second `WHERE version` would never match after the first bump.
 *
 * `customsValueUsdMinor` crosses as a DECIMAL STRING of minor units (canon §6 rule 1 — never a
 * float, and a browser cannot send a `bigint`); it is cast to `bigint` here.
 */

export type ProductAttributes = {
  readonly hsCode: string | null;
  readonly countryOfOrigin: string | null;
  readonly isHandmadeDeclaration: boolean | null;
  readonly netWeightGrams: number | null;
  /** Decimal minor-unit string (USD), or null. */
  readonly customsValueUsdMinor: string | null;
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
  readonly categoryId: string;
};

/** An absent key means "leave it alone" (COALESCE/CASE below). */
export type ProductAttributesPatch = {
  readonly hsCode?: string | null;
  readonly countryOfOrigin?: string | null;
  readonly isHandmadeDeclaration?: boolean | null;
  readonly netWeightGrams?: number | null;
  readonly customsValueUsdMinor?: string | null;
  readonly seoTitle?: string | null;
  readonly seoDescription?: string | null;
  readonly categoryId?: string;
};

type Raw = {
  hsCode: string | null;
  countryOfOrigin: string | null;
  isHandmadeDeclaration: boolean | null;
  netWeightGrams: number | string | null;
  customsValueUsdMinor: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  categoryId: string;
};

function toAttributes(row: Raw): ProductAttributes {
  return {
    hsCode: row.hsCode,
    countryOfOrigin: row.countryOfOrigin,
    isHandmadeDeclaration: row.isHandmadeDeclaration,
    netWeightGrams:
      row.netWeightGrams === null
        ? null
        : typeof row.netWeightGrams === 'string'
          ? Number.parseInt(row.netWeightGrams, 10)
          : row.netWeightGrams,
    customsValueUsdMinor: row.customsValueUsdMinor,
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    categoryId: row.categoryId,
  };
}

const COLUMNS = sql`"hsCode", "countryOfOrigin", "isHandmadeDeclaration", "netWeightGrams", "customsValueUsdMinor"::text AS "customsValueUsdMinor", "seoTitle", "seoDescription", "categoryId"`;

/** Read the attribute columns of one live Product, or `null` (missing/soft-deleted). */
export async function readProductAttributes(
  tx: Tx,
  id: string,
): Promise<ProductAttributes | null> {
  const result = await tx.execute(sql`
    SELECT ${COLUMNS} FROM "Product" WHERE "id" = ${id} AND "deletedAt" IS NULL LIMIT 1
  `);
  const row = (result.rows as unknown as readonly Raw[])[0];
  return row === undefined ? null : toAttributes(row);
}

/**
 * Set the attribute columns on an already-locked Product row (see the header). Returns the row's
 * attributes as they now stand. `nothingToDo` short-circuits when the patch is empty.
 */
export async function updateProductAttributes(
  tx: Tx,
  input: { readonly id: string; readonly patch: ProductAttributesPatch },
): Promise<ProductAttributes | null> {
  const { patch } = input;
  const customs =
    patch.customsValueUsdMinor === undefined
      ? undefined
      : patch.customsValueUsdMinor === null
        ? null
        : patch.customsValueUsdMinor;

  const result = await tx.execute(sql`
    UPDATE "Product" SET
      "hsCode" = CASE WHEN ${patch.hsCode === undefined} THEN "hsCode" ELSE ${patch.hsCode ?? null} END,
      "countryOfOrigin" = CASE WHEN ${patch.countryOfOrigin === undefined} THEN "countryOfOrigin" ELSE ${patch.countryOfOrigin ?? null} END,
      "isHandmadeDeclaration" = CASE WHEN ${patch.isHandmadeDeclaration === undefined} THEN "isHandmadeDeclaration" ELSE ${patch.isHandmadeDeclaration ?? null} END,
      "netWeightGrams" = CASE WHEN ${patch.netWeightGrams === undefined} THEN "netWeightGrams" ELSE ${patch.netWeightGrams ?? null} END,
      "customsValueUsdMinor" = CASE WHEN ${customs === undefined} THEN "customsValueUsdMinor" ELSE CAST(${customs ?? null} AS bigint) END,
      "seoTitle" = CASE WHEN ${patch.seoTitle === undefined} THEN "seoTitle" ELSE ${patch.seoTitle ?? null} END,
      "seoDescription" = CASE WHEN ${patch.seoDescription === undefined} THEN "seoDescription" ELSE ${patch.seoDescription ?? null} END,
      "categoryId" = COALESCE(${patch.categoryId ?? null}, "categoryId"),
      "updatedAt" = now()
    WHERE "id" = ${input.id} AND "deletedAt" IS NULL
    RETURNING ${COLUMNS}
  `);
  const row = (result.rows as unknown as readonly Raw[])[0];
  return row === undefined ? null : toAttributes(row);
}

/** Does this patch carry any attribute field? (Empty ⇒ skip the extra statement.) */
export function hasAttributePatch(patch: ProductAttributesPatch): boolean {
  return (
    patch.hsCode !== undefined ||
    patch.countryOfOrigin !== undefined ||
    patch.isHandmadeDeclaration !== undefined ||
    patch.netWeightGrams !== undefined ||
    patch.customsValueUsdMinor !== undefined ||
    patch.seoTitle !== undefined ||
    patch.seoDescription !== undefined ||
    patch.categoryId !== undefined
  );
}
