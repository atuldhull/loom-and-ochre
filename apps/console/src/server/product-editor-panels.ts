import 'server-only';

import type { GateTag } from '@repo/core';
import { sql } from 'drizzle-orm';

import { consoleDatabase } from './database';

/**
 * The product editor's EXTRA read side for phase 35g's panels (Organisation, Customs, Toy safety,
 * Price, SEO, Publish). `loadProductEditor` (35f) already returns the gate `GateFailure[]`, the
 * status, slug, version and the copy fields; this module loads the FURTHER facts those six panels
 * render — the customs/SEO/category attributes, the toy-safety row, the default variant's shipping
 * facts + INR price (with its OWN optimistic version for phase 33's guard), the assigned Tags, and
 * the closed Category tree + Tag vocabulary the pickers read.
 *
 * All reads go through the pooled `consoleDatabase.db` (it satisfies the repositories' execute-only
 * `Tx`), exactly as `loadProductEditor` does — a read opens no transaction and writes no `AuditLog`
 * row. Raw, readable SQL, quoted PascalCase/camelCase, like `loadPublishGateInput`.
 */

export type CustomsFacts = {
  readonly hsCode: string | null;
  readonly countryOfOrigin: string | null;
  readonly isHandmadeDeclaration: boolean | null;
  readonly netWeightGrams: number | null;
  /** Decimal minor-unit string (USD), or null — money never crosses as a float/number (canon §6.1). */
  readonly customsValueUsdMinor: string | null;
  readonly materialsDeclaration: string | null;
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
  readonly categoryId: string;
};

export type ToySafetyFacts = {
  readonly ageSuitabilityMonths: number | null;
  readonly hasLoosePartsDeclaration: boolean;
  readonly fillMaterial: string | null;
  readonly eyeType: string | null;
  readonly notUnder3DeclinedReason: string | null;
  readonly certificationDecision: string | null;
  readonly certificateReference: string | null;
  readonly decisionReason: string | null;
};

export type DefaultVariantFacts = {
  readonly variantId: string;
  /** NOT NULL on the row; the gate refuses `<= 0`. There is no write path in this phase — flagged. */
  readonly weightGrams: number;
  readonly dimensionsMm: { readonly w: number; readonly h: number; readonly d: number };
  /** Decimal minor-unit string of the INR price, or `null` when the currency is unpriced. */
  readonly inrPriceMinor: string | null;
  /** The INR `VariantPrice.version` — the `expectedVersion` phase 33's `updatePrice` is checked on. */
  readonly inrPriceVersion: number | null;
  /** Decimal minor-unit string of the USD price (what US buyers see), or `null` when unpriced. */
  readonly usdPriceMinor: string | null;
};

/** One row of the closed, seeded Category tree (max depth 2). */
export type CategoryTreeNode = {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly parentId: string | null;
  readonly depth: number;
  readonly position: number;
};

/** One row of the closed Tag vocabulary. `isDerived` marks `price-band` / `availability-type`. */
export type TagVocabularyEntry = {
  readonly type: string;
  readonly slug: string;
  readonly label: string;
  readonly isDerived: boolean;
};

export type ProductPanelData = {
  readonly customs: CustomsFacts;
  readonly toySafety: ToySafetyFacts | null;
  readonly defaultVariant: DefaultVariantFacts | null;
  readonly assignedTags: readonly GateTag[];
  readonly categoryTree: readonly CategoryTreeNode[];
  readonly tagVocabulary: readonly TagVocabularyEntry[];
};

function toInt(value: number | string | null): number | null {
  if (value === null) return null;
  return typeof value === 'string' ? Number.parseInt(value, 10) : value;
}

/**
 * Load the extra panel facts, or `null` when the Product does not exist / is soft-deleted (DM-04).
 * Called from the page AFTER `loadProductEditor` has already confirmed the Product resolves.
 */
