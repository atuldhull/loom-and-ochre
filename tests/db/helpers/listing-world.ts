import type { AvailabilityType, ListingQuery, ListingScope } from '@repo/core';
import { newId } from '@repo/core';
import { eq } from 'drizzle-orm';
import { dbUnpooled } from '@repo/db';
import type { Tx } from '@repo/db/human-codes';
import {
  category,
  inventoryItem,
  media,
  product,
  productTag,
  productToySafety,
  productVariant,
  variantPrice,
} from '@repo/db/schema';
import { SEED_TAGS, seedTagId } from '@repo/db/seed/data/tags';

/**
 * Phase 7B test harness — a self-contained catalogue "world" for the catalog-listing
 * integration tests, built INSIDE a rolled-back transaction (`inRollbackTx`) so it is
 * parallel-safe by construction: nothing is ever committed, nothing needs cleanup, and no
 * other test file can see it. The listing repository runs on the SAME transaction
 * (`createCatalogListingRepository(tx)` — the `Executor` seam), which is also exactly how
 * the phase file wants the AC 7 test-local `toys` rows proven.
 *
 * The 4c deferred CONSTRAINT TRIGGERs check at COMMIT, which never happens here — but every
 * world graph is built complete anyway (variant + INR price + inventory), except where a
 * test deliberately wants the broken shape (the CURRENCY_UNPRICED fixture).
 *
 * Tag references point at the SEEDED Tag rows (`seedTagId`) — the closed vocabulary is
 * global truth and the world only links to it.
 *
 * THE LOCK-ORDER RULE (a deadlock proven live, not theoretical): the seeded Tag rows are the
 * ONE resource a world shares with the seed script, which other test files re-run in their
 * `beforeAll` while worlds are open. The seed's Tag upsert takes FOR UPDATE tuple locks on
 * all 62 rows in `SEED_TAGS` array order (ON CONFLICT DO UPDATE locks the conflicting row
 * even when nothing changes); every ProductTag insert here takes an FK KEY SHARE lock on its
 * Tag row — and KEY SHARE conflicts with FOR UPDATE. Acquiring those KEY SHAREs one by one in
 * spec order deadlocked against a mid-sweep seed (postgres `deadlock detected`, seen in the
 * full parallel suite). So a world acquires ALL its Tag locks in ONE batched insert, ordered
 * by the tag's index in `SEED_TAGS` — the same global order the seed sweeps in. Two lockers
 * acquiring the only shared resource in the same order cannot form a cycle. Do not go back
 * to per-spec ProductTag inserts — and build at most ONE world per transaction (a second
 * batch in the same tx could acquire a lower-indexed Tag after a higher one).
 */

class Rollback extends Error {
  constructor() {
    super('listing-world rollback (deliberate)');
  }
}

