import { istEpochDay, newId } from '@repo/core';
import type { PdpRepository, TransitEstimator } from '@repo/core';
import { dbUnpooled, pools } from '@repo/db';
import { sql } from 'drizzle-orm';
import { catalogRepository } from '@repo/db/repositories/catalog';
import { createPdpRepository, pdpRepository } from '@repo/db/repositories/pdp-repo';
import { isoMonthOfEpochDay, isoWeekOfEpochDay } from '@repo/db/seed/data/capacity';
import { seedEditionId } from '@repo/db/seed/data/products';
import {
  capacityBooking,
  category,
  inventoryItem,
  piece,
  product,
  productVariant,
  variantPrice,
} from '@repo/db/schema';
import { afterAll, describe, expect, it } from 'vitest';

import { inRollbackTx } from './helpers/listing-world';

/**
 * Phase 9a §6 — `getPdpView` against a REAL Postgres (no mocked DB). The §2.3 contract:
 * ONE round trip; five surfaces (badge, sub-line, CTA, delivery promise, schemaAvailability)
 * from one snapshot that flip TOGETHER; DM-04 soft-delete filtering on every join; DM-12
 * CURRENCY_UNPRICED; FR-PDP-014 variant fallback; the 0019 uniqueness; and
 * MTO_HORIZON_EXHAUSTED thrown, never guessed.
 *
 * World graphs are built with raw inserts INSIDE a rolled-back transaction and the
 * repository is bound to the SAME tx via the Executor seam (the 7B harness posture) — the
 * deferred 0007 constraint triggers never fire on rollback, which is what makes the
 * unpriced fixture representable.
 */

type Tx = Parameters<Parameters<typeof dbUnpooled.transaction>[0]>[0];

const TODAY = new Date('2026-07-10T06:30:00.000Z'); // an IST Friday
const IN = 'IN';

const staticTransit: TransitEstimator = {
  estimateTransit: (country) => (country === 'IN' ? { minDays: 3, maxDays: 7 } : null),
};

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

type WorldVariant = {
  variantSlug: string;
  priceMinor: bigint | null; // null ⇒ NO INR row (the CURRENCY_UNPRICED fixture)
  quantity: number;
  reservedQuantity?: number;
  isDefault?: boolean;
  softDeleted?: boolean;
  withPiece?: boolean;
};

type World = {
  productId: string;
  slug: string;
  variantIds: Map<string, string>;
};

