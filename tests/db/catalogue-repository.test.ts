import { EditionNotFoundError, money, newId } from '@repo/core';
import { dbUnpooled, pools } from '@repo/db';
import { catalogRepository } from '@repo/db/repositories/catalog';
import {
  category,
  edition,
  inventoryItem,
  media,
  piece,
  product,
  productTag,
  productVariant,
  redirect,
  tag,
  variantPrice,
} from '@repo/db/schema';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { makeProductFixture } from './helpers/product-fixture';

/**
 * Phase 4d — the CatalogRepository, proven against the real database (criteria 3–11): every
 * method returns domain objects (never a Drizzle row), never shows a soft-deleted row
 * (DM-04), and returns Money — never a bare number — wherever it returns a price (DM-01).
 *
 * Fixtures are parallel-safe by construction: unique uuid-suffixed slugs/SKUs, cleaned up by
 * id, never TRUNCATE. Multi-Product graphs (edition, collection, tree) are built in ONE
 * transaction each — the 4c deferred CONSTRAINT TRIGGERs check at COMMIT, and batched
 * inserts keep the wsproxy round-trip count survivable (see the 4b trap note).
 */

// Sequential wsproxy round-trips flake at the project's 30s ceiling under full-suite load
// (proven in 4b) — the graph-heavy tests get the same generous per-test timeout.
const LONG = 120_000;