export async function loadProductPanelData(productId: string): Promise<ProductPanelData | null> {
  const db = consoleDatabase.db;

  const productResult = await db.execute(sql`
    SELECT "hsCode", "countryOfOrigin", "isHandmadeDeclaration", "netWeightGrams",
           "customsValueUsdMinor"::text AS "customsValueUsdMinor", "materialsDeclaration",
           "seoTitle", "seoDescription", "categoryId"
    FROM "Product"
    WHERE "id" = ${productId} AND "deletedAt" IS NULL
    LIMIT 1
  `);
  const product = (productResult.rows as unknown as readonly {
    hsCode: string | null;
    countryOfOrigin: string | null;
    isHandmadeDeclaration: boolean | null;
    netWeightGrams: number | string | null;
    customsValueUsdMinor: string | null;
    materialsDeclaration: string | null;
    seoTitle: string | null;
    seoDescription: string | null;
    categoryId: string;
  }[])[0];
  if (product === undefined) return null;

  const customs: CustomsFacts = {
    hsCode: product.hsCode,
    countryOfOrigin: product.countryOfOrigin,
    isHandmadeDeclaration: product.isHandmadeDeclaration,
    netWeightGrams: toInt(product.netWeightGrams),
    customsValueUsdMinor: product.customsValueUsdMinor,
    materialsDeclaration: product.materialsDeclaration,
    seoTitle: product.seoTitle,
    seoDescription: product.seoDescription,
    categoryId: product.categoryId,
  };

  // The default variant + its INR price row (with the price's own version, for phase 33's guard).
  const variantResult = await db.execute(sql`
    SELECT "id", "weightGrams", "dimensionsMmJson"
    FROM "ProductVariant"
    WHERE "productId" = ${productId} AND "isDefault" = true AND "deletedAt" IS NULL
    LIMIT 1
  `);
  const variant = (variantResult.rows as unknown as readonly {
    id: string;
    weightGrams: number | string;
    dimensionsMmJson: { w?: number; h?: number; d?: number } | null;
  }[])[0];

  let defaultVariant: DefaultVariantFacts | null = null;
  if (variant !== undefined) {
    const priceResult = await db.execute(sql`
      SELECT "priceMinor"::text AS "priceMinor", "version"
      FROM "VariantPrice"
      WHERE "variantId" = ${variant.id} AND "currency" = 'INR' AND "deletedAt" IS NULL
      LIMIT 1
    `);
    const price = (priceResult.rows as unknown as readonly {
      priceMinor: string;
      version: number | string;
    }[])[0];
    const usdResult = await db.execute(sql`
      SELECT "priceMinor"::text AS "priceMinor"
      FROM "VariantPrice"
      WHERE "variantId" = ${variant.id} AND "currency" = 'USD' AND "deletedAt" IS NULL
      LIMIT 1
    `);
    const usd = (usdResult.rows as unknown as readonly { priceMinor: string }[])[0];
    const dims = variant.dimensionsMmJson;
    defaultVariant = {
      variantId: variant.id,
      weightGrams: toInt(variant.weightGrams) ?? 0,
      dimensionsMm:
        dims === null || dims === undefined
          ? { w: 0, h: 0, d: 0 }
          : { w: dims.w ?? 0, h: dims.h ?? 0, d: dims.d ?? 0 },
      inrPriceMinor: price === undefined ? null : price.priceMinor,
      inrPriceVersion: price === undefined ? null : (toInt(price.version) ?? 0),
      usdPriceMinor: usd === undefined ? null : usd.priceMinor,
    };
  }

  const toyResult = await db.execute(sql`
    SELECT "ageSuitabilityMonths", "hasLoosePartsDeclaration", "fillMaterial", "eyeType",
           "notUnder3DeclinedReason", "certificationDecision", "certificateReference",
           "decisionReason"
    FROM "ProductToySafety"
    WHERE "productId" = ${productId} AND "deletedAt" IS NULL
    LIMIT 1
  `);
  const toyRow = (toyResult.rows as unknown as readonly {
    ageSuitabilityMonths: number | string | null;
    hasLoosePartsDeclaration: boolean;
    fillMaterial: string | null;
    eyeType: string | null;
    notUnder3DeclinedReason: string | null;
    certificationDecision: string | null;
    certificateReference: string | null;
    decisionReason: string | null;
  }[])[0];
  const toySafety: ToySafetyFacts | null =
    toyRow === undefined
      ? null
      : {
          ageSuitabilityMonths: toInt(toyRow.ageSuitabilityMonths),
          hasLoosePartsDeclaration: toyRow.hasLoosePartsDeclaration === true,
          fillMaterial: toyRow.fillMaterial,
          eyeType: toyRow.eyeType,
          notUnder3DeclinedReason: toyRow.notUnder3DeclinedReason,
          certificationDecision: toyRow.certificationDecision,
          certificateReference: toyRow.certificateReference,
          decisionReason: toyRow.decisionReason,
        };

  const tagResult = await db.execute(sql`
    SELECT t."type" AS "type", t."slug" AS "slug"
    FROM "ProductTag" pt
    JOIN "Tag" t ON t."id" = pt."tagId"
    WHERE pt."productId" = ${productId} AND t."deletedAt" IS NULL
  `);
  const assignedTags = (tagResult.rows as unknown as readonly { type: string; slug: string }[]).map(
    (t) => ({ type: t.type as GateTag['type'], slug: t.slug }),
  );

  const categoryResult = await db.execute(sql`
    SELECT "id", "slug", "title", "parentId", "depth", "position"
    FROM "Category"
    WHERE "deletedAt" IS NULL
    ORDER BY "depth" ASC, "position" ASC, "id" ASC
  `);
  const categoryTree = (categoryResult.rows as unknown as readonly {
    id: string;
    slug: string;
    title: string;
    parentId: string | null;
    depth: number | string;
    position: number | string;
  }[]).map((c) => ({
    id: c.id,
    slug: c.slug,
    title: c.title,
    parentId: c.parentId,
    depth: toInt(c.depth) ?? 0,
    position: toInt(c.position) ?? 0,
  }));

  const tagResultAll = await db.execute(sql`
    SELECT "type", "slug", "label", "isDerived"
    FROM "Tag"
    WHERE "deletedAt" IS NULL
    ORDER BY "type" ASC, "label" ASC
  `);
  const tagVocabulary = (tagResultAll.rows as unknown as readonly {
    type: string;
    slug: string;
    label: string;
    isDerived: boolean;
  }[]).map((t) => ({ type: t.type, slug: t.slug, label: t.label, isDerived: t.isDerived === true }));

  return { customs, toySafety, defaultVariant, assignedTags, categoryTree, tagVocabulary };
}
