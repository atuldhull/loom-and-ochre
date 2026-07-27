import { db, pools } from '@repo/db';
import {
  coa,
  edition,
  inventoryItem,
  media,
  orderLine,
  piece,
  product,
  productTag,
  productToySafety,
  productVariant,
} from '@repo/db/schema';
import { SEED_CATEGORIES, seedCategoryId } from '@repo/db/seed/data/categories';
import { seedOrderLineId, SOLD_PRODUCT_SLUG } from '@repo/db/seed/data/orders';
import { SEED_PIECE_FIXTURES, seedCoaId, seedPieceId } from '@repo/db/seed/data/pieces';
import {
  SEED_PRODUCTS,
  seedEditionId,
  seedProductId,
  seedVariantId,
} from '@repo/db/seed/data/products';
import { SEED_TAGS, seedTagId } from '@repo/db/seed/data/tags';
import { AVAILABILITY_TAG_SLUG } from '@repo/db/seed/derive-tags';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runSeedScript } from './run-seed-script';

/**
 * Phase 06b AC 3, 4, 5, 6, 9, 10, 12 — against the real database. Every query is scoped to
 * the seed's deterministic ids (06a trap: other test files plant fixture rows in parallel,
 * so bare table totals are never assertable inside the suite; on a fresh reset+seed the
 * scoped counts and the table totals are the same numbers, which is how the ACs read —
 * `pnpm db:verify-seed` on a fresh reset is the bare-total check).
 */

const PRODUCT_IDS = SEED_PRODUCTS.map((fixture) => seedProductId(fixture.slug));
const VARIANT_IDS = SEED_PRODUCTS.flatMap((fixture) =>
  fixture.variants.map((variant) => seedVariantId(fixture.slug, variant.variantSlug)),
);
const PIECE_IDS = SEED_PIECE_FIXTURES.map(({ product: fixture }) => seedPieceId(fixture.slug));

beforeAll(() => {
  // The seed is idempotent, so planting it here is safe whatever ran before.
  const result = runSeedScript('index.ts');
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
}, 120_000);

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

async function loadSeedProducts() {
  return db
    .select({
      id: product.id,
      slug: product.slug,
      availabilityType: product.availabilityType,
      categoryId: product.categoryId,
      status: product.status,
      subtitle: product.subtitle,
      leadTimeDays: product.leadTimeDays,
      capacitySlotsPerMonth: product.capacitySlotsPerMonth,
      editionId: product.editionId,
      editionNumber: product.editionNumber,
      hsCode: product.hsCode,
      countryOfOrigin: product.countryOfOrigin,
      materialsDeclaration: product.materialsDeclaration,
      isHandmadeDeclaration: product.isHandmadeDeclaration,
      netWeightGrams: product.netWeightGrams,
      customsValueUsdMinor: product.customsValueUsdMinor,
      siblingOfProductId: product.siblingOfProductId,
      soldAt: product.soldAt,
    })
    .from(product)
    .where(and(inArray(product.id, PRODUCT_IDS), isNull(product.deletedAt)));
}

describe('the 43 Products (AC 3 — AMENDMENT-02 §5 mix + the 9a print run)', () => {
  it('given a seeded database, when the 43 deterministic ids are read, then the availability mix is exactly 27/6/5/0/5 and the status split exactly 42 PUBLISHED + 1 DRAFT', async () => {
    const rows = await loadSeedProducts();
    expect(rows).toHaveLength(43);

    const byAvailability = (type: string) =>
      rows.filter((row) => row.availabilityType === type).length;
    expect(byAvailability('ONE_OF_A_KIND')).toBe(27);
    expect(byAvailability('LIMITED_STOCK')).toBe(6); // the five giclée runs + 9a's three-variant print run
    expect(byAvailability('MADE_TO_ORDER')).toBe(5);
    expect(byAvailability('PRE_ORDER')).toBe(0);
    expect(byAvailability('SOLD_ARCHIVED')).toBe(5);

    expect(rows.filter((row) => row.status === 'PUBLISHED')).toHaveLength(42);
    const drafts = rows.filter((row) => row.status === 'DRAFT');
    expect(drafts.map((row) => row.slug)).toEqual(['kohbar-study-in-red-ochre']);

    // Every SOLD_ARCHIVED painting records when it found a home (canon §5.2).
    for (const row of rows.filter((r) => r.availabilityType === 'SOLD_ARCHIVED')) {
      expect(row.soldAt, row.slug).not.toBeNull();
    }
  });

  it('given the seeded catalogue, when the Category attachments are read, then every Product sits on a depth-2 leaf, all 10 leaves are used and all 3 traditions are represented', async () => {
    const rows = await loadSeedProducts();
    const categoryById = new Map(
      SEED_CATEGORIES.map((row) => [seedCategoryId(row.slug), row] as const),
    );
    const leaves = new Set<string>();
    const traditions = new Set<string>();
    for (const row of rows) {
      const cat = categoryById.get(row.categoryId);
      expect(cat, `${row.slug} sits on an unknown Category`).toBeDefined();
      if (cat === undefined) continue;
      // The tree the fixtures attach to has no retired-slug rows to sit in (AC 3).
      expect(cat.depth, `${row.slug} must sit on a leaf`).toBe(2);
      leaves.add(cat.slug);
      if (cat.parentSlug !== null) traditions.add(cat.parentSlug);
    }
    expect(leaves.size).toBe(10);
    expect(traditions.size).toBe(3);
  });
});