const SOFT_DELETE = () => ({ deletedAt: new Date(), deleteReason: 'phase 4d repository test' });

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('getProductBySlug (Q-1, criteria 3/10/11)', () => {
  it(
    'given a live Product graph, when loaded by slug, then a domain CatalogProduct returns — variants in position order, live tags only, Money customs value, no ORM machinery',
    { timeout: LONG },
    async () => {
      const fixture = await makeProductFixture();
      const slug = `indigo-fields-no-7-${fixture.suffix}`;
      const secondVariantId = newId();
      const secondPriceId = newId();
      const liveTagId = newId();
      const deletedTagId = newId();
      try {
        // A second variant at position 0 — INR price in the SAME transaction (4c: a live
        // variant without a live INR VariantPrice is refused at COMMIT).
        await dbUnpooled.transaction(async (tx) => {
          await tx.insert(productVariant).values({
            id: secondVariantId,
            productId: fixture.ids.productId,
            sku: `LO-CP-B-${fixture.suffix}`,
            variantSlug: 'framed',
            title: 'Framed',
            weightGrams: 1900,
            dimensionsMmJson: { w: 650, h: 950, d: 45 },
            position: 0,
            isDefault: false,
          });
          await tx.insert(variantPrice).values({
            id: secondPriceId,
            variantId: secondVariantId,
            currency: 'INR',
            priceMinor: 980000n,
          });
        });
        await dbUnpooled.insert(tag).values([
          {
            id: liveTagId,
            type: 'material',
            slug: `oil-paint-${fixture.suffix}`,
            label: 'Oil paint',
            isDerived: false,
          },
          {
            id: deletedTagId,
            type: 'material',
            slug: `gone-${fixture.suffix}`,
            label: 'Gone',
            isDerived: false,
            ...SOFT_DELETE(),
          },
        ]);
        await dbUnpooled.insert(productTag).values([
          { productId: fixture.ids.productId, tagId: liveTagId },
          { productId: fixture.ids.productId, tagId: deletedTagId },
        ]);

        const result = await catalogRepository.getProductBySlug(slug);
        expect(result).not.toBeNull();
        if (result === null) throw new Error('unreachable');

        expect(result.slug).toBe(slug);
        expect(result.title).toBe('Indigo Fields No. 7');
        expect(result.availabilityType).toBe('ONE_OF_A_KIND');
        // The one leaf Category rides along (Q-1), as a domain Category.
        expect(result.category.slug).toBe(`canvas-paintings-${fixture.suffix}`);
        expect(result.category.depth).toBe(2);
        // Variants in position order: the position-0 variant first.
        expect(result.variants.map((variant) => variant.sku)).toEqual([
          `LO-CP-B-${fixture.suffix}`,
          `LO-CP-${fixture.suffix}`,
        ]);
        // The soft-deleted Tag never appears (DM-04).
        expect(result.tags.map((productTagRow) => productTagRow.slug)).toEqual([
          `oil-paint-${fixture.suffix}`,
        ]);
        // DM-01: the customs value is Money — a bigint and a currency, never a bare number.
        // (35a: nullable now when unrecorded; the fixture always records it.)
        expect(result.customsValueUsd).not.toBeNull();
        expect(typeof result.customsValueUsd?.minor).toBe('bigint');
        expect(result.customsValueUsd).toEqual(money(21500n, 'USD'));
        // A domain object, never a Drizzle row: no storage machinery leaks across the line.
        expect('deletedAt' in result).toBe(false);
        expect('version' in result).toBe(false);
        expect('createdAt' in result).toBe(false);
        expect('customsValueUsdMinor' in result).toBe(false);

        // Soft-delete the second variant (and its price, same transaction) — it disappears.
        await dbUnpooled.transaction(async (tx) => {
          await tx
            .update(variantPrice)
            .set(SOFT_DELETE())
            .where(eq(variantPrice.id, secondPriceId));
          await tx
            .update(productVariant)
            .set(SOFT_DELETE())
            .where(eq(productVariant.id, secondVariantId));
        });
        const afterVariantDelete = await catalogRepository.getProductBySlug(slug);
        expect(afterVariantDelete?.variants.map((variant) => variant.sku)).toEqual([
          `LO-CP-${fixture.suffix}`,
        ]);
      } finally {
        await dbUnpooled.delete(productTag).where(eq(productTag.productId, fixture.ids.productId));
        await dbUnpooled.delete(tag).where(inArray(tag.id, [liveTagId, deletedTagId]));
        await dbUnpooled.transaction(async (tx) => {
          await tx.delete(variantPrice).where(eq(variantPrice.id, secondPriceId));
          await tx.delete(productVariant).where(eq(productVariant.id, secondVariantId));
        });
        await fixture.cleanup();
      }
    },
  );

  it(
    'given the four TSG-03 input combinations, when read back, then requiresUnderThreeWarning derives correctly and is never stored (criterion 10)',
    { timeout: LONG },
    async () => {
      // Phase 35a: the facts live on the 1:1 ProductToySafety table now (PRD names). A row is
      // present for the first three combos; the fourth has NO row, so both facts read null and
      // requiresUnderThreeWarning is false — exactly the old (null, null) case.
      // Phase 35b DIRECTION: ageSuitabilityMonths is the age the toy is suitable FROM, so
      // `>= 36` (from three years) means NOT suitable under three -> warning; an 18-month toy
      // with no loose parts is suitable under three -> no warning. (The pre-35b code had this
      // inverted; this test tracked the inversion and is corrected here.)
      const combos = [
        {
          toySafety: { ageSuitabilityMonths: 18, hasLoosePartsDeclaration: false },
          expectedAge: 18,
          expectedLoose: false,
          expected: false,
        },
        {
          toySafety: { ageSuitabilityMonths: 36, hasLoosePartsDeclaration: false },
          expectedAge: 36,
          expectedLoose: false,
          expected: true,
        },
        {
          toySafety: { ageSuitabilityMonths: null, hasLoosePartsDeclaration: true },
          expectedAge: null,
          expectedLoose: true,
          expected: true,
        },
        {
          toySafety: undefined,
          expectedAge: null,
          expectedLoose: null,
          expected: false,
        },
      ] as const;
      const fixtures = await Promise.all(
        combos.map((combo) =>
          combo.toySafety === undefined
            ? makeProductFixture()
            : makeProductFixture({ toySafety: combo.toySafety }),
        ),
      );
      try {
        for (const [index, combo] of combos.entries()) {
          const fixture = fixtures[index];
          if (fixture === undefined) throw new Error('unreachable');
          const result = await catalogRepository.getProductBySlug(
            `indigo-fields-no-7-${fixture.suffix}`,
          );
          expect(result?.requiresUnderThreeWarning).toBe(combo.expected);
          expect(result?.ageSuitabilityMonths).toBe(combo.expectedAge);
          expect(result?.hasLoosePartsDeclaration).toBe(combo.expectedLoose);
        }
      } finally {
        await Promise.all(fixtures.map((fixture) => fixture.cleanup()));
      }
    },
  );

  it(
    'given a soft-deleted Product graph, when loaded by slug, then null returns (DM-04, criterion 11)',
    { timeout: LONG },
    async () => {
      const fixture = await makeProductFixture();
      try {
        // The whole graph goes in ONE transaction (4c criterion 10 proves this path is legal).
        await dbUnpooled.transaction(async (tx) => {
          await tx.update(piece).set(SOFT_DELETE()).where(eq(piece.id, fixture.ids.pieceId));
          await tx
            .update(inventoryItem)
            .set(SOFT_DELETE())
            .where(eq(inventoryItem.id, fixture.ids.inventoryItemId));
          await tx
            .update(variantPrice)
            .set(SOFT_DELETE())
            .where(eq(variantPrice.id, fixture.ids.variantPriceId));
          await tx
            .update(productVariant)
            .set(SOFT_DELETE())
            .where(eq(productVariant.id, fixture.ids.variantId));
          await tx.update(product).set(SOFT_DELETE()).where(eq(product.id, fixture.ids.productId));
        });
        const result = await catalogRepository.getProductBySlug(
          `indigo-fields-no-7-${fixture.suffix}`,
        );
        expect(result).toBeNull();
      } finally {
        await fixture.cleanup();
      }
    },
  );
});

