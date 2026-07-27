import type {
  CatalogProduct,
  CatalogRepository,
  CatalogVariant,
  Category as CatalogCategory,
  CategoryNode,
  Currency,
  DimensionsMm,
  InventorySnapshot,
  Media as CatalogMedia,
  MediaOwnerType,
  Money,
  Piece as CatalogPiece,
  Redirect as CatalogRedirect,
  Tag as CatalogTag,
} from '@repo/core';
import { EditionNotFoundError, money, requiresUnderThreeWarning } from '@repo/core';
import { and, asc, count, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';

import { db } from '../client';
import {
  category,
  edition,
  inventoryItem,
  media,
  piece,
  product,
  productTag,
  productToySafety,
  productVariant,
  redirect,
  tag,
  variantPrice,
} from '../schema/index';

/**
 * The one implementation of `core/catalog`'s `CatalogRepository` port (phase 4d §2.2).
 * Reads only — there is not one write path in this file.
 *
 * The two rules every method obeys:
 *  - DM-04: every read of every table — joined tables included — filters
 *    `deletedAt IS NULL`. A soft-deleted Product is not a Product.
 *  - DM-01: a money amount leaves as `Money` from `core/money`, never a bare number.
 *    `priceMinor` arrives from Drizzle as a `bigint` (mode: 'bigint') and goes straight into
 *    `money(minor, currency)` — it never passes through `Number()`.
 */

type CatalogDb = typeof db;
type ProductRow = typeof product.$inferSelect;
/**
 * The two TSG-01 toy-safety facts, read from the 1:1 ProductToySafety table (phase 35a moved
 * them off Product). Null — or an absent row — both mean "not recorded yet" (canon §4.5).
 */
type ToySafetyFactsRow = {
  ageSuitabilityMonths: number | null;
  hasLoosePartsDeclaration: boolean | null;
};
type CategoryRow = typeof category.$inferSelect;
type VariantRow = typeof productVariant.$inferSelect;
type TagRow = typeof tag.$inferSelect;
type PieceRow = typeof piece.$inferSelect;
type MediaRow = typeof media.$inferSelect;
type RedirectRow = typeof redirect.$inferSelect;

/** `chk_category_depth` guarantees 1 or 2; the domain type narrows it, so prove it. */
function toDepth(depth: number): 1 | 2 {
  if (depth === 1 || depth === 2) return depth;
  throw new Error(`Category.depth must be 1 or 2 (chk_category_depth, canon §4.1); got ${depth}.`);
}

function toCategory(row: CategoryRow): CatalogCategory {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    parentId: row.parentId,
    depth: toDepth(row.depth),
    position: row.position,
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    heroMediaId: row.heroMediaId,
  };
}

function toTag(row: TagRow): CatalogTag {
  return {
    id: row.id,
    type: row.type,
    slug: row.slug,
    label: row.label,
    isDerived: row.isDerived,
  };
}

function toCatalogVariant(row: VariantRow): CatalogVariant {
  return {
    id: row.id,
    productId: row.productId,
    sku: row.sku,
    variantSlug: row.variantSlug,
    title: row.title,
    optionValuesJson: row.optionValuesJson,
    weightGrams: row.weightGrams,
    // The write path owns the {w,h,d} shape (canon §8.2 #2); a read repository trusts its
    // own database rather than re-validating every row on every render.
    dimensionsMmJson: row.dimensionsMmJson as DimensionsMm,
    gtin: row.gtin,
    position: row.position,
    isDefault: row.isDefault,
  };
}