describe('tag cardinality on every Product (AC 4 — canon §4.2)', () => {
  it('given the 43 Products including the DRAFT, when their ProductTags are read, then >=1 material, >=1 technique, 1..3 colour-family, exactly 1 size-class, exactly 1 price-band and exactly 1 availability-type that mirrors availabilityType', async () => {
    const rows = await loadSeedProducts();
    const tagRefById = new Map(
      SEED_TAGS.map((row) => [seedTagId(row.type, row.slug), { type: row.type, slug: row.slug }]),
    );
    const links = await db
      .select({ productId: productTag.productId, tagId: productTag.tagId })
      .from(productTag)
      .where(inArray(productTag.productId, PRODUCT_IDS));

    const byProduct = new Map<string, { type: string; slug: string }[]>();
    for (const link of links) {
      const ref = tagRefById.get(link.tagId);
      expect(ref, `unknown tag ${link.tagId} on a seed Product`).toBeDefined();
      if (ref === undefined) continue;
      byProduct.set(link.productId, [...(byProduct.get(link.productId) ?? []), ref]);
    }

    for (const row of rows) {
      const refs = byProduct.get(row.id) ?? [];
      const ofType = (type: string) =>
        refs.filter((ref) => ref.type === type).map((ref) => ref.slug);
      expect(ofType('material').length, `${row.slug}: material`).toBeGreaterThanOrEqual(1);
      expect(ofType('technique').length, `${row.slug}: technique`).toBeGreaterThanOrEqual(1);
      expect(ofType('colour-family').length, `${row.slug}: colour-family`).toBeGreaterThanOrEqual(
        1,
      );
      expect(ofType('colour-family').length, `${row.slug}: colour-family`).toBeLessThanOrEqual(3);
      expect(ofType('size-class'), `${row.slug}: size-class`).toHaveLength(1);
      expect(ofType('price-band'), `${row.slug}: price-band`).toHaveLength(1);
      // The derived availability-type tag always mirrors Product.availabilityType.
      expect(ofType('availability-type'), `${row.slug}: availability-type`).toEqual([
        AVAILABILITY_TAG_SLUG[row.availabilityType],
      ]);
      if (row.availabilityType === 'LIMITED_STOCK') {
        // Every giclée run is tagged as one (AMENDMENT-02 §3 note).
        expect(ofType('technique'), `${row.slug}: giclee`).toContain('giclee-print');
      }
    }
  });
});

describe('customs and toy dormancy (AC 5 + AC 6)', () => {
  it('given every Product including the DRAFT, when the customs fields are read, then all six are non-null, hsCode is 9701-family, origin IN, weight and customs value positive', async () => {
    const rows = await loadSeedProducts();
    for (const row of rows) {
      // Phase 35a relaxed these to NULL-able at the DB; the seed still writes all six on every
      // row, so the seeded catalogue asserts them present (non-null) here.
      expect(row.hsCode, row.slug).toMatch(/^9701/);
      expect(row.countryOfOrigin, row.slug).toBe('IN');
      expect(row.materialsDeclaration, row.slug).not.toBeNull();
      expect((row.materialsDeclaration ?? '').length, row.slug).toBeGreaterThan(0);
      expect(typeof row.isHandmadeDeclaration, row.slug).toBe('boolean');
      expect(row.netWeightGrams, row.slug).toBeGreaterThan(0);
      expect(row.customsValueUsdMinor, row.slug).toBeGreaterThan(0n);
    }
  });

  it('given AMENDMENT-02 §4, when ProductToySafety is read for all 43 rows, then NONE has a row — the child-safety facts moved to the 1:1 table (phase 35a) and no toy leaf exists, dormant not deleted', async () => {
    const rows = await db
      .select({ productId: productToySafety.productId })
      .from(productToySafety)
      .where(inArray(productToySafety.productId, PRODUCT_IDS));
    expect(rows).toEqual([]);
  });
});