describe('listPublishedProductsByCategorySlug (Q-3, criteria 3/11)', () => {
  it(
    'given a PUBLISHED, a DRAFT and a soft-deleted Product, when listed by their category slugs, then only the live PUBLISHED one returns',
    { timeout: LONG },
    async () => {
      const published = await makeProductFixture({ status: 'PUBLISHED' });
      const draft = await makeProductFixture({ status: 'DRAFT' });
      try {
        const publishedList = await catalogRepository.listPublishedProductsByCategorySlug({
          categorySlug: `canvas-paintings-${published.suffix}`,
          limit: 10,
          offset: 0,
        });
        expect(publishedList.map((item) => item.slug)).toEqual([
          `indigo-fields-no-7-${published.suffix}`,
        ]);
        expect(publishedList[0]?.status).toBe('PUBLISHED');
        // Domain objects, not rows — the whole graph rides along.
        expect(publishedList[0]?.variants.length).toBe(1);
        expect('deletedAt' in (publishedList[0] ?? {})).toBe(false);

        // A DRAFT Product never appears on a PLP (criterion 11).
        const draftList = await catalogRepository.listPublishedProductsByCategorySlug({
          categorySlug: `canvas-paintings-${draft.suffix}`,
          limit: 10,
          offset: 0,
        });
        expect(draftList).toEqual([]);

        // Soft-delete the PUBLISHED graph — it disappears from the list too (DM-04).
        await dbUnpooled.transaction(async (tx) => {
          await tx.update(piece).set(SOFT_DELETE()).where(eq(piece.id, published.ids.pieceId));
          await tx
            .update(inventoryItem)
            .set(SOFT_DELETE())
            .where(eq(inventoryItem.id, published.ids.inventoryItemId));
          await tx
            .update(variantPrice)
            .set(SOFT_DELETE())
            .where(eq(variantPrice.id, published.ids.variantPriceId));
          await tx
            .update(productVariant)
            .set(SOFT_DELETE())
            .where(eq(productVariant.id, published.ids.variantId));
          await tx
            .update(product)
            .set(SOFT_DELETE())
            .where(eq(product.id, published.ids.productId));
        });
        const afterDelete = await catalogRepository.listPublishedProductsByCategorySlug({
          categorySlug: `canvas-paintings-${published.suffix}`,
          limit: 10,
          offset: 0,
        });
        expect(afterDelete).toEqual([]);
      } finally {
        await published.cleanup();
        await draft.cleanup();
      }
    },
  );
});