async function makeWorld(
  tx: Tx,
  spec: {
    availabilityType?:
      'ONE_OF_A_KIND' | 'LIMITED_STOCK' | 'MADE_TO_ORDER' | 'SOLD_ARCHIVED' | 'PRE_ORDER';
    status?: 'DRAFT' | 'PUBLISHED';
    leadTimeDays?: number;
    leadTimeWhy?: string | null;
    capacitySlotsPerMonth?: number | null;
    releaseDate?: string | null;
    soldAt?: Date | null;
    batchSize?: number | null;
    variants: WorldVariant[];
    openBookingMonths?: string[]; // isoMonth strings, one open booking each
  },
): Promise<World> {
  const suffix = newId();
  const availabilityType = spec.availabilityType ?? 'LIMITED_STOCK';
  const l1Id = newId();
  const leafId = newId();
  const productId = newId();
  const slug = `pdp-world-${suffix}`;

  await tx.insert(category).values([
    { id: l1Id, slug: `pdp-l1-${suffix}`, title: 'PDP L1', parentId: null, depth: 1, position: 1 },
    {
      id: leafId,
      slug: `pdp-leaf-${suffix}`,
      title: 'PDP Leaf',
      parentId: l1Id,
      depth: 2,
      position: 1,
    },
  ]);
  await tx.insert(product).values({
    id: productId,
    slug,
    title: `PDP World ${suffix}`,
    availabilityType,
    categoryId: leafId,
    leadTimeDays:
      spec.leadTimeDays ??
      (availabilityType === 'MADE_TO_ORDER' ? 14 : availabilityType === 'PRE_ORDER' ? 0 : 2),
    leadTimeWhy: spec.leadTimeWhy ?? null,
    capacitySlotsPerMonth:
      spec.capacitySlotsPerMonth ?? (availabilityType === 'MADE_TO_ORDER' ? 4 : null),
    releaseDate: spec.releaseDate ?? (availabilityType === 'PRE_ORDER' ? '2026-08-14' : null),
    soldAt: spec.soldAt ?? null,
    batchSize: spec.batchSize ?? null,
    status: spec.status ?? 'PUBLISHED',
    publishedAt: (spec.status ?? 'PUBLISHED') === 'PUBLISHED' ? new Date() : null,
    hsCode: '9701',
    countryOfOrigin: 'IN',
    materialsDeclaration: 'Natural pigments on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 500,
    customsValueUsdMinor: 10000n,
  });

  const variantIds = new Map<string, string>();
  let position = 0;
  for (const variant of spec.variants) {
    const variantId = newId();
    variantIds.set(variant.variantSlug, variantId);
    await tx.insert(productVariant).values({
      id: variantId,
      productId,
      sku: `PDP-${suffix.slice(0, 8)}-${String(position)}`,
      variantSlug: variant.variantSlug,
      title: variant.variantSlug,
      weightGrams: 100,
      dimensionsMmJson: { w: 300, h: 400, d: 2 },
      position,
      isDefault: variant.isDefault ?? position === 0,
      deletedAt: variant.softDeleted === true ? new Date() : null,
    });
    if (variant.priceMinor !== null) {
      await tx.insert(variantPrice).values({
        id: newId(),
        variantId,
        currency: 'INR',
        priceMinor: variant.priceMinor,
      });
    }
    if (availabilityType !== 'MADE_TO_ORDER') {
      await tx.insert(inventoryItem).values({
        id: newId(),
        variantId,
        quantity: variant.quantity,
        reservedQuantity: variant.reservedQuantity ?? 0,
      });
    }
    if (variant.withPiece === true) {
      await tx.insert(piece).values({
        id: newId(),
        variantId,
        pieceCode: `LO-P-TEST-${suffix.slice(0, 8)}`,
        uniqueDimensionsMmJson: { w: 300, h: 400, d: 2 },
        uniqueNotes: 'A pale wash at the top edge where the paper cockled.',
      });
    }
    position += 1;
  }

  for (const isoMonth of spec.openBookingMonths ?? []) {
    await tx.insert(capacityBooking).values({
      id: newId(),
      orderLineId: null,
      productId,
      isoWeek: isoWeekOfEpochDay(istEpochDay(TODAY)),
      isoMonth,
      source: 'ORDER',
      releasedAt: null,
    });
  }

  return { productId, slug, variantIds };
}

/** The repo on the SAME tx, with a query counter for the AC 9 single-round-trip pin. */
function repoOn(tx: Tx): { repo: PdpRepository; queryCount: () => number } {
  let count = 0;
  const counting: Pick<Tx, 'execute'> = {
    // The cast keeps Tx's generic execute signature over the counting wrapper.
    execute: (query: Parameters<Tx['execute']>[0]) => {
      count += 1;
      return tx.execute(query);
    },
  };
  return { repo: createPdpRepository(counting, staticTransit), queryCount: () => count };
}