describe('the 32 Pieces and their COAs (AC 9 — DM-08, canon #32)', () => {
  it('given every ONE_OF_A_KIND and SOLD_ARCHIVED Product, when Pieces and COAs are read, then exactly 32 of each, positional codes LO-P-0001…0032 / LO-COA-0001…0032, honest uniqueNotes, and exactly ONE soldOrderLineId set (06d)', async () => {
    const pieceRows = await db
      .select({
        id: piece.id,
        variantId: piece.variantId,
        pieceCode: piece.pieceCode,
        uniqueNotes: piece.uniqueNotes,
        coaId: piece.coaId,
        soldOrderLineId: piece.soldOrderLineId,
      })
      .from(piece)
      .where(and(inArray(piece.id, PIECE_IDS), isNull(piece.deletedAt)));
    expect(pieceRows).toHaveLength(32);

    const pad4 = (n: number) => String(n).padStart(4, '0');
    const expectedPieceCodes = SEED_PIECE_FIXTURES.map(({ n }) => `LO-P-${pad4(n)}`).sort();
    expect(pieceRows.map((row) => row.pieceCode).sort()).toEqual(expectedPieceCodes);

    for (const row of pieceRows) {
      expect(row.uniqueNotes ?? '').not.toBe('');
    }
    // 06d sold exactly one of the five SOLD_ARCHIVED Pieces through LO-10001; the other 31
    // (including the four sold before the site existed) honestly stay null (phase 06d §2.4).
    const soldRows = pieceRows.filter((row) => row.soldOrderLineId !== null);
    expect(soldRows).toHaveLength(1);
    expect(soldRows[0]?.id).toBe(seedPieceId(SOLD_PRODUCT_SLUG));
    expect(soldRows[0]?.soldOrderLineId).toBe(seedOrderLineId());

    const coaRows = await db
      .select({ id: coa.id, pieceId: coa.pieceId, coaNumber: coa.coaNumber })
      .from(coa)
      .where(
        and(
          inArray(
            coa.id,
            SEED_PIECE_FIXTURES.map(({ product: fixture }) => seedCoaId(fixture.slug)),
          ),
          isNull(coa.deletedAt),
        ),
      );
    expect(coaRows).toHaveLength(32);
    const expectedCoaNumbers = SEED_PIECE_FIXTURES.map(({ n }) => `LO-COA-${pad4(n)}`).sort();
    expect(coaRows.map((row) => row.coaNumber).sort()).toEqual(expectedCoaNumbers);

    // The 1:1 closes both ways: COA.pieceId and Piece.coaId agree (uq_coa_piece_id).
    const coaById = new Map(coaRows.map((row) => [row.id, row]));
    for (const { product: fixture } of SEED_PIECE_FIXTURES) {
      const pieceRow = pieceRows.find((row) => row.id === seedPieceId(fixture.slug));
      const coaRow = coaById.get(seedCoaId(fixture.slug));
      expect(pieceRow, fixture.slug).toBeDefined();
      expect(coaRow, fixture.slug).toBeDefined();
      expect(pieceRow?.coaId, fixture.slug).toBe(coaRow?.id);
      expect(coaRow?.pieceId, fixture.slug).toBe(pieceRow?.id);
    }

    // A Piece exists exactly for the ONE_OF_A_KIND + SOLD_ARCHIVED fixtures (27 + 5).
    const pieceProducts = new Set(
      SEED_PIECE_FIXTURES.map(({ product: fixture }) => fixture.availabilityType),
    );
    expect([...pieceProducts].sort()).toEqual(['ONE_OF_A_KIND', 'SOLD_ARCHIVED']);
    expect(
      SEED_PRODUCTS.filter(
        (fixture) =>
          fixture.availabilityType === 'ONE_OF_A_KIND' ||
          fixture.availabilityType === 'SOLD_ARCHIVED',
      ),
    ).toHaveLength(32);
  });
});