describe('getCategoryTree (canon §4.1, criterion 8)', () => {
  it(
    'given two live L1s with leaves and soft-deleted rows among them, when the tree is read, then exactly two levels return in position order and no soft-deleted node appears',
    { timeout: LONG },
    async () => {
      const suffix = newId();
      const ids = {
        l1a: newId(),
        l1b: newId(),
        l1cDeleted: newId(),
        leafA1: newId(),
        leafA2: newId(),
        leafA3: newId(),
        leafA4Deleted: newId(),
      };
      try {
        await dbUnpooled.transaction(async (tx) => {
          await tx.insert(category).values([
            // Distinct high positions so the relative order among THESE nodes is
            // deterministic even while parallel workers insert their own categories.
            {
              id: ids.l1a,
              slug: `l1a-${suffix}`,
              title: 'Wool Crafts',
              parentId: null,
              depth: 1,
              position: 2000002,
            },
            {
              id: ids.l1b,
              slug: `l1b-${suffix}`,
              title: 'Paintings',
              parentId: null,
              depth: 1,
              position: 2000001,
            },
            {
              id: ids.l1cDeleted,
              slug: `l1c-${suffix}`,
              title: 'Gone',
              parentId: null,
              depth: 1,
              position: 2000003,
              ...SOFT_DELETE(),
            },
          ]);
          await tx.insert(category).values([
            // Inserted out of position order on purpose.
            {
              id: ids.leafA3,
              slug: `leaf-a3-${suffix}`,
              title: 'Felted Objects',
              parentId: ids.l1a,
              depth: 2,
              position: 3,
            },
            {
              id: ids.leafA1,
              slug: `leaf-a1-${suffix}`,
              title: 'Hand-Knits',
              parentId: ids.l1a,
              depth: 2,
              position: 1,
            },
            {
              id: ids.leafA2,
              slug: `leaf-a2-${suffix}`,
              title: 'Woven Wall Art',
              parentId: ids.l1a,
              depth: 2,
              position: 2,
            },
            {
              id: ids.leafA4Deleted,
              slug: `leaf-a4-${suffix}`,
              title: 'Gone Leaf',
              parentId: ids.l1a,
              depth: 2,
              position: 4,
              ...SOFT_DELETE(),
            },
          ]);
        });

        const tree = await catalogRepository.getCategoryTree();

        // Only depth-1 nodes at the top, ever.
        expect(tree.every((node) => node.depth === 1)).toBe(true);

        const nodeA = tree.find((node) => node.slug === `l1a-${suffix}`);
        const nodeB = tree.find((node) => node.slug === `l1b-${suffix}`);
        expect(nodeA).toBeDefined();
        expect(nodeB).toBeDefined();
        if (nodeA === undefined || nodeB === undefined) throw new Error('unreachable');

        // Depth-1 rows in position order: B (…001) before A (…002).
        expect(tree.indexOf(nodeB)).toBeLessThan(tree.indexOf(nodeA));
        // The soft-deleted L1 never appears (DM-04).
        expect(tree.some((node) => node.slug === `l1c-${suffix}`)).toBe(false);

        // Children in position order, soft-deleted leaf omitted, children: [] at depth 2.
        expect(nodeA.children.map((child) => child.slug)).toEqual([
          `leaf-a1-${suffix}`,
          `leaf-a2-${suffix}`,
          `leaf-a3-${suffix}`,
        ]);
        expect(nodeA.children.every((child) => child.depth === 2)).toBe(true);
        expect(nodeA.children.every((child) => child.children.length === 0)).toBe(true);
        expect(nodeB.children).toEqual([]);

        // The domain shape, exactly — never a Drizzle row.
        expect(Object.keys(nodeA).sort()).toEqual([
          'children',
          'depth',
          'id',
          'position',
          'slug',
          'title',
        ]);
      } finally {
        await dbUnpooled
          .delete(category)
          .where(inArray(category.id, [ids.leafA1, ids.leafA2, ids.leafA3, ids.leafA4Deleted]));
        await dbUnpooled
          .delete(category)
          .where(inArray(category.id, [ids.l1a, ids.l1b, ids.l1cDeleted]));
      }
    },
  );
});