describe('getPdpView — one read, five surfaces (AC 9, §7-local FR-PDP-007)', () => {
  it('given a LIMITED_STOCK graph, when read, then ONE round trip returns badge, sub-line, CTA, promise and schemaAvailability together', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeWorld(tx, {
        batchSize: 12,
        variants: [{ variantSlug: 'print', priceMinor: 450000n, quantity: 4 }],
      });
      const { repo, queryCount } = repoOn(tx);
      const view = await repo.getPdpView(world.slug, undefined, TODAY, IN);

      expect(queryCount()).toBe(1); // THE pin: a single statement, a single round trip
      expect(view).not.toBeNull();
      if (view === null) return;
      expect(view.availability.badge).toBe('Small batch · 4 of 12 remaining');
      // D1 (phase 14g): M1 is enquiry-only, so the projection's CTA is `ENQUIRE` in every state.
      // The badge, promise and schema value below are what this case is really pinning.
      expect(view.availability.cta.kind).toBe('ENQUIRE');
      expect(view.availability.schemaAvailability).toBe('https://schema.org/InStock');
      expect(view.deliveryPromise.kind).toBe('SHIPS_BY');
      expect(view.selectedVariant?.variantSlug).toBe('print');
      expect(view.selectedVariant?.price).toEqual({ minor: 450000n, currency: 'INR' });
    });
  });

  it('given a Piece flipped to SOLD_ARCHIVED between two reads, when re-read, then ALL FIVE surfaces flip together — never One of one beside a SoldOut (AC 9)', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeWorld(tx, {
        availabilityType: 'ONE_OF_A_KIND',
        variants: [{ variantSlug: 'default', priceMinor: 840000n, quantity: 1, withPiece: true }],
      });
      const { repo } = repoOn(tx);

      const before = await repo.getPdpView(world.slug, undefined, TODAY, IN);
      expect(before?.availability.badge).toBe('One of one');
      expect(before?.availability.isPurchasable).toBe(true);
      expect(before?.deliveryPromise.kind).toBe('SHIPS_BY');
      expect(before?.pieceCode).toContain('LO-P-TEST-');

      // The sale, as the order transaction would leave the graph (T1 + quantity 0 + soldAt).
      await tx.execute(
        sql`
          UPDATE "Product" SET "availabilityType" = 'SOLD_ARCHIVED',
                               "soldAt" = '2026-03-15T10:00:00Z'
          WHERE "id" = ${world.productId}`,
      );
      await tx.execute(
        sql`
          UPDATE "InventoryItem" SET "quantity" = 0
          WHERE "variantId" = ${world.variantIds.get('default') ?? ''}`,
      );

      const after = await repo.getPdpView(world.slug, undefined, TODAY, IN);
      expect(after?.availability.badge).toBe('Sold');
      expect(after?.availability.badgeTone).toBe('SOLD');
      expect(after?.availability.subLine).toBe('This one found a home in March 2026.');
      expect(after?.availability.cta.kind).toBe('ENQUIRE'); // D1 — no commission flow in M1
      expect(after?.availability.isPurchasable).toBe(false);
      expect(after?.availability.schemaAvailability).toBe('https://schema.org/SoldOut');
      expect(after?.deliveryPromise).toEqual({ kind: 'NONE' });
    });
  });

  it('given DRAFT / soft-deleted / nonexistent Products, when read, then null every time (the 404 rule)', async () => {
    await inRollbackTx(async (tx) => {
      const draft = await makeWorld(tx, {
        status: 'DRAFT',
        variants: [{ variantSlug: 'print', priceMinor: 450000n, quantity: 4 }],
      });
      const { repo } = repoOn(tx);
      expect(await repo.getPdpView(draft.slug, undefined, TODAY, IN)).toBeNull();
      expect(await repo.getPdpView(`missing-${newId()}`, undefined, TODAY, IN)).toBeNull();

      await tx.execute(
        sql`
          UPDATE "Product" SET "status" = 'PUBLISHED', "deletedAt" = now()
          WHERE "id" = ${draft.productId}`,
      );
      expect(await repo.getPdpView(draft.slug, undefined, TODAY, IN)).toBeNull();
    });
  });

  it('given a soft-deleted variant and a soft-deleted price, when read, then neither appears (DM-04 on every join)', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeWorld(tx, {
        variants: [
          { variantSlug: 'live', priceMinor: 450000n, quantity: 4 },
          { variantSlug: 'ghost', priceMinor: 100n, quantity: 9, softDeleted: true },
        ],
        batchSize: 12,
      });
      const { repo } = repoOn(tx);
      const view = await repo.getPdpView(world.slug, undefined, TODAY, IN);
      expect(view?.variants.map((v) => v.variantSlug)).toEqual(['live']);

      // Soft-delete the live INR price row: the read must now REFUSE, not fall back.
      await tx.execute(
        sql`
          UPDATE "VariantPrice" SET "deletedAt" = now()
          WHERE "variantId" = ${world.variantIds.get('live') ?? ''}`,
      );
      await expect(repo.getPdpView(world.slug, undefined, TODAY, IN)).rejects.toMatchObject({
        code: 'CURRENCY_UNPRICED',
      });
    });
  });

  it('given a variant with no INR row at all, when read, then CURRENCY_UNPRICED — never a zero, never a conversion (AC 6, DM-12)', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeWorld(tx, {
        variants: [{ variantSlug: 'unpriced', priceMinor: null, quantity: 4 }],
      });
      const { repo } = repoOn(tx);
      await expect(repo.getPdpView(world.slug, undefined, TODAY, IN)).rejects.toMatchObject({
        code: 'CURRENCY_UNPRICED',
      });
    });
  });

  it('given an unknown ?variant slug, when read, then the cheapest AVAILABLE variant is selected — never a throw, never a 404 (FR-PDP-014)', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeWorld(tx, {
        batchSize: null,
        variants: [
          { variantSlug: 'cheap-but-out', priceMinor: 100000n, quantity: 0 },
          { variantSlug: 'mid', priceMinor: 300000n, quantity: 2, isDefault: false },
          { variantSlug: 'dear', priceMinor: 900000n, quantity: 5, isDefault: false },
        ],
      });
      const { repo } = repoOn(tx);

      const fallback = await repo.getPdpView(world.slug, 'no-such-variant', TODAY, IN);
      expect(fallback?.selectedVariant?.variantSlug).toBe('mid'); // cheapest AVAILABLE, not cheapest

      const explicit = await repo.getPdpView(world.slug, 'dear', TODAY, IN);
      expect(explicit?.selectedVariant?.variantSlug).toBe('dear');

      // Selecting the out-of-stock combination is not purchasable (§7.7.3/§7.8 row 7). In M1
      // (D1) its CTA is the one enquiry CTA — the waitlist returns with phase 41.
      const outOfStock = await repo.getPdpView(world.slug, 'cheap-but-out', TODAY, IN);
      expect(outOfStock?.availability.cta).toEqual({
        label: 'Enquire about this piece',
        kind: 'ENQUIRE',
      });
      expect(outOfStock?.availability.isPurchasable).toBe(false);
    });
  });

  it('given the ledger full for every horizon month, when read, then MTO_HORIZON_EXHAUSTED is thrown — a date is never guessed (§2.3)', async () => {
    await inRollbackTx(async (tx) => {
      // The real month keys the repo will probe: the current IST month + 3 lookahead.
      const keys = [0, 1, 2, 3].map((offset) => {
        const date = new Date(TODAY);
        date.setUTCMonth(date.getUTCMonth() + offset, 1);
        return isoMonthOfEpochDay(istEpochDay(date));
      });
      const world = await makeWorld(tx, {
        availabilityType: 'MADE_TO_ORDER',
        capacitySlotsPerMonth: 1,
        leadTimeWhy: 'Layered and rested between coats.',
        variants: [{ variantSlug: 'rolled', priceMinor: 1200000n, quantity: 0 }],
        openBookingMonths: keys,
      });
      const { repo } = repoOn(tx);
      await expect(repo.getPdpView(world.slug, undefined, TODAY, IN)).rejects.toMatchObject({
        code: 'MTO_HORIZON_EXHAUSTED',
      });
    });
  });

  it('given a month-full MTO graph, when read, then badge, CTA and promise all promise the SAME next month (AC 7)', async () => {
    await inRollbackTx(async (tx) => {
      const currentMonth = isoMonthOfEpochDay(istEpochDay(TODAY));
      const world = await makeWorld(tx, {
        availabilityType: 'MADE_TO_ORDER',
        capacitySlotsPerMonth: 1,
        leadTimeDays: 14,
        leadTimeWhy: 'Hand-dyed, rested 48 hours, then blocked.',
        variants: [{ variantSlug: 'rolled', priceMinor: 1200000n, quantity: 0 }],
        openBookingMonths: [currentMonth],
      });
      const { repo } = repoOn(tx);
      const view = await repo.getPdpView(world.slug, undefined, TODAY, IN);
      expect(view?.availability.badge).toBe('Made to order · August slots');
      expect(view?.availability.badgeTone).toBe('WARNING');
      // D7 (phase 14g): MADE_TO_ORDER is enquiry-only, enforced server-side — a month-full
      // month never hands the UI a purchase control. The badge above and the promise below
      // still have to name the SAME month; the CTA simply no longer names one.
      expect(view?.availability.cta.kind).toBe('ENQUIRE');
      expect(view?.availability.schemaAvailability).toBe('https://schema.org/BackOrder');
      if (view?.deliveryPromise.kind !== 'MADE_BY') throw new Error('expected MADE_BY');
      expect(view.deliveryPromise.monthFullPrefix).toBe('July is full.');
      expect(view.deliveryPromise.madeBy.toISOString().slice(5, 7)).toBe('08');
      expect(view.deliveryPromise.why).toBe('Hand-dyed, rested 48 hours, then blocked.');
    });
  });

  it('given reservedQuantity = quantity (the §7 break test), when read, then quantityMax is null, never −1, and the projection says Sold', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeWorld(tx, {
        batchSize: 12,
        variants: [{ variantSlug: 'print', priceMinor: 450000n, quantity: 5, reservedQuantity: 5 }],
      });
      const { repo } = repoOn(tx);
      const view = await repo.getPdpView(world.slug, undefined, TODAY, IN);
      expect(view?.availability.available).toBe(0);
      expect(view?.availability.quantityMax).toBeNull();
      expect(view?.availability.showQuantityStepper).toBe(false);
      expect(view?.availability.badge).toBe('Sold');
      expect(view?.availability.schemaAvailability).toBe('https://schema.org/OutOfStock');
    });
  });

  it('given no destination, when read, then SHIP_DATE_ONLY; given a broken estimator, then CARRIER_DEGRADED (§7.6.2)', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeWorld(tx, {
        variants: [{ variantSlug: 'print', priceMinor: 450000n, quantity: 4 }],
      });
      const { repo } = repoOn(tx);
      const unknown = await repo.getPdpView(world.slug, undefined, TODAY, null);
      expect(unknown?.deliveryPromise.kind).toBe('SHIP_DATE_ONLY');

      const broken = createPdpRepository(tx, {
        estimateTransit: () => {
          throw new Error('estimator down');
        },
      });
      const degraded = await broken.getPdpView(world.slug, undefined, TODAY, IN);
      expect(degraded?.deliveryPromise.kind).toBe('CARRIER_DEGRADED');
    });
  });
});

