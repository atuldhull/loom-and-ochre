import { db, pools } from '@repo/db';
import { orderLine, piece } from '@repo/db/schema';
import { seedOrderId, seedOrderLineId, SOLD_PRODUCT_SLUG } from '@repo/db/seed/data/orders';
import { SEED_PIECE_FIXTURES, seedPieceId } from '@repo/db/seed/data/pieces';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runSeedScript } from './run-seed-script';

/**
 * Phase 06d AC 6, 7 — the NN-04 round-trip in the seeded data, and the DB guard biting.
 * Real Postgres, no mocks (canon §Tests forbids mocking the database on NN-04 proofs).
 *
 * GUARD 2 (DM-07b, `uq_piece_sold_order_line_id`) is proven here both ways: the seeded
 * round-trip holds, and a SECOND Piece claiming the seeded OrderLine is refused by name.
 *
 * GUARD 1's partial unique index — `UNIQUE (pieceId) WHERE pieceId IS NOT NULL AND
 * isVoided = false` on OrderLine — DOES NOT EXIST IN THE TREE YET: migration 0014 records
 * in its own header that phase 25 owns that index and the isVoided trigger (also pinned by
 * _repo-state.md after 05c and by catalogue-constraints.test.ts, which found ZERO unique
 * indexes on OrderLine(pieceId)). The phase 06d file's AC 7 first half ("inserting a
 * second, non-voided OrderLine … raises a unique violation") therefore CANNOT pass today —
 * the tree wins; flagged loudly in the phase report rather than silently skipped. The
 * seeded DATA satisfies Guard 1's shape (exactly one non-voided OrderLine carries the
 * pieceId), so the index will land on phase 25 without a backfill.
 */

type PgError = { code?: string; constraint?: string; message?: string };

const SOLD_SLUGS = new Set([
  'tree-of-life-giclee-no-3',
  'raja-salhesh-in-procession',
  'the-first-forest',
  'srinathji-with-the-morning-cows',
  'hanuman-carries-the-mountain',
]);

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

describe('the NN-04 round-trip in the seeded data (AC 6)', () => {
  it('given the sold Piece, when read, then its soldOrderLineId is the seeded OrderLine and the OrderLine points back at it', async () => {
    const pieceRows = await db
      .select({ id: piece.id, soldOrderLineId: piece.soldOrderLineId })
      .from(piece)
      .where(and(eq(piece.id, seedPieceId(SOLD_PRODUCT_SLUG)), isNull(piece.deletedAt)));
    expect(pieceRows).toHaveLength(1);
    expect(pieceRows[0]?.soldOrderLineId).toBe(seedOrderLineId());

    const lineRows = await db
      .select({
        id: orderLine.id,
        orderId: orderLine.orderId,
        pieceId: orderLine.pieceId,
        isVoided: orderLine.isVoided,
      })
      .from(orderLine)
      .where(and(eq(orderLine.id, seedOrderLineId()), isNull(orderLine.deletedAt)));
    expect(lineRows).toHaveLength(1);
    expect(lineRows[0]?.pieceId).toBe(seedPieceId(SOLD_PRODUCT_SLUG));
    expect(lineRows[0]?.orderId).toBe(seedOrderId());
    expect(lineRows[0]?.isVoided).toBe(false);
  });

  it('given the 32 seeded Pieces, when soldOrderLineId is read across them, then EXACTLY one is sold and the other four SOLD_ARCHIVED Pieces are honestly null', async () => {
    // Scoped to the seed's deterministic ids (06a trap #4): parallel constraint tests plant
    // their own sold Pieces, so a bare-table "exactly one in the whole DB" is the human
    // §7 check on a fresh reset — where scoped and bare totals are the same number.
    const pieceIds = SEED_PIECE_FIXTURES.map(({ product: fixture }) => seedPieceId(fixture.slug));
    const rows = await db
      .select({ id: piece.id, soldOrderLineId: piece.soldOrderLineId })
      .from(piece)
      .where(and(inArray(piece.id, pieceIds), isNull(piece.deletedAt)));
    expect(rows).toHaveLength(32);

    const sold = rows.filter((row) => row.soldOrderLineId !== null);
    expect(sold).toHaveLength(1);
    expect(sold[0]?.id).toBe(seedPieceId(SOLD_PRODUCT_SLUG));

    // The other four were sold before the site existed — null is legal (the guard is a
    // partial unique over non-null values) and it is the honest state (phase 06d §2.4).
    for (const slug of SOLD_SLUGS) {
      if (slug === SOLD_PRODUCT_SLUG) continue;
      const row = rows.find((entry) => entry.id === seedPieceId(slug));
      expect(row, slug).toBeDefined();
      expect(row?.soldOrderLineId, slug).toBeNull();
    }
  });
});

describe('NN-04 Guard 2 bites on the seeded rows (AC 7 — DM-07b)', () => {
  it('given the seeded OrderLine already claimed by its Piece, when a SECOND Piece sets the same soldOrderLineId, then Postgres refuses with 23505 naming uq_piece_sold_order_line_id', async () => {
    // A failed UPDATE writes nothing, so this probes the LIVE seeded rows safely.
    let caught: PgError | undefined;
    try {
      await pools.poolUnpooled.query(`UPDATE "Piece" SET "soldOrderLineId" = $1 WHERE "id" = $2`, [
        seedOrderLineId(),
        seedPieceId('the-first-forest'),
      ]);
    } catch (error) {
      caught = error as PgError;
    }
    expect(
      caught,
      'expected uq_piece_sold_order_line_id to refuse a second claimant',
    ).toBeDefined();
    expect(caught?.code).toBe('23505');
    expect(caught?.constraint).toBe('uq_piece_sold_order_line_id');

    // …and the sold Piece still round-trips: nothing was clobbered by the refused write.
    const rows = await db
      .select({ soldOrderLineId: piece.soldOrderLineId })
      .from(piece)
      .where(eq(piece.id, seedPieceId(SOLD_PRODUCT_SLUG)));
    expect(rows[0]?.soldOrderLineId).toBe(seedOrderLineId());
  });

  it('given the sold Piece, when its own soldOrderLineId is re-affirmed to the same OrderLine, then the write is legal — a re-seed never trips the guard', async () => {
    await pools.poolUnpooled.query(`UPDATE "Piece" SET "soldOrderLineId" = $1 WHERE "id" = $2`, [
      seedOrderLineId(),
      seedPieceId(SOLD_PRODUCT_SLUG),
    ]);
    const rows = await db
      .select({ soldOrderLineId: piece.soldOrderLineId })
      .from(piece)
      .where(eq(piece.id, seedPieceId(SOLD_PRODUCT_SLUG)));
    expect(rows[0]?.soldOrderLineId).toBe(seedOrderLineId());
  });
});