describe('listTags (canon §4.2, criterion 3)', () => {
  it('given a live and a soft-deleted Tag, when listed, then only the live one appears, as a domain Tag', async () => {
    const suffix = newId();
    const liveTagId = newId();
    const deletedTagId = newId();
    try {
      await dbUnpooled.insert(tag).values([
        {
          id: liveTagId,
          type: 'technique',
          slug: `hand-knitted-${suffix}`,
          label: 'Hand-knitted',
          isDerived: false,
        },
        {
          id: deletedTagId,
          type: 'technique',
          slug: `retired-${suffix}`,
          label: 'Retired',
          isDerived: false,
          ...SOFT_DELETE(),
        },
      ]);

      const tags = await catalogRepository.listTags();
      const mine = tags.find((tagRow) => tagRow.slug === `hand-knitted-${suffix}`);
      expect(mine).toBeDefined();
      if (mine === undefined) throw new Error('unreachable');
      expect(mine.type).toBe('technique');
      // The soft-deleted Tag never appears (DM-04).
      expect(tags.some((tagRow) => tagRow.slug === `retired-${suffix}`)).toBe(false);
      // The domain shape, exactly.
      expect(Object.keys(mine).sort()).toEqual(['id', 'isDerived', 'label', 'slug', 'type']);
    } finally {
      await dbUnpooled.delete(tag).where(inArray(tag.id, [liveTagId, deletedTagId]));
    }
  });
});

// getCollectionBySlug (Q-6) moved to db/repositories/collections.ts in phase 13a — its
// order / soft-delete coverage now lives in tests/db/collections.repo.test.ts.

describe('getVariantPrice (DM-01/DM-12, criteria 4/5)', () => {
  it(
    'given an INR price of 8,400.00, when read, then money(840000n, INR) returns; an unpriced GBP returns null; a soft-deleted USD row returns null',
    { timeout: LONG },
    async () => {
      const fixture = await makeProductFixture();
      const deletedUsdPriceId = newId();
      try {
        // A soft-deleted USD row from birth — only the INR row is mandatory (D1), and the
        // insert legs of the 4c triggers do not fire on VariantPrice INSERT.
        await dbUnpooled.insert(variantPrice).values({
          id: deletedUsdPriceId,
          variantId: fixture.ids.variantId,
          currency: 'USD',
          priceMinor: 9900n,
          ...SOFT_DELETE(),
        });

        const inr = await catalogRepository.getVariantPrice(fixture.ids.variantId, 'INR');
        expect(inr).toEqual(money(840000n, 'INR'));
        expect(typeof inr?.minor).toBe('bigint'); // Money, never a bare number (DM-01)

        // No GBP row ⇒ null; the CALLER raises CURRENCY_UNPRICED (criterion 5).
        expect(await catalogRepository.getVariantPrice(fixture.ids.variantId, 'GBP')).toBeNull();
        // The soft-deleted USD row is not a price (DM-04).
        expect(await catalogRepository.getVariantPrice(fixture.ids.variantId, 'USD')).toBeNull();
      } finally {
        await dbUnpooled.delete(variantPrice).where(eq(variantPrice.id, deletedUsdPriceId));
        await fixture.cleanup();
      }
    },
  );

  it(
    'given a priceMinor of 9007199254740993 (2^53 + 1) written through the Drizzle schema, when read back, then exactly money(9007199254740993n, INR) returns — no rounding, no number (criterion 4)',
    { timeout: LONG },
    async () => {
      const fixture = await makeProductFixture({ priceMinor: 9007199254740993n });
      try {
        const price = await catalogRepository.getVariantPrice(fixture.ids.variantId, 'INR');
        expect(price).not.toBeNull();
        expect(typeof price?.minor).toBe('bigint');
        // 2^53 + 1 is not representable as a JS number; only an unbroken bigint path can
        // return it exactly (DM-01).
        expect(price?.minor).toBe(9007199254740993n);
        expect(price).toEqual(money(9007199254740993n, 'INR'));
      } finally {
        await fixture.cleanup();
      }
    },
  );
});