describe('getPdpView against the SEED (read-only — the §2.4 fixtures 9b/9c build on)', () => {
  it('given the seeded month-full lotus pichwai, when read, then slotsRemainingThisMonth = 0 shows as the next-month promise (AC 11)', async () => {
    const view = await pdpRepository.getPdpView(
      'a-lotus-pichwai-to-order',
      undefined,
      new Date(),
      IN,
    );
    expect(view).not.toBeNull();
    expect(view?.availability.badgeTone).toBe('WARNING');
    expect(view?.availability.badge).toMatch(/^Made to order · [A-Z][a-z]+ slots$/u);
    expect(view?.availability.cta.kind).toBe('ENQUIRE'); // D7 — MADE_TO_ORDER is enquiry-only
  });

  it('given the seeded godna study, when read, then exactly 4 slots remain (AC 11)', async () => {
    const view = await pdpRepository.getPdpView(
      'a-small-godna-study-to-order',
      undefined,
      new Date(),
      IN,
    );
    expect(view?.availability.available).toBe(4);
    expect(view?.availability.badge).toMatch(/^Made to order · 4 [A-Z][a-z]+ slots left$/u);
    expect(view?.availability.quantityMax).toBe(4);
  });

  it('given the seeded three-variant fixture, when read, then three variants, one out of stock, one combination absent (AC 11)', async () => {
    const view = await pdpRepository.getPdpView(
      'churning-of-the-ocean-print-run',
      undefined,
      new Date(),
      IN,
    );
    expect(view?.variants.map((v) => v.variantSlug)).toEqual([
      '30x40-cm-unframed',
      '30x40-cm-oak-frame',
      '56x76-cm-unframed',
    ]);
    expect(view?.variants.filter((v) => v.available === 0).map((v) => v.variantSlug)).toEqual([
      '30x40-cm-oak-frame',
    ]);
    expect(view?.variants.some((v) => v.variantSlug === '56x76-cm-oak-frame')).toBe(false);
    expect(view?.selectedVariant?.variantSlug).toBe('30x40-cm-unframed'); // cheapest available
  });

  it('given the seeded editioned member No. 7, when read, then the strip numbers AGREE with getEditionAvailability — one reading, two ports', async () => {
    const view = await pdpRepository.getPdpView(
      'tree-of-life-giclee-no-7',
      undefined,
      new Date(),
      IN,
    );
    expect(view?.edition).not.toBeNull();
    if (view?.edition == null) return;
    expect(view.edition.editionSize).toBe(12);
    expect(view.edition.editionNumber).toBe(7);
    const port = await catalogRepository.getEditionAvailability(seedEditionId());
    expect(view.edition.availableCount).toBe(port.available);
  });

  it('given every seeded MADE_TO_ORDER fixture, when read, then the why line is present (AC 8 — leadTimeWhy backfilled)', async () => {
    for (const slug of [
      'a-kohbar-painted-to-order',
      'a-small-godna-study-to-order',
      'a-gond-bird-in-a-fixed-format',
      'a-lotus-pichwai-to-order',
      'a-kalamkari-panel-to-order',
    ]) {
      const view = await pdpRepository.getPdpView(slug, undefined, new Date(), IN);
      expect(view?.deliveryPromise.kind, slug).toBe('MADE_BY');
      if (view?.deliveryPromise.kind !== 'MADE_BY') continue;
      expect(view.deliveryPromise.why, slug).not.toBeNull();
    }
  });
});

describe('the 0019 uniqueness (AC 10)', () => {
  it('given a second variant with the same (productId, variantSlug), when inserted, then 23505 on uq_product_variant_product_id_variant_slug', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeWorld(tx, {
        variants: [{ variantSlug: 'print', priceMinor: 450000n, quantity: 4 }],
      });
      let caught: { code?: string; constraint?: string } | undefined;
      try {
        await tx.insert(productVariant).values({
          id: newId(),
          productId: world.productId,
          sku: `PDP-DUP-${newId().slice(0, 8)}`,
          variantSlug: 'print', // the duplicate
          title: 'duplicate slug',
          weightGrams: 100,
          dimensionsMmJson: { w: 300, h: 400, d: 2 },
          position: 9,
          isDefault: false,
        });
      } catch (error) {
        caught = (error as { cause?: { code?: string; constraint?: string } }).cause ?? {};
      }
      expect(caught, 'the duplicate (productId, variantSlug) must be refused').toBeDefined();
      expect(caught?.code).toBe('23505');
      expect(caught?.constraint).toBe('uq_product_variant_product_id_variant_slug');
    });
  });
});
