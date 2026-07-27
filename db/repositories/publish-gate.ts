import type { Tx } from '@repo/core/actions';
import type {
  AvailabilityType,
  MediaRole,
  PublishGateInput,
  TagType,
} from '@repo/core';
import { sql } from 'drizzle-orm';

/**
 * db/repositories/publish-gate — assembles the framework-free `PublishGateInput` from freshly
 * loaded DB state (phase 35c §2.3). `product.publish` calls this INSIDE its transaction and hands
 * the result to `evaluatePublishGate`, so the gate always judges what is actually in the database
 * right now — never a client-supplied snapshot, never a cached one.
 *
 * Raw, readable SQL. Takes the caller's transaction first (canon §6 rule 8). `bigint` columns
 * arrive as decimal strings through this driver and are parsed to `bigint` here (money is never a
 * float — canon §6 rule 1).
 */

/** The reserved L1 Category slug for the (dormant, AMENDMENT-02) toys tree. */
const TOYS_L1_SLUG = 'toys';

export type PublishGateFacts = {
  readonly gateInput: PublishGateInput;
  readonly status: string;
  readonly version: number;
  readonly slug: string;
};

type ProductRow = {
  slug: string;
  title: string;
  descriptionHtml: string | null;
  storyHtml: string | null;
  availabilityType: AvailabilityType;
  categoryId: string;
  leadTimeDays: number | string | null;
  capacitySlotsPerMonth: number | string | null;
  releaseDate: string | null;
  hsCode: string | null;
  countryOfOrigin: string | null;
  materialsDeclaration: string | null;
  isHandmadeDeclaration: boolean | null;
  netWeightGrams: number | string | null;
  customsValueUsdMinor: string | null;
  status: string;
  version: number | string;
};

function toInt(value: number | string | null): number | null {
  if (value === null) return null;
  return typeof value === 'string' ? Number.parseInt(value, 10) : value;
}

/**
 * Read every fact the publish gate needs, or `null` when the Product does not exist or is
 * soft-deleted (DM-04: a soft-deleted row is not a row).
 */