describe('getInventoryForVariant (Q-2, DM-07, criterion 9)', () => {
  it(
    'given quantity 5 and reservedQuantity 2, when read, then availableQuantity is computed as 3 — and a soft-deleted row returns null',
    { timeout: LONG },
    async () => {
      const fixture = await makeProductFixture({ availabilityType: 'LIMITED_STOCK' });
      try {
        await dbUnpooled
          .update(inventoryItem)
          .set({ quantity: 5, reservedQuantity: 2 })
          .where(eq(inventoryItem.id, fixture.ids.inventoryItemId));

        const snapshot = await catalogRepository.getInventoryForVariant(fixture.ids.variantId);
        // DM-07: computed (5 - 2), never stored — the schema has no such column to read.
        expect(snapshot).toEqual({
          quantity: 5,
          reservedQuantity: 2,
          availableQuantity: 3,
          trackInventory: true,
        });
        expect(Object.keys(snapshot ?? {}).sort()).toEqual([
          'availableQuantity',
          'quantity',
          'reservedQuantity',
          'trackInventory',
        ]);

        await dbUnpooled
          .update(inventoryItem)
          .set(SOFT_DELETE())
          .where(eq(inventoryItem.id, fixture.ids.inventoryItemId));
        expect(await catalogRepository.getInventoryForVariant(fixture.ids.variantId)).toBeNull();
      } finally {
        await fixture.cleanup();
      }
    },
  );
});

describe('getPieceByVariantId (canon §8.2 #4, criterion 3)', () => {
  it(
    'given a live Piece, when read by variant id, then a domain Piece returns — and null once it is soft-deleted',
    { timeout: LONG },
    async () => {
      const fixture = await makeProductFixture();
      try {
        const result = await catalogRepository.getPieceByVariantId(fixture.ids.variantId);
        expect(result).not.toBeNull();
        if (result === null) throw new Error('unreachable');
        expect(result.pieceCode).toBe(`LO-P-${fixture.suffix}`);
        expect(result.uniqueNotes).toBe('A faint ridge of impasto at the lower-left corner.');
        // The domain shape, exactly — never a Drizzle row.
        expect(Object.keys(result).sort()).toEqual([
          'coaId',
          'id',
          'madeOn',
          'photographedOn',
          'pieceCode',
          'soldOrderLineId',
          'uniqueDimensionsMmJson',
          'uniqueNotes',
          'variantId',
        ]);

        // A soft-deleted Piece hangs off nothing (4c) and is never returned (DM-04).
        await dbUnpooled.update(piece).set(SOFT_DELETE()).where(eq(piece.id, fixture.ids.pieceId));
        expect(await catalogRepository.getPieceByVariantId(fixture.ids.variantId)).toBeNull();
      } finally {
        await fixture.cleanup();
      }
    },
  );
});

