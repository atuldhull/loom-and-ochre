import {
  PIECE_RESERVED,
  PIECE_RESERVED_MESSAGE,
  PIECE_SOLD_NOT_DELETABLE,
  PIECE_SOLD_NOT_DELETABLE_MESSAGE,
  RESTORED_PRODUCT_STATUS,
  pieceDeletionRefusal,
  productDeletionRefusal,
  redirectDecisionRequired,
} from '@repo/core/soft-delete';
import { describe, expect, it } from 'vitest';

/**
 * Phase 32d §6 — the PURE soft-delete rules. No database: every case is a statement about the
 * decision, fed the facts a repository would have read.
 */
describe('pieceDeletionRefusal — the sold and reserved rules (FR-STUDIO-051 / -053)', () => {
  it('given a Piece that is neither sold nor reserved, when the refusal is computed, then it may be deleted (null)', () => {
    expect(
      pieceDeletionRefusal({ hasSoldOrderLine: false, hasActiveReservation: false }),
    ).toBeNull();
  });

  it('given a sold Piece, when the refusal is computed, then it is PIECE_SOLD_NOT_DELETABLE with the verbatim FR-STUDIO-051 copy', () => {
    expect(pieceDeletionRefusal({ hasSoldOrderLine: true, hasActiveReservation: false })).toEqual({
      code: PIECE_SOLD_NOT_DELETABLE,
      message: PIECE_SOLD_NOT_DELETABLE_MESSAGE,
    });
    // The copy is a contract, not a paraphrase: assert its exact opening and its exact tail.
    expect(PIECE_SOLD_NOT_DELETABLE_MESSAGE).toContain('Sold pieces stay on the site.');
    expect(PIECE_SOLD_NOT_DELETABLE_MESSAGE).toContain(
      "'commission something similar' comes from.",
    );
  });

  it('given a reserved (not sold) Piece, when the refusal is computed, then it is PIECE_RESERVED', () => {
    expect(pieceDeletionRefusal({ hasSoldOrderLine: false, hasActiveReservation: true })).toEqual({
      code: PIECE_RESERVED,
      message: PIECE_RESERVED_MESSAGE,
    });
  });

  it('given a Piece that is BOTH sold and reserved, when the refusal is computed, then sold outranks reserved', () => {
    // A sold Piece is refused forever; whether it also happens to be reserved never matters.
    expect(pieceDeletionRefusal({ hasSoldOrderLine: true, hasActiveReservation: true })?.code).toBe(
      PIECE_SOLD_NOT_DELETABLE,
    );
  });
});

describe('productDeletionRefusal — sold PIECE, not merely historic orders (FR-STUDIO-052)', () => {
  it('given a Product owning a sold Piece, when the refusal is computed, then it is refused', () => {
    expect(productDeletionRefusal({ ownsSoldPiece: true })?.code).toBe(PIECE_SOLD_NOT_DELETABLE);
  });

  it('given a Product with historic orders but NO sold Piece, when the refusal is computed, then it may be deleted (null)', () => {
    // The customer's order page, invoice and COA still render from the OrderLine snapshots (DM-02),
    // so a batch with orders but no sold Piece is deletable — the sold Piece is the only blocker.
    expect(productDeletionRefusal({ ownsSoldPiece: false })).toBeNull();
  });
});

describe('the inverse of a delete, and the redirect requirement', () => {
  it('given a restore, when the target status is read, then it is DRAFT — never straight back to sale', () => {
    expect(RESTORED_PRODUCT_STATUS).toBe('DRAFT');
  });

  it('given a previously-published Product, when a delete is planned, then a redirect decision is required', () => {
    expect(redirectDecisionRequired({ wasPublished: true })).toBe(true);
  });

  it('given a never-published Product, when a delete is planned, then no redirect decision is required', () => {
    expect(redirectDecisionRequired({ wasPublished: false })).toBe(false);
  });
});