function toCatalogProduct(
  row: ProductRow,
  productCategory: CatalogCategory,
  variants: readonly CatalogVariant[],
  tags: readonly CatalogTag[],
  toySafety: ToySafetyFactsRow | null,
): CatalogProduct {
  // TSG-01: the facts live on the 1:1 ProductToySafety table now (phase 35a). No row ⇒ both null.
  const ageSuitabilityMonths = toySafety?.ageSuitabilityMonths ?? null;
  const hasLoosePartsDeclaration = toySafety?.hasLoosePartsDeclaration ?? null;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle,
    descriptionHtml: row.descriptionHtml,
    storyHtml: row.storyHtml,
    availabilityType: row.availabilityType,
    category: productCategory,
    leadTimeDays: row.leadTimeDays,
    capacitySlotsPerMonth: row.capacitySlotsPerMonth,
    releaseDate: row.releaseDate,
    restockPolicy: row.restockPolicy,
    editionId: row.editionId,
    editionNumber: row.editionNumber,
    // numeric(5,1) hours arrive as a string; hours are not money, so Number() is legal here.
    hoursToMake: row.hoursToMake === null ? null : Number(row.hoursToMake),
    provenanceItemsJson: row.provenanceItemsJson,
    ageSuitabilityMonths,
    hasLoosePartsDeclaration,
    // TSG-03 (canon §4.5): derived, never a tag, never stored — decided in ONE place,
    // core/catalog/safety.ts (phase 10a §2.1: every later surface imports that function; a
    // second derivation would give a child-safety warning two sources of truth).
    requiresUnderThreeWarning: requiresUnderThreeWarning({
      ageSuitabilityMonths,
      hasLoosePartsDeclaration,
    }),
    hsCode: row.hsCode,
    countryOfOrigin: row.countryOfOrigin,
    materialsDeclaration: row.materialsDeclaration,
    isHandmadeDeclaration: row.isHandmadeDeclaration,
    netWeightGrams: row.netWeightGrams,
    // DM-01: the customs value is money — bigint minor units straight into Money, currency
    // pinned by the column's own name (customsValueUsdMinor). Null when unrecorded (35a: a
    // DRAFT has no customs yet); never fabricated to a zero.
    customsValueUsd:
      row.customsValueUsdMinor === null ? null : money(row.customsValueUsdMinor, 'USD'),
    siblingOfProductId: row.siblingOfProductId,
    isGiftable: row.isGiftable,
    isPersonalisable: row.isPersonalisable,
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    status: row.status,
    publishedAt: row.publishedAt,
    soldAt: row.soldAt,
    variants,
    tags,
  };
}

function toPiece(row: PieceRow): CatalogPiece {
  return {
    id: row.id,
    variantId: row.variantId,
    pieceCode: row.pieceCode,
    uniqueDimensionsMmJson: row.uniqueDimensionsMmJson as DimensionsMm,
    uniqueNotes: row.uniqueNotes,
    madeOn: row.madeOn,
    photographedOn: row.photographedOn,
    coaId: row.coaId,
    soldOrderLineId: row.soldOrderLineId,
  };
}

function toMedia(row: MediaRow): CatalogMedia {
  return {
    id: row.id,
    cloudinaryPublicId: row.cloudinaryPublicId,
    ownerType: row.ownerType,
    ownerId: row.ownerId,
    role: row.role,
    altText: row.altText,
    width: row.width,
    height: row.height,
    dominantHex: row.dominantHex,
    zoomAssetPublicId: row.zoomAssetPublicId,
    position: row.position,
    isVideo: row.isVideo,
    videoDurationSec: row.videoDurationSec,
  };
}

function toRedirect(row: RedirectRow): CatalogRedirect {
  return {
    id: row.id,
    fromPath: row.fromPath,
    toPath: row.toPath,
    statusCode: row.statusCode,
    reason: row.reason,
  };
}