describe('getEditionAvailability (canon §8.2 #42, criterion 6)', () => {
  it(
    'given an Edition of 12 with 12 members, 7 SOLD_ARCHIVED, when read, then { editionSize: 12, available: 5 } — and a soft-deleted member drops it to 4',
    { timeout: LONG },
    async () => {
      const suffix = newId();
      const ids = { l1: newId(), leaf: newId(), editionId: newId() };
      const members = Array.from({ length: 12 }, (_, index) => ({
        editionNumber: index + 1,
        // Members 1–7 are sold; 8–12 are live: available must read 5, not 12 - 7 = 5 by
        // size-minus-sold coincidence — the soft-delete step below tells the two apart.
        availabilityType: index < 7 ? ('SOLD_ARCHIVED' as const) : ('ONE_OF_A_KIND' as const),
        productId: newId(),
        variantId: newId(),
        priceId: newId(),
      }));
      try {
        await dbUnpooled.transaction(async (tx) => {
          await tx.insert(category).values([
            {
              id: ids.l1,
              slug: `paintings-${suffix}`,
              title: 'Paintings',
              parentId: null,
              depth: 1,
              position: 1,
            },
            {
              id: ids.leaf,
              slug: `works-on-paper-${suffix}`,
              title: 'Works on Paper',
              parentId: ids.l1,
              depth: 2,
              position: 1,
            },
          ]);
          await tx.insert(edition).values({
            id: ids.editionId,
            editionCode: `LO-E-${suffix}`,
            title: 'Indigo Fields',
            editionSize: 12,
          });
          await tx.insert(product).values(
            members.map((member) => ({
              id: member.productId,
              slug: `indigo-fields-no-${member.editionNumber}-${suffix}`,
              title: `Indigo Fields No. ${member.editionNumber}`,
              availabilityType: member.availabilityType,
              categoryId: ids.leaf,
              leadTimeDays: 2,
              editionId: ids.editionId,
              editionNumber: member.editionNumber,
              soldAt: member.availabilityType === 'SOLD_ARCHIVED' ? new Date() : null,
              hsCode: '9701',
              countryOfOrigin: 'IN',
              materialsDeclaration: 'Watercolour on handmade paper',
              isHandmadeDeclaration: true,
              netWeightGrams: 300,
              customsValueUsdMinor: 12000n,
            })),
          );
          await tx.insert(productVariant).values(
            members.map((member) => ({
              id: member.variantId,
              productId: member.productId,
              sku: `LO-E-${member.editionNumber}-${suffix}`,
              variantSlug: 'default',
              title: 'Default',
              weightGrams: 300,
              dimensionsMmJson: { w: 300, h: 400, d: 2 },
              position: 1,
              isDefault: true,
            })),
          );
          await tx.insert(variantPrice).values(
            members.map((member) => ({
              id: member.priceId,
              variantId: member.variantId,
              currency: 'INR' as const,
              priceMinor: 240000n,
            })),
          );
        });

        // available = count of live members NOT in SOLD_ARCHIVED — not editionSize minus sold.
        expect(await catalogRepository.getEditionAvailability(ids.editionId)).toEqual({
          editionSize: 12,
          available: 5,
        });

        // Soft-delete one LIVE member's graph: available counts live rows only (DM-04).
        const liveMember = members.find((member) => member.availabilityType === 'ONE_OF_A_KIND');
        if (liveMember === undefined) throw new Error('unreachable');
        await dbUnpooled.transaction(async (tx) => {
          await tx
            .update(variantPrice)
            .set(SOFT_DELETE())
            .where(eq(variantPrice.id, liveMember.priceId));
          await tx
            .update(productVariant)
            .set(SOFT_DELETE())
            .where(eq(productVariant.id, liveMember.variantId));
          await tx.update(product).set(SOFT_DELETE()).where(eq(product.id, liveMember.productId));
        });
        expect(await catalogRepository.getEditionAvailability(ids.editionId)).toEqual({
          editionSize: 12,
          available: 4,
        });
      } finally {
        await dbUnpooled.transaction(async (tx) => {
          await tx.delete(variantPrice).where(
            inArray(
              variantPrice.id,
              members.map((member) => member.priceId),
            ),
          );
          await tx.delete(productVariant).where(
            inArray(
              productVariant.id,
              members.map((member) => member.variantId),
            ),
          );
          await tx.delete(product).where(
            inArray(
              product.id,
              members.map((member) => member.productId),
            ),
          );
          await tx.delete(edition).where(eq(edition.id, ids.editionId));
          await tx.delete(category).where(eq(category.id, ids.leaf));
          await tx.delete(category).where(eq(category.id, ids.l1));
        });
      }
    },
  );

  it('given a soft-deleted (or absent) Edition, when read, then EditionNotFoundError is raised', async () => {
    const suffix = newId();
    const editionId = newId();
    try {
      await dbUnpooled.insert(edition).values({
        id: editionId,
        editionCode: `LO-E-${suffix}`,
        title: 'A run that never was',
        editionSize: 3,
      });
      // Live but memberless: the honest number is 0 (only 0 of the run exists yet).
      expect(await catalogRepository.getEditionAvailability(editionId)).toEqual({
        editionSize: 3,
        available: 0,
      });

      await dbUnpooled.update(edition).set(SOFT_DELETE()).where(eq(edition.id, editionId));
      await expect(catalogRepository.getEditionAvailability(editionId)).rejects.toBeInstanceOf(
        EditionNotFoundError,
      );
      await expect(catalogRepository.getEditionAvailability(newId())).rejects.toBeInstanceOf(
        EditionNotFoundError,
      );
    } finally {
      await dbUnpooled.delete(edition).where(eq(edition.id, editionId));
    }
  });
});

