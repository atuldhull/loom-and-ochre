import { eq, sql } from 'drizzle-orm';

import type { Tx } from '../../human-codes';
import { piece } from '../../schema/catalogue';
import { coa } from '../../schema/fulfilment';
import { seedHumanCode, seedPrefix } from '../human-codes';
import { seedId } from '../ids';
import { defaultVariant, SEED_PRODUCTS, seedVariantId } from './products';
import type { SeedProduct } from './products';

/**
 * The 32 Pieces and their 32 COAs — phase 06b §2.1. A Piece exists for every ONE_OF_A_KIND
 * and every SOLD_ARCHIVED fixture (27 + 5), and for nothing else (DM-08 —
 * `trg_piece_requires_one_of_a_kind` enforces it). Every Piece has exactly one COA
 * (`uq_coa_piece_id`; canon #32 — mandatory for every ONE_OF_A_KIND Piece).
 *
 * `pieceCode` (LO-P-0001…LO-P-0032) and `coaNumber` (LO-COA-0001…LO-COA-0032) are
 * POSITIONAL: `n` is the fixture's position among the Piece-carrying Products in
 * SEED_PRODUCTS order, so the same fixture gets the same code on every machine, forever
 * (NFR-OPS-006). Never `nextHumanCode` — a sequence is not idempotent (phase 06a §2.2);
 * `advanceHumanCodeSequences` (LAST in the seed transaction) moves the real sequences past
 * these codes so the first runtime mint is LO-P-0033 / LO-COA-0033 / LO-E-0002.
 *
 * `soldOrderLineId` is null on ALL 32 in this phase — the Order that sells one of the five
 * SOLD_ARCHIVED Pieces is 06d's (phase 06b §2.1). The upsert deliberately never touches
 * `soldOrderLineId` (or `coaId`), so a later phase's writes survive a re-seed.
 */

export type SeedPieceFixture = {
  readonly product: SeedProduct;
  /** 1-based position — the `n` in LO-P-000n / LO-COA-000n. */
  readonly n: number;
};

export const SEED_PIECE_FIXTURES: readonly SeedPieceFixture[] = SEED_PRODUCTS.filter(
  (fixture) => fixture.piece !== null,
).map((fixture, index) => ({ product: fixture, n: index + 1 }));

export const seedPieceId = (productSlug: string): string => seedId('piece', productSlug);
export const seedCoaId = (productSlug: string): string => seedId('coa', productSlug);

/** Plant (or re-affirm) the 32 Piece rows, their 32 COAs, and the Piece → COA back-pointer. */
export async function seedPieces(tx: Tx): Promise<void> {
  const prefix = await seedPrefix(tx);

  const pieceRows = SEED_PIECE_FIXTURES.map(({ product: fixture, n }) => {
    const spec = fixture.piece;
    if (spec === null) throw new Error(`seed fixture ${fixture.slug} lost its piece spec`);
    return {
      id: seedPieceId(fixture.slug),
      variantId: seedVariantId(fixture.slug, defaultVariant(fixture).variantSlug),
      pieceCode: seedHumanCode(prefix, 'PIECE', n),
      uniqueDimensionsMmJson: spec.dimensionsMm,
      uniqueNotes: spec.uniqueNotes, // the honest flaw — never empty (NN-10)
      madeOn: null, // provenance dates are the owner's to record, not the seed's to invent
      photographedOn: null,
    };
  });
  await tx
    .insert(piece)
    .values(pieceRows)
    .onConflictDoUpdate({
      target: piece.id,
      set: {
        variantId: sql`excluded."variantId"`,
        pieceCode: sql`excluded."pieceCode"`,
        uniqueDimensionsMmJson: sql`excluded."uniqueDimensionsMmJson"`,
        uniqueNotes: sql`excluded."uniqueNotes"`,
        madeOn: sql`excluded."madeOn"`,
        photographedOn: sql`excluded."photographedOn"`,
        // coaId and soldOrderLineId are deliberately NOT re-affirmed: coaId is set below,
        // and the sale link is 06d's to write (NN-04 Guard 2 pairs it with the OrderLine).
      },
    });

  const coaRows = SEED_PIECE_FIXTURES.map(({ product: fixture, n }) => ({
    id: seedCoaId(fixture.slug),
    pieceId: seedPieceId(fixture.slug),
    coaNumber: seedHumanCode(prefix, 'COA', n),
    pdfAssetId: null, // the rendered certificate is phase 28's
    issuedAt: null,
    signedBy: null,
    orderId: null, // the sale is 06d's
  }));
  await tx
    .insert(coa)
    .values(coaRows)
    .onConflictDoUpdate({
      target: coa.id,
      set: {
        pieceId: sql`excluded."pieceId"`,
        coaNumber: sql`excluded."coaNumber"`,
      },
    });

  // Close the 1:1 both ways: Piece.coaId → COA.id (fk_piece_coaid, migration 0016). The COA
  // must exist before the pointer can be written, hence this second pass.
  for (const { product: fixture } of SEED_PIECE_FIXTURES) {
    await tx
      .update(piece)
      .set({ coaId: seedCoaId(fixture.slug) })
      .where(eq(piece.id, seedPieceId(fixture.slug)));
  }
}