describe('the Edition and the sibling pairs (AC 10 — DM-13)', () => {
  it('given Edition LO-E-0001, when read, then editionSize 12 with exactly 4 members at Nos 1, 3, 7, 12, of which exactly one is SOLD_ARCHIVED', async () => {
    const editionRows = await db
      .select({ editionCode: edition.editionCode, editionSize: edition.editionSize })
      .from(edition)
      .where(and(eq(edition.id, seedEditionId()), isNull(edition.deletedAt)));
    expect(editionRows).toHaveLength(1);
    expect(editionRows[0]?.editionCode).toBe('LO-E-0001');
    expect(editionRows[0]?.editionSize).toBe(12);

    const rows = await loadSeedProducts();
    const members = rows.filter((row) => row.editionId !== null);
    expect(members).toHaveLength(4);
    for (const member of members) {
      expect(member.editionId).toBe(seedEditionId());
    }
    expect(members.map((row) => row.editionNumber ?? -1).sort((a, b) => a - b)).toEqual([
      1, 3, 7, 12,
    ]);
    expect(members.filter((row) => row.availabilityType === 'SOLD_ARCHIVED')).toHaveLength(1);
    // No Product carries an editionNumber without an editionId (also a DB CHECK).
    expect(rows.filter((row) => row.editionId === null && row.editionNumber !== null)).toEqual([]);
  });

  it('given the close-cousin links, when siblingOfProductId is read, then exactly the two pairs exist: hornbill → peacock, and evening aarti → the SOLD morning cows', async () => {
    const rows = await loadSeedProducts();
    const linked = rows
      .filter((row) => row.siblingOfProductId !== null)
      .map((row) => `${row.slug}>${String(row.siblingOfProductId)}`)
      .sort();
    expect(linked).toEqual(
      [
        `hornbill-in-the-flame-tree>${seedProductId('peacock-in-the-flame-tree')}`,
        `evening-aarti-with-lotus-garlands>${seedProductId('srinathji-with-the-morning-cows')}`,
      ].sort(),
    );
  });
});

describe('the phase-06 surfaces are exactly full (06c filled Media and Collections; 06d sold one Piece)', () => {
  it('given the seeded catalogue, when PIECE-owned Media and OrderLine are read against the seed ids, then zero Piece photography and exactly ONE OrderLine — the 06d sale, nothing more', async () => {
    // Scoped to seed-owned ids (06a trap #4): parallel test files plant their own Media /
    // Order fixtures, so bare table totals are asserted only by the human §7.3 check on a
    // fresh reset. Since 06c, PRODUCT Media and CollectionMember rows EXIST (covered by
    // seed-alt-text.test.ts / seed-collections.test.ts); PIECE-owned Media stays zero
    // FOREVER in the seed (phase 06c §3 — a Piece's own photographs are the Console's
    // job). Since 06d, LO-10001's OrderLine touches a seed variant; since 34b, nine
    // dashboard-fixture OrderLines reuse the sold product's variant as their reporting-only
    // `variantId` (DM-02) — ten in all, and LO-10001's is still exactly one of them.
    const pieceMediaRows = await db
      .select({ id: media.id })
      .from(media)
      .where(inArray(media.ownerId, PIECE_IDS));
    expect(pieceMediaRows).toEqual([]);

    const orderLineRows = await db
      .select({ id: orderLine.id })
      .from(orderLine)
      .where(inArray(orderLine.variantId, VARIANT_IDS));
    expect(orderLineRows).toHaveLength(10);
    expect(orderLineRows).toContainEqual({ id: seedOrderLineId() });
  });

  it('given the seed graph, when variants and inventory are counted, then all 46 of each exist — nothing beyond the fixture set', async () => {
    const variantRows = await db
      .select({ id: productVariant.id })
      .from(productVariant)
      .where(and(inArray(productVariant.id, VARIANT_IDS), isNull(productVariant.deletedAt)));
    expect(variantRows).toHaveLength(46);
    const inventoryRows = await db
      .select({ id: inventoryItem.id })
      .from(inventoryItem)
      .where(and(inArray(inventoryItem.variantId, VARIANT_IDS), isNull(inventoryItem.deletedAt)));
    expect(inventoryRows).toHaveLength(46);
  });
});