/** Run `fn` in a transaction that ALWAYS rolls back; rethrows anything that is not our marker. */
export async function inRollbackTx(fn: (tx: Tx) => Promise<void>): Promise<void> {
  try {
    await dbUnpooled.transaction(async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

export type WorldTagRef = {
  readonly type: Parameters<typeof seedTagId>[0];
  readonly slug: string;
};

export type WorldProductSpec = {
  /** Unique within the world; the created slug is `${key}-${suffix}`. */
  readonly key: string;
  readonly availabilityType?: AvailabilityType;
  readonly status?: 'DRAFT' | 'SCHEDULED' | 'PUBLISHED' | 'ARCHIVED';
  readonly softDeleted?: boolean;
  /** Default-variant INR price (bigint minor, DM-01). */
  readonly priceMinor?: bigint;
  readonly compareAtPriceMinor?: bigint | null;
  /** Extra currency rows on the default variant, e.g. [['USD', 12500n]]. */
  readonly extraCurrencies?: readonly (readonly [string, bigint])[];
  /** A second (non-default) variant with its own INR price — the range-card shape. */
  readonly secondVariantPriceMinor?: bigint;
  /** When true the default variant gets NO price row at all (CURRENCY_UNPRICED fixture). */
  readonly unpriced?: boolean;
  readonly quantity?: number;
  readonly reservedQuantity?: number;
  readonly batchSize?: number | null;
  readonly pinnedPosition?: number | null;
  readonly featuredScore?: number;
  readonly publishedDaysAgo?: number;
  readonly dimensionsMm?: { readonly w: number; readonly h: number; readonly d: number };
  readonly tags?: readonly WorldTagRef[];
  readonly isGiftable?: boolean;
  // Phase 35a: the TSG-01 facts live on the 1:1 ProductToySafety table. Setting either creates
  // a row for this world Product (hasLoosePartsDeclaration is NOT NULL, defaulting to false).
  readonly ageSuitabilityMonths?: number | null;
  readonly hasLoosePartsDeclaration?: boolean;
  /**
   * 'A' (default) or 'B' — the world's two leaves under its one L1 — or 'C', the leaf
   * under the world's SECOND L1 (phase 10C: the same-L1 similarity constraint needs a
   * candidate that is qualifying in every way except its tradition).
   */
  readonly leaf?: 'A' | 'B' | 'C';
  /** Media rows: 2 (default, HERO + TEXTURE_MACRO), 1 (HERO only) or 0 (none — DRAFTs). */
  readonly mediaCount?: 0 | 1 | 2;
  readonly releaseDate?: string;
  /** Phase 10C: `Product.embedding` (length-768, L2-normalised). Omitted ⇒ NULL. */
  readonly embedding?: readonly number[];
  /** Phase 10C: sets `siblingOfProductId` to the world Product with this key (2nd pass). */
  readonly siblingOfKey?: string;
};

export type ListingWorld = {
  readonly suffix: string;
  readonly l1Id: string;
  readonly leafAId: string;
  readonly leafBId: string;
  /** The world's SECOND tradition (phase 10C) and its one leaf. */
  readonly l1BId: string;
  readonly leafCId: string;
  readonly productIdByKey: ReadonlyMap<string, string>;
  readonly slugOf: (key: string) => string;
};

const DAY_MS = 86_400_000;

const LEAD_TIME_BY_TYPE: Record<AvailabilityType, number> = {
  ONE_OF_A_KIND: 2,
  LIMITED_STOCK: 2,
  MADE_TO_ORDER: 21,
  PRE_ORDER: 0,
  SOLD_ARCHIVED: 2,
};

export async function makeListingWorld(
  tx: Tx,
  specs: readonly WorldProductSpec[],
  options?: { l1Slug?: string },
): Promise<ListingWorld> {
  const suffix = newId();
  const l1Id = newId();
  const leafAId = newId();
  const leafBId = newId();
  const l1BId = newId();
  const leafCId = newId();
  const l1Slug = options?.l1Slug ?? `world-tradition-${suffix}`;

  await tx.insert(category).values([
    { id: l1Id, slug: l1Slug, title: 'World Tradition', parentId: null, depth: 1, position: 0 },
    {
      id: leafAId,
      slug: `world-leaf-a-${suffix}`,
      title: 'World Leaf A',
      parentId: l1Id,
      depth: 2,
      position: 0,
    },
    {
      id: leafBId,
      slug: `world-leaf-b-${suffix}`,
      title: 'World Leaf B',
      parentId: l1Id,
      depth: 2,
      position: 1,
    },
    // The second tradition (phase 10C) — one L1, one leaf, in the same single statement.
    {
      id: l1BId,
      slug: `world-tradition-b-${suffix}`,
      title: 'World Tradition B',
      parentId: null,
      depth: 1,
      position: 1,
    },
    {
      id: leafCId,
      slug: `world-leaf-c-${suffix}`,
      title: 'World Leaf C',
      parentId: l1BId,
      depth: 2,
      position: 0,
    },
  ]);

  const productIdByKey = new Map<string, string>();
  const productTagRows: { productId: string; tagId: string; seedIndex: number }[] = [];
  let skuCounter = 0;

  for (const spec of specs) {
    const productId = newId();
    productIdByKey.set(spec.key, productId);
    const availabilityType = spec.availabilityType ?? 'ONE_OF_A_KIND';
    const status = spec.status ?? 'PUBLISHED';
    const publishedDaysAgo = spec.publishedDaysAgo ?? 10;
    const dims = spec.dimensionsMm ?? { w: 560, h: 760, d: 2 };
    skuCounter += 1;

    await tx.insert(product).values({
      id: productId,
      slug: `${spec.key}-${suffix}`,
      title: `World piece ${spec.key}`,
      availabilityType,
      categoryId: spec.leaf === 'C' ? leafCId : spec.leaf === 'B' ? leafBId : leafAId,
      leadTimeDays: LEAD_TIME_BY_TYPE[availabilityType],
      capacitySlotsPerMonth: availabilityType === 'MADE_TO_ORDER' ? 4 : null,
      releaseDate: spec.releaseDate ?? (availabilityType === 'PRE_ORDER' ? '2026-08-14' : null),
      status,
      publishedAt: status === 'PUBLISHED' ? new Date(Date.now() - publishedDaysAgo * DAY_MS) : null,
      soldAt: availabilityType === 'SOLD_ARCHIVED' ? new Date() : null,
      isGiftable: spec.isGiftable ?? true,
      hsCode: '97011090',
      countryOfOrigin: 'IN',
      materialsDeclaration: 'Natural pigments on handmade paper',
      isHandmadeDeclaration: true,
      netWeightGrams: 180,
      customsValueUsdMinor: 21500n,
      featuredScore: spec.featuredScore ?? 0,
      pinnedPosition: spec.pinnedPosition ?? null,
      batchSize: spec.batchSize ?? null,
      embedding: spec.embedding === undefined ? null : [...spec.embedding],
      deletedAt: spec.softDeleted === true ? new Date() : null,
      deleteReason: spec.softDeleted === true ? 'listing-world soft-delete fixture' : null,
    });

    // Phase 35a: the 1:1 toy-safety record (TSG-03's under-3 derivation reads it). Only when
    // a spec sets a fact — absent ⇒ the Product has no row and never passes ?under-3=true.
    if (spec.ageSuitabilityMonths !== undefined || spec.hasLoosePartsDeclaration !== undefined) {
      await tx.insert(productToySafety).values({
        productId,
        ageSuitabilityMonths: spec.ageSuitabilityMonths ?? null,
        hasLoosePartsDeclaration: spec.hasLoosePartsDeclaration ?? false,
      });
    }

    const variantId = newId();
    await tx.insert(productVariant).values({
      id: variantId,
      productId,
      sku: `WLD-${String(skuCounter)}-${suffix}`,
      variantSlug: 'default',
      title: 'Default',
      weightGrams: 180,
      dimensionsMmJson: dims,
      position: 0,
      isDefault: true,
    });

    if (spec.unpriced !== true) {
      await tx.insert(variantPrice).values({
        id: newId(),
        variantId,
        currency: 'INR',
        priceMinor: spec.priceMinor ?? 500000n,
        compareAtPriceMinor: spec.compareAtPriceMinor ?? null,
      });
      for (const [currency, minor] of spec.extraCurrencies ?? []) {
        await tx.insert(variantPrice).values({
          id: newId(),
          variantId,
          currency,
          priceMinor: minor,
        });
      }
    }

    if (spec.secondVariantPriceMinor !== undefined) {
      const secondVariantId = newId();
      await tx.insert(productVariant).values({
        id: secondVariantId,
        productId,
        sku: `WLD-${String(skuCounter)}B-${suffix}`,
        variantSlug: 'larger',
        title: 'Larger sheet',
        weightGrams: 360,
        dimensionsMmJson: { w: dims.w * 2, h: dims.h * 2, d: dims.d },
        position: 1,
        isDefault: false,
      });
      await tx.insert(variantPrice).values({
        id: newId(),
        variantId: secondVariantId,
        currency: 'INR',
        priceMinor: spec.secondVariantPriceMinor,
      });
    }

    if (availabilityType !== 'MADE_TO_ORDER') {
      await tx.insert(inventoryItem).values({
        id: newId(),
        variantId,
        quantity: spec.quantity ?? (availabilityType === 'SOLD_ARCHIVED' ? 0 : 1),
        reservedQuantity: spec.reservedQuantity ?? 0,
        location: 'STUDIO',
        trackInventory: true,
      });
    }

    const mediaCount = spec.mediaCount ?? 2;
    if (mediaCount >= 1) {
      await tx.insert(media).values({
        id: newId(),
        cloudinaryPublicId: `test/${spec.key}-${suffix}/hero`,
        ownerType: 'PRODUCT',
        ownerId: productId,
        role: 'HERO',
        altText: `The ${spec.key} test painting, photographed flat in north light.`,
        width: 1200,
        height: 900,
        position: 0,
        isVideo: false,
      });
    }
    if (mediaCount >= 2) {
      await tx.insert(media).values({
        id: newId(),
        cloudinaryPublicId: `test/${spec.key}-${suffix}/texture`,
        ownerType: 'PRODUCT',
        ownerId: productId,
        role: 'TEXTURE_MACRO',
        altText: `Close texture of the ${spec.key} test painting's brushwork.`,
        width: 1200,
        height: 900,
        position: 1,
        isVideo: false,
      });
    }

    for (const ref of spec.tags ?? []) {
      const seedIndex = SEED_TAGS.findIndex(
        (row) => row.type === ref.type && row.slug === ref.slug,
      );
      if (seedIndex === -1) {
        throw new Error(`listing-world: no seeded Tag ${ref.type}:${ref.slug} (closed vocabulary)`);
      }
      productTagRows.push({ productId, tagId: seedTagId(ref.type, ref.slug), seedIndex });
    }
  }

  // Phase 10C: sibling links are a SECOND pass — a sibling may be declared before its
  // target exists in the specs array (canonically the newer piece points at the older).
  for (const spec of specs) {
    if (spec.siblingOfKey === undefined) continue;
    const fromId = productIdByKey.get(spec.key);
    const toId = productIdByKey.get(spec.siblingOfKey);
    if (fromId === undefined || toId === undefined) {
      throw new Error(`listing-world: sibling key ${spec.siblingOfKey} is not in this world`);
    }
    await tx.update(product).set({ siblingOfProductId: toId }).where(eq(product.id, fromId));
  }

  if (productTagRows.length > 0) {
    // ONE batched insert, in SEED_TAGS order — the lock-order rule in the header. The FK
    // KEY SHARE locks are taken by after-row triggers in VALUES order, so sorting the rows
    // sorts the acquisition.
    productTagRows.sort((a, b) => a.seedIndex - b.seedIndex);
    await tx
      .insert(productTag)
      .values(productTagRows.map(({ productId, tagId }) => ({ productId, tagId })));
  }

  return {
    suffix,
    l1Id,
    leafAId,
    leafBId,
    l1BId,
    leafCId,
    productIdByKey,
    slugOf: (key: string) => `${key}-${suffix}`,
  };
}

/** A well-formed default query; override what the test cares about. */
export function listingQuery(
  scope: ListingScope,
  overrides?: Partial<Omit<ListingQuery, 'scope' | 'pageSize'>> & {
    facetValues?: Partial<Record<string, readonly string[]>>;
    priceMinMinor?: bigint | null;
    priceMaxMinor?: bigint | null;
  },
): ListingQuery {
  return {
    scope,
    facets: {
      values: overrides?.facetValues ?? {},
      priceMinMinor: overrides?.priceMinMinor ?? null,
      priceMaxMinor: overrides?.priceMaxMinor ?? null,
    },
    sort: overrides?.sort ?? 'featured',
    page: overrides?.page ?? 1,
    pageSize: 24,
    currency: overrides?.currency ?? 'INR',
  };
}
