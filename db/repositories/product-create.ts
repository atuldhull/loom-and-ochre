import { newId } from '@repo/core';
import type { Tx } from '@repo/core/actions';
import { sql } from 'drizzle-orm';

import { nextHumanCode, type Tx as DbTx } from '../human-codes';

/**
 * db/repositories/product-create — the ONE transaction behind `product.create` (phase 35c §2.3,
 * ADM-004). Builds the whole starting graph for a DRAFT from the three-question start:
 *
 *   Product (always DRAFT) + its single hidden Default ProductVariant + InventoryItem
 *   + (ONE_OF_A_KIND only) a Piece with a system-issued pieceCode and quantity = 1.
 *
 * **NO price row** — 35a's `trg_variant_has_inr_price` DRAFT exemption is exactly what lets this
 * commit without one (SM-07: price never autosaves, no placeholder fabricated). **NO customs** —
 * 35a relaxed the six columns to NULL-able; the 35c publish gate is what makes them mandatory
 * before PUBLISH (ADM-058).
 *
 * Raw, readable SQL. Every identifier is double-quoted PascalCase/camelCase. Takes the caller's
 * transaction first and opens none of its own (canon §6 rule 8): the Product row and its
 * `AuditLog` row commit together or not at all.
 *
 * **The pieceCode is minted by `nextHumanCode` — the ONE sanctioned producer (DM-03).** It is
 * never re-implemented here. `nextHumanCode` reads the `humanCodePrefix` Setting and a Postgres
 * sequence via the drizzle transaction's query builder, which the framework-free `Tx` port does
 * not expose; the cast below is safe because the kernel always passes a real drizzle transaction,
 * and it is the localized alternative to forking a second code minter.
 */

/** Only the availability types a DRAFT can be created for from three answers (35c §2.3). */
export type CreatableAvailabilityType = 'ONE_OF_A_KIND' | 'LIMITED_STOCK';

/**
 * Legal `leadTimeDays` per creatable type (canon §5.1, `chk_product_lead_time`): 1–3 for both
 * stocked types. MADE_TO_ORDER (7–45 + capacity) and PRE_ORDER (releaseDate) need phase-36 fields
 * the three-question start cannot supply, so `product.create` refuses them before reaching here.
 */
const DEFAULT_LEAD_TIME_DAYS: Record<CreatableAvailabilityType, number> = {
  ONE_OF_A_KIND: 2,
  LIMITED_STOCK: 2,
};

/** Quantity the InventoryItem starts at. ONE_OF_A_KIND is exactly one (DM-08); a batch starts empty. */
const INITIAL_QUANTITY: Record<CreatableAvailabilityType, number> = {
  ONE_OF_A_KIND: 1,
  LIMITED_STOCK: 0,
};

export type CreateProductGraphInput = {
  readonly title: string;
  readonly availabilityType: CreatableAvailabilityType;
  readonly categoryId: string;
};

export type CreatedProduct = {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly availabilityType: CreatableAvailabilityType;
  readonly status: 'DRAFT';
  readonly variantId: string;
  readonly inventoryItemId: string;
  readonly pieceId: string | null;
  readonly pieceCode: string | null;
};

/** A URL-safe kebab slug from the title, with a short unique suffix (DRAFT slugs may collide). */
function draftSlug(title: string): string {
  const base = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  const suffix = newId().slice(0, 8);
  return base.length > 0 ? `${base}-${suffix}` : `untitled-${suffix}`;
}

/**
 * Build the DRAFT graph. The Category is validated as a leaf by `trg_product_category_is_leaf`
 * (0007) at COMMIT — a non-leaf categoryId is refused there, not silently accepted.
 */
export async function createProductGraph(
  tx: Tx,
  input: CreateProductGraphInput,
): Promise<CreatedProduct> {
  const productId = newId();
  const variantId = newId();
  const inventoryItemId = newId();
  const slug = draftSlug(input.title);
  const leadTimeDays = DEFAULT_LEAD_TIME_DAYS[input.availabilityType];

  await tx.execute(sql`
    INSERT INTO "Product" ("id", "slug", "title", "availabilityType", "categoryId", "leadTimeDays",
                           "status")
    VALUES (${productId}, ${slug}, ${input.title},
            CAST(${input.availabilityType} AS "availability_type"), ${input.categoryId},
            ${leadTimeDays}, 'DRAFT')
  `);

  // The single hidden Default variant. Weight and dimensions start at zero — "not recorded"; the
  // publish gate (conditions 8) refuses to publish until they are real, and the weight/dimensions
  // editor is a later phase. `sku` and `variantSlug` are globally/locally unique by construction.
  const sku = `SKU-${productId.slice(0, 8)}-${variantId.slice(0, 8)}`;
  await tx.execute(sql`
    INSERT INTO "ProductVariant" ("id", "productId", "sku", "variantSlug", "title", "weightGrams",
                                  "dimensionsMmJson", "position", "isDefault")
    VALUES (${variantId}, ${productId}, ${sku}, 'default', 'Default', 0,
            ${JSON.stringify({ w: 0, h: 0, d: 0 })}::jsonb, 1, true)
  `);

  await tx.execute(sql`
    INSERT INTO "InventoryItem" ("id", "variantId", "quantity", "reservedQuantity", "trackInventory")
    VALUES (${inventoryItemId}, ${variantId}, ${INITIAL_QUANTITY[input.availabilityType]}, 0, true)
  `);

  let pieceId: string | null = null;
  let pieceCode: string | null = null;
  if (input.availabilityType === 'ONE_OF_A_KIND') {
    pieceId = newId();
    // DM-03: the ONE sanctioned producer of a human code, run inside this transaction. See header.
    pieceCode = await nextHumanCode(tx as unknown as DbTx, 'PIECE');
    await tx.execute(sql`
      INSERT INTO "Piece" ("id", "variantId", "pieceCode", "uniqueDimensionsMmJson")
      VALUES (${pieceId}, ${variantId}, ${pieceCode}, ${JSON.stringify({ w: 0, h: 0, d: 0 })}::jsonb)
    `);
  }

  return {
    id: productId,
    slug,
    title: input.title,
    availabilityType: input.availabilityType,
    status: 'DRAFT',
    variantId,
    inventoryItemId,
    pieceId,
    pieceCode,
  };
}
