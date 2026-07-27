import { db, pools } from '@repo/db';
import { collectionMember, piece } from '@repo/db/schema';
import { SEED_COLLECTIONS, seedCollectionId } from '@repo/db/seed/data/collections';
import { seedOrderLineId, SOLD_PRODUCT_SLUG } from '@repo/db/seed/data/orders';
import { SEED_PIECE_FIXTURES, seedPieceId } from '@repo/db/seed/data/pieces';
import { inArray } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { runSeedScript, withoutSequenceLines } from './run-seed-script';

/**
 * Phase 06a AC 2 (NFR-OPS-006): given a seeded database, when the seed runs twice more
 * WITHOUT a reset, then the verify report — row counts, ids (via the digests), human codes —
 * is byte-identical. Written so 06b/06c/06d growing the data does not require rewriting the
 * test: the whole report is compared, not named lines.
 */

const COLLECTION_IDS = SEED_COLLECTIONS.map((entry) => seedCollectionId(entry.slug));
const EXPECTED_MEMBER_TOTAL = SEED_COLLECTIONS.reduce(
  (total, entry) => total + entry.memberSlugs.length,
  0,
);
const PIECE_IDS = SEED_PIECE_FIXTURES.map(({ product: fixture }) => seedPieceId(fixture.slug));

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('seed idempotency (AC 2, NFR-OPS-006)', () => {
  it(
    'given a seeded database, when the seed runs a second and a third time, then the verify report does not change by a byte',
    { timeout: 300_000 },
    async () => {
      const firstSeed = runSeedScript('index.ts');
      expect(firstSeed.stderr).toBe('');
      expect(firstSeed.status).toBe(0);
      const firstReport = runSeedScript('verify.ts');
      expect(firstReport.status).toBe(0);

      // The report proves it verified something, not an empty database.
      expect(firstReport.stdout).toContain('ASSERT category.total = 13 (expected 13) OK');
      expect(firstReport.stdout).toContain('ASSERT tag.total = 62 (expected 62) OK');
      // …and, since 06b, the whole catalogue: identical row counts, ids (digests) and
      // human codes (pieceCode/coaNumber digests, edition.code) across runs.
      expect(firstReport.stdout).toContain('ASSERT product.total = 43 (expected 43) OK');
      expect(firstReport.stdout).toContain('ASSERT piece.total = 32 (expected 32) OK');
      expect(firstReport.stdout).toContain('ASSERT coa.total = 32 (expected 32) OK');
      expect(firstReport.stdout).toContain('ASSERT variant.total = 46 (expected 46) OK');
      // …and, since 06c, the photography record and the six launch Collections.
      expect(firstReport.stdout).toContain('ASSERT media.total = 131 (expected 131) OK');
      expect(firstReport.stdout).toContain('ASSERT collection.total = 6 (expected 6) OK');
      // …and, since 06d, the Customer, the Order LO-10001 and its OrderLine.
      expect(firstReport.stdout).toContain('ASSERT customer.total = 1 (expected 1) OK');
      expect(firstReport.stdout).toContain('ASSERT order.total = 1 (expected 1) OK');
      expect(firstReport.stdout).toContain('ASSERT order.number = LO-10001 (expected LO-10001) OK');
      expect(firstReport.stdout).toContain('ASSERT orderline.total = 1 (expected 1) OK');
      expect(firstReport.stdout).toContain('ASSERT piece.soldOrderLineId.set = 1 (expected 1) OK');
      expect(firstReport.stdout).not.toContain('FAIL');

      const secondSeed = runSeedScript('index.ts');
      expect(secondSeed.stderr).toBe('');
      expect(secondSeed.status).toBe(0);
      const secondReport = runSeedScript('verify.ts');
      expect(secondReport.status).toBe(0);

      const thirdSeed = runSeedScript('index.ts');
      expect(thirdSeed.stderr).toBe('');
      expect(thirdSeed.status).toBe(0);
      const thirdReport = runSeedScript('verify.ts');
      expect(thirdReport.status).toBe(0);

      expect(withoutSequenceLines(secondReport.stdout)).toBe(
        withoutSequenceLines(firstReport.stdout),
      );
      expect(withoutSequenceLines(thirdReport.stdout)).toBe(
        withoutSequenceLines(firstReport.stdout),
      );

      // Phase 06c AC 1: after three seeds there is no duplicate CollectionMember — the row
      // count over the six launch Collections is exactly the fixture total, and every
      // (collectionId, productId) pair appears once.
      const memberRows = await db
        .select({
          collectionId: collectionMember.collectionId,
          productId: collectionMember.productId,
        })
        .from(collectionMember)
        .where(inArray(collectionMember.collectionId, COLLECTION_IDS));
      expect(memberRows).toHaveLength(EXPECTED_MEMBER_TOTAL);
      const pairs = memberRows.map((row) => `${row.collectionId}:${row.productId}`);
      expect(new Set(pairs).size).toBe(pairs.length);

      // Phase 06d AC 1: three seeds leave EXACTLY one Piece sold — the upsert never
      // re-affirms soldOrderLineId (06b's deliberate posture), and orders.ts re-claims the
      // same Piece with the same OrderLine id, so the NN-04 round-trip survives re-seeding.
      const soldPieceRows = await db
        .select({ id: piece.id, soldOrderLineId: piece.soldOrderLineId })
        .from(piece)
        .where(inArray(piece.id, PIECE_IDS));
      const soldRows = soldPieceRows.filter((row) => row.soldOrderLineId !== null);
      expect(soldRows).toHaveLength(1);
      expect(soldRows[0]?.id).toBe(seedPieceId(SOLD_PRODUCT_SLUG));
      expect(soldRows[0]?.soldOrderLineId).toBe(seedOrderLineId());
    },
  );
});