export async function loadPublishGateInput(
  tx: Tx,
  productId: string,
): Promise<PublishGateFacts | null> {
  const productResult = await tx.execute(sql`
    SELECT "slug", "title", "descriptionHtml", "storyHtml", "availabilityType", "categoryId",
           "leadTimeDays", "capacitySlotsPerMonth", "releaseDate"::text AS "releaseDate",
           "hsCode", "countryOfOrigin", "materialsDeclaration", "isHandmadeDeclaration",
           "netWeightGrams", "customsValueUsdMinor"::text AS "customsValueUsdMinor",
           "status", "version"
    FROM "Product"
    WHERE "id" = ${productId} AND "deletedAt" IS NULL
    LIMIT 1
  `);
  const product = (productResult.rows as unknown as readonly ProductRow[])[0];
  if (product === undefined) return null;

  // Category depth + the L1 parent slug (toys detection). A leaf is depth 2 under the `toys` L1.
  const categoryResult = await tx.execute(sql`
    SELECT c."depth" AS "depth", c."slug" AS "slug", p."slug" AS "parentSlug"
    FROM "Category" c
    LEFT JOIN "Category" p ON p."id" = c."parentId"
    WHERE c."id" = ${product.categoryId} AND c."deletedAt" IS NULL
    LIMIT 1
  `);
  const category = (categoryResult.rows as unknown as readonly {
    depth: number | string;
    slug: string;
    parentSlug: string | null;
  }[])[0];
  const categoryDepth = category === undefined ? 0 : (toInt(category.depth) ?? 0);
  const isToysLeaf =
    category !== undefined &&
    (category.parentSlug === TOYS_L1_SLUG || category.slug === TOYS_L1_SLUG);

  // The default variant + its INR price + its Piece.
  const variantResult = await tx.execute(sql`
    SELECT "id", "weightGrams", "dimensionsMmJson"
    FROM "ProductVariant"
    WHERE "productId" = ${productId} AND "isDefault" = true AND "deletedAt" IS NULL
    LIMIT 1
  `);
  const variant = (variantResult.rows as unknown as readonly {
    id: string;
    weightGrams: number | string | null;
    dimensionsMmJson: { w?: number; h?: number; d?: number } | null;
  }[])[0];

  let defaultVariant: PublishGateInput['defaultVariant'] = null;
  let hasPieceWithCode = false;
  let quantity: number | null = null;
  if (variant !== undefined) {
    const priceResult = await tx.execute(sql`
      SELECT "priceMinor"::text AS "priceMinor"
      FROM "VariantPrice"
      WHERE "variantId" = ${variant.id} AND "currency" = 'INR' AND "deletedAt" IS NULL
      LIMIT 1
    `);
    const priceRow = (priceResult.rows as unknown as readonly { priceMinor: string }[])[0];
    const dims = variant.dimensionsMmJson;
    defaultVariant = {
      weightGrams: toInt(variant.weightGrams),
      dimensionsMm:
        dims === null || dims === undefined
          ? null
          : { w: dims.w ?? 0, h: dims.h ?? 0, d: dims.d ?? 0 },
      inrPriceMinor: priceRow === undefined ? null : BigInt(priceRow.priceMinor),
    };

    const pieceResult = await tx.execute(sql`
      SELECT "pieceCode"
      FROM "Piece"
      WHERE "variantId" = ${variant.id} AND "deletedAt" IS NULL AND length(trim("pieceCode")) > 0
      LIMIT 1
    `);
    hasPieceWithCode = pieceResult.rows.length > 0;

    const inventoryResult = await tx.execute(sql`
      SELECT "quantity" FROM "InventoryItem"
      WHERE "variantId" = ${variant.id} AND "deletedAt" IS NULL
      LIMIT 1
    `);
    const inv = (inventoryResult.rows as unknown as readonly { quantity: number | string }[])[0];
    quantity = inv === undefined ? null : toInt(inv.quantity);
  }

  // Tags (typed, closed vocabulary).
  const tagResult = await tx.execute(sql`
    SELECT t."type" AS "type", t."slug" AS "slug"
    FROM "ProductTag" pt
    JOIN "Tag" t ON t."id" = pt."tagId"
    WHERE pt."productId" = ${productId} AND t."deletedAt" IS NULL
  `);
  const tags = (tagResult.rows as unknown as readonly { type: TagType; slug: string }[]).map(
    (t) => ({ type: t.type, slug: t.slug }),
  );

  // Media, in gallery position order.
  const mediaResult = await tx.execute(sql`
    SELECT "id", "role", "altText", "cloudinaryPublicId", "originalFilename", "position"
    FROM "Media"
    WHERE "ownerType" = 'PRODUCT' AND "ownerId" = ${productId} AND "deletedAt" IS NULL
    ORDER BY "position" ASC
  `);
  const media = (mediaResult.rows as unknown as readonly {
    id: string;
    role: MediaRole;
    altText: string;
    cloudinaryPublicId: string | null;
    originalFilename: string | null;
    position: number | string;
  }[]).map((m) => ({
    id: m.id,
    role: m.role,
    altText: m.altText,
    cloudinaryPublicId: m.cloudinaryPublicId,
    originalFilename: m.originalFilename,
    position: toInt(m.position) ?? 0,
  }));

  // MediaUpload rows still in flight (append-only table — no soft-delete).
  const pendingResult = await tx.execute(sql`
    SELECT count(*)::int AS "n"
    FROM "MediaUpload"
    WHERE "productId" = ${productId} AND "status" IN ('PENDING', 'UPLOADING', 'FAILED')
  `);
  const pendingMediaUploadCount = (pendingResult.rows[0] as { n: number }).n;

  // ProductToySafety — ABSENT (null) when there is no row (toy conditions then fail, never default).
  const toyResult = await tx.execute(sql`
    SELECT "ageSuitabilityMonths", "hasLoosePartsDeclaration", "fillMaterial", "eyeType",
           "notUnder3DeclinedReason", "certificationDecision"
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
  }[])[0];
  const toySafety: PublishGateInput['toySafety'] =
    toyRow === undefined
      ? null
      : {
          ageSuitabilityMonths: toInt(toyRow.ageSuitabilityMonths),
          hasLoosePartsDeclaration: toyRow.hasLoosePartsDeclaration === true,
          fillMaterial: toyRow.fillMaterial,
          eyeType: toyRow.eyeType,
          notUnder3DeclinedReason: toyRow.notUnder3DeclinedReason,
          certificationDecision: toyRow.certificationDecision,
        };

  const gateInput: PublishGateInput = {
    title: product.title,
    descriptionHtml: product.descriptionHtml,
    storyHtml: product.storyHtml,
    availabilityType: product.availabilityType,
    categoryDepth,
    isToysLeaf,
    hsCode: product.hsCode,
    countryOfOrigin: product.countryOfOrigin,
    materialsDeclaration: product.materialsDeclaration,
    isHandmadeDeclaration: product.isHandmadeDeclaration,
    netWeightGrams: toInt(product.netWeightGrams),
    customsValueUsdMinor:
      product.customsValueUsdMinor === null ? null : BigInt(product.customsValueUsdMinor),
    defaultVariant,
    leadTimeDays: toInt(product.leadTimeDays),
    capacitySlotsPerMonth: toInt(product.capacitySlotsPerMonth),
    releaseDate: product.releaseDate,
    quantity,
    hasPieceWithCode,
    tags,
    media,
    pendingMediaUploadCount,
    toySafety,
  };

  return {
    gateInput,
    status: product.status,
    version: toInt(product.version) ?? 0,
    slug: product.slug,
  };
}