export function createCatalogRepository(database: CatalogDb = db): CatalogRepository {
  /**
   * Q-1's graph load, batched so a 24-card PLP stays at 4 queries, never 24 (PRD §18.12,
   * "No N+1, ever"): one query each for the live categories, variants and tags of every
   * Product row given. Order in, order out.
   */
  async function hydrateProducts(rows: ProductRow[]): Promise<CatalogProduct[]> {
    if (rows.length === 0) return [];
    const productIds = rows.map((row) => row.id);
    const categoryIds = [...new Set(rows.map((row) => row.categoryId))];

    // DM-04, on the joined Category too.
    const categoryRows = await database
      .select()
      .from(category)
      .where(and(inArray(category.id, categoryIds), isNull(category.deletedAt)));

    // DM-04 on the variants; Q-1 reads them in position order.
    const variantRows = await database
      .select()
      .from(productVariant)
      .where(and(inArray(productVariant.productId, productIds), isNull(productVariant.deletedAt)))
      .orderBy(asc(productVariant.position), asc(productVariant.id));

    // DM-04 on the joined Tag rows (the join table itself has no deletedAt — PRD §20.4.3).
    const tagRows = await database
      .select({ productId: productTag.productId, tagRow: tag })
      .from(productTag)
      .innerJoin(tag, eq(productTag.tagId, tag.id))
      .where(and(inArray(productTag.productId, productIds), isNull(tag.deletedAt)))
      .orderBy(asc(tag.type), asc(tag.slug));

    // TSG-01 (phase 35a): the 1:1 toy-safety facts, batched like everything else (no N+1).
    // DM-04: a soft-deleted ProductToySafety row is not a record — the Product reads as
    // "not recorded yet".
    const toySafetyRows = await database
      .select({
        productId: productToySafety.productId,
        ageSuitabilityMonths: productToySafety.ageSuitabilityMonths,
        hasLoosePartsDeclaration: productToySafety.hasLoosePartsDeclaration,
      })
      .from(productToySafety)
      .where(
        and(inArray(productToySafety.productId, productIds), isNull(productToySafety.deletedAt)),
      );

    const categoriesById = new Map(categoryRows.map((row) => [row.id, toCategory(row)]));

    const toySafetyByProductId = new Map<string, ToySafetyFactsRow>(
      toySafetyRows.map((row) => [
        row.productId,
        {
          ageSuitabilityMonths: row.ageSuitabilityMonths,
          hasLoosePartsDeclaration: row.hasLoosePartsDeclaration,
        },
      ]),
    );

    const variantsByProductId = new Map<string, CatalogVariant[]>();
    for (const row of variantRows) {
      const list = variantsByProductId.get(row.productId) ?? [];
      list.push(toCatalogVariant(row));
      variantsByProductId.set(row.productId, list);
    }

    const tagsByProductId = new Map<string, CatalogTag[]>();
    for (const row of tagRows) {
      const list = tagsByProductId.get(row.productId) ?? [];
      list.push(toTag(row.tagRow));
      tagsByProductId.set(row.productId, list);
    }

    const products: CatalogProduct[] = [];
    for (const row of rows) {
      const productCategory = categoriesById.get(row.categoryId);
      if (productCategory === undefined) {
        // DM-04: the Product's one leaf Category is soft-deleted, so the graph has no legal
        // render. A later phase forbids deleting a Category with live members; until then
        // the honest read is "not visible", never a half-object.
        continue;
      }
      products.push(
        toCatalogProduct(
          row,
          productCategory,
          variantsByProductId.get(row.id) ?? [],
          tagsByProductId.get(row.id) ?? [],
          toySafetyByProductId.get(row.id) ?? null,
        ),
      );
    }
    return products;
  }

  return {
    // Q-1 — the PDP load, served by uq_product_slug.
    async getProductBySlug(slug: string): Promise<CatalogProduct | null> {
      const rows = await database
        .select()
        .from(product)
        .where(and(eq(product.slug, slug), isNull(product.deletedAt))) // DM-04
        .limit(1);
      const row = rows[0];
      if (row === undefined) return null;
      const hydrated = await hydrateProducts([row]);
      return hydrated[0] ?? null;
    },

    // Q-3 — the PLP, served by idx_product_status_published_at (the 4b partial index) and
    // idx_product_category_id_status_published_at. Sold sorts last (canon §5.2), then newest
    // published first.
    async listPublishedProductsByCategorySlug(input: {
      categorySlug: string;
      limit: number;
      offset: number;
    }): Promise<CatalogProduct[]> {
      const categoryRows = await database
        .select()
        .from(category)
        .where(and(eq(category.slug, input.categorySlug), isNull(category.deletedAt))) // DM-04
        .limit(1);
      const categoryRow = categoryRows[0];
      if (categoryRow === undefined) return [];

      const rows = await database
        .select()
        .from(product)
        .where(
          and(
            eq(product.categoryId, categoryRow.id),
            eq(product.status, 'PUBLISHED'),
            isNull(product.deletedAt), // DM-04
          ),
        )
        .orderBy(
          sql`(${product.soldAt} IS NOT NULL)`, // false < true: sold sorts last (canon §5.2)
          desc(product.publishedAt),
          asc(product.id),
        )
        .limit(input.limit)
        .offset(input.offset);

      return hydrateProducts(rows);
    },

    // Exactly two levels (canon §4.1): depth-1 in position order, each with its depth-2
    // children in position order, `children: []` on every leaf.
    async getCategoryTree(): Promise<CategoryNode[]> {
      const rows = await database
        .select()
        .from(category)
        .where(isNull(category.deletedAt)) // DM-04
        .orderBy(asc(category.depth), asc(category.position), asc(category.id));

      type MutableNode = {
        id: string;
        slug: string;
        title: string;
        depth: 1 | 2;
        position: number;
        children: CategoryNode[];
      };

      const roots: MutableNode[] = [];
      const rootsById = new Map<string, MutableNode>();
      for (const row of rows) {
        if (toDepth(row.depth) === 1) {
          const node: MutableNode = {
            id: row.id,
            slug: row.slug,
            title: row.title,
            depth: 1,
            position: row.position,
            children: [],
          };
          roots.push(node);
          rootsById.set(row.id, node);
          continue;
        }
        const parent = row.parentId === null ? undefined : rootsById.get(row.parentId);
        if (parent === undefined) {
          // DM-04: a leaf whose L1 is soft-deleted has no place in the tree.
          continue;
        }
        parent.children.push({
          id: row.id,
          slug: row.slug,
          title: row.title,
          depth: 2,
          position: row.position,
          children: [], // always [] at depth 2 (canon §4.1)
        });
      }
      return roots;
    },

    async listTags(): Promise<CatalogTag[]> {
      const rows = await database
        .select()
        .from(tag)
        .where(isNull(tag.deletedAt)) // DM-04
        .orderBy(asc(tag.type), asc(tag.slug));
      return rows.map(toTag);
    },

    // Q-6 (getCollectionBySlug) MOVED to db/repositories/collections.ts in phase 13a —
    // re-shaped for the page that consumes it ("one getCollectionBySlug, not two", 13a §2.1).

    // The price IS the row (DM-12). null ⇒ the caller raises CURRENCY_UNPRICED — a missing
    // currency is a business outcome here, not an exception.
    async getVariantPrice(variantId: string, currency: Currency): Promise<Money | null> {
      const rows = await database
        .select()
        .from(variantPrice)
        .where(
          and(
            eq(variantPrice.variantId, variantId),
            eq(variantPrice.currency, currency),
            isNull(variantPrice.deletedAt), // DM-04
          ),
        )
        .limit(1);
      const row = rows[0];
      if (row === undefined) return null;
      // DM-01: bigint straight into Money — never through Number().
      return money(row.priceMinor, currency);
    },

    // Q-2 — served by uq_inventory_item_variant_id.
    async getInventoryForVariant(variantId: string): Promise<InventorySnapshot | null> {
      const rows = await database
        .select()
        .from(inventoryItem)
        .where(and(eq(inventoryItem.variantId, variantId), isNull(inventoryItem.deletedAt))) // DM-04
        .limit(1);
      const row = rows[0];
      if (row === undefined) return null;
      return {
        quantity: row.quantity,
        reservedQuantity: row.reservedQuantity,
        // DM-07: computed here, never stored, never read from a column.
        availableQuantity: row.quantity - row.reservedQuantity,
        trackInventory: row.trackInventory,
      };
    },

    async getPieceByVariantId(variantId: string): Promise<CatalogPiece | null> {
      const rows = await database
        .select()
        .from(piece)
        .where(and(eq(piece.variantId, variantId), isNull(piece.deletedAt))) // DM-04
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : toPiece(row);
    },

    // Canon §8.2 #42: `available` = count of live member Products not in SOLD_ARCHIVED —
    // NOT editionSize minus sold. An edition of 12 with only 8 members created reports 8.
    async getEditionAvailability(
      editionId: string,
    ): Promise<{ editionSize: number; available: number }> {
      const editionRows = await database
        .select()
        .from(edition)
        .where(and(eq(edition.id, editionId), isNull(edition.deletedAt))) // DM-04
        .limit(1);
      const editionRow = editionRows[0];
      if (editionRow === undefined) throw new EditionNotFoundError(editionId);

      const countRows = await database
        .select({ available: count() })
        .from(product)
        .where(
          and(
            eq(product.editionId, editionId),
            ne(product.availabilityType, 'SOLD_ARCHIVED'),
            isNull(product.deletedAt), // DM-04: a soft-deleted member is not available
          ),
        );
      return { editionSize: editionRow.editionSize, available: countRows[0]?.available ?? 0 };
    },

    // The owner's gallery in position order, served by idx_media_owner_type_owner_id_position.
    async getMediaForOwner(ownerType: MediaOwnerType, ownerId: string): Promise<CatalogMedia[]> {
      const rows = await database
        .select()
        .from(media)
        .where(
          and(
            eq(media.ownerType, ownerType),
            eq(media.ownerId, ownerId),
            isNull(media.deletedAt), // DM-04
          ),
        )
        .orderBy(asc(media.position), asc(media.id));
      return rows.map(toMedia);
    },

    async getRedirectByFromPath(fromPath: string): Promise<CatalogRedirect | null> {
      const rows = await database
        .select()
        .from(redirect)
        .where(and(eq(redirect.fromPath, fromPath), isNull(redirect.deletedAt))) // DM-04
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : toRedirect(row);
    },
  };
}

/** The default instance, on the pooled client — these are request-path reads (canon §8). */
export const catalogRepository: CatalogRepository = createCatalogRepository();