describe('getMediaForOwner (canon §8.2 #9, criteria 3/11)', () => {
  it(
    'given three Media rows, one soft-deleted, when read for the owner, then the live rows return in position order as domain Media',
    { timeout: LONG },
    async () => {
      const fixture = await makeProductFixture();
      const mediaIds = { second: newId(), first: newId(), deleted: newId() };
      try {
        await dbUnpooled.insert(media).values([
          {
            id: mediaIds.second,
            cloudinaryPublicId: `products/hero-${fixture.suffix}-detail`,
            ownerType: 'PRODUCT',
            ownerId: fixture.ids.productId,
            role: 'TEXTURE_MACRO',
            altText: 'A close view of ridged blue impasto strokes catching side light.',
            width: 2400,
            height: 1600,
            position: 2,
            isVideo: false,
          },
          {
            id: mediaIds.first,
            cloudinaryPublicId: `products/hero-${fixture.suffix}`,
            ownerType: 'PRODUCT',
            ownerId: fixture.ids.productId,
            role: 'HERO',
            altText: 'An indigo abstract canvas leaning against a whitewashed studio wall.',
            width: 2400,
            height: 3200,
            position: 1,
            isVideo: false,
          },
          {
            id: mediaIds.deleted,
            cloudinaryPublicId: `products/hero-${fixture.suffix}-retired`,
            ownerType: 'PRODUCT',
            ownerId: fixture.ids.productId,
            role: 'PROCESS',
            altText: 'A retired process photograph of the underpainting stage.',
            width: 2400,
            height: 1600,
            position: 3,
            isVideo: false,
            ...SOFT_DELETE(),
          },
        ]);

        const rows = await catalogRepository.getMediaForOwner('PRODUCT', fixture.ids.productId);
        // Position order; the soft-deleted row never appears (DM-04, criterion 11).
        expect(rows.map((row) => row.position)).toEqual([1, 2]);
        expect(rows.map((row) => row.role)).toEqual(['HERO', 'TEXTURE_MACRO']);
        // The domain shape, exactly — never a Drizzle row.
        expect(Object.keys(rows[0] ?? {}).sort()).toEqual([
          'altText',
          'cloudinaryPublicId',
          'dominantHex',
          'height',
          'id',
          'isVideo',
          'ownerId',
          'ownerType',
          'position',
          'role',
          'videoDurationSec',
          'width',
          'zoomAssetPublicId',
        ]);
      } finally {
        await dbUnpooled
          .delete(media)
          .where(inArray(media.id, [mediaIds.first, mediaIds.second, mediaIds.deleted]));
        await fixture.cleanup();
      }
    },
  );
});

describe('getRedirectByFromPath (canon §4.4, criteria 3/11)', () => {
  it('given a live and a soft-deleted Redirect, when read by fromPath, then the live one returns as a domain Redirect and the soft-deleted one is null', async () => {
    const suffix = newId();
    const liveId = newId();
    const deletedId = newId();
    try {
      await dbUnpooled.insert(redirect).values([
        {
          id: liveId,
          fromPath: `/products/indigo-fields-old-${suffix}`,
          toPath: `/products/indigo-fields-no-7-${suffix}`,
          reason: 'Slug corrected before launch.',
        },
        {
          id: deletedId,
          fromPath: `/products/withdrawn-${suffix}`,
          toPath: `/products/somewhere-${suffix}`,
          reason: 'Withdrawn redirect.',
          ...SOFT_DELETE(),
        },
      ]);

      const result = await catalogRepository.getRedirectByFromPath(
        `/products/indigo-fields-old-${suffix}`,
      );
      expect(result).not.toBeNull();
      if (result === null) throw new Error('unreachable');
      expect(result.toPath).toBe(`/products/indigo-fields-no-7-${suffix}`);
      expect(result.statusCode).toBe(301);
      // The domain shape, exactly — never a Drizzle row.
      expect(Object.keys(result).sort()).toEqual([
        'fromPath',
        'id',
        'reason',
        'statusCode',
        'toPath',
      ]);

      expect(
        await catalogRepository.getRedirectByFromPath(`/products/withdrawn-${suffix}`),
      ).toBeNull();
    } finally {
      await dbUnpooled.delete(redirect).where(inArray(redirect.id, [liveId, deletedId]));
    }
  });
});
