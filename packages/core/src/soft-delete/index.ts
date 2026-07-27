/**
 * core/soft-delete — the PURE rules of a soft delete (phase 32d §2.1, §1 file-placement note).
 *
 * `core/` may not import Drizzle, so this file holds only the DECISIONS — may this be deleted?
 * what is the inverse of a delete? which refusal, with which words? — and the SQL that acts on
 * them lives in the repositories (`db/repositories/product-delete`, `piece-delete`). A predicate
 * here is fed FACTS the repository read from Postgres; it never reads anything itself.
 *
 * Delete = set `deletedAt` + `deletedBy` + `deleteReason` (canon §6 rule 8). Nothing here, and
 * nothing the repositories do, ever issues a hard `DELETE` on a business row.
 */

/**
 * `FR-STUDIO-050` — a previously-PUBLISHED Product may never become a bare 404, so its delete
 * carries a redirect decision as an INPUT: send `/products/{old-slug}` somewhere, or mark it GONE
 * (a 410; the page is a later phase, this is only the data). A never-published Product needs no
 * decision — nothing ever linked to it.
 */
export type RedirectDecision =
  | { readonly mode: 'REDIRECT'; readonly targetProductId: string }
  | { readonly mode: 'GONE' };

/** A named domain refusal: a stable code and copy in the studio's first-person voice. */
export type DeletionRefusal = { readonly code: string; readonly message: string };

/**
 * `FR-STUDIO-051`, VERBATIM. A sold Piece is refused for deletion in every mode, forever, with no
 * override: its page is how people find the studio and where "commission something similar" starts.
 */
export const PIECE_SOLD_NOT_DELETABLE = 'PIECE_SOLD_NOT_DELETABLE';
export const PIECE_SOLD_NOT_DELETABLE_MESSAGE =
  'Sold pieces stay on the site. Its page stays up — struck-through price, the photographs, ' +
  "the story. It is how people find you, and it is where 'commission something similar' comes from.";

/**
 * `FR-STUDIO-053` — an `ACTIVE` Reservation means a live checkout holds this Piece; the live
 * checkout always wins and there is no override. [ASSUMPTION] `FR-STUDIO-053` names the rule but
 * not the exact words, so the copy is written here in the studio's voice and flagged for review.
 */
export const PIECE_RESERVED = 'PIECE_RESERVED';
export const PIECE_RESERVED_MESSAGE =
  "Someone is in the middle of buying this right now, so it can't be removed until their " +
  'checkout finishes. Try again once it does.';

/** The facts a Piece delete is decided against — both read from Postgres by the repository. */
export type PieceDeletionFacts = {
  readonly hasSoldOrderLine: boolean;
  readonly hasActiveReservation: boolean;
};

/**
 * The refusal for a Piece delete, or `null` when it may proceed. **Sold outranks reserved**: a
 * sold Piece is refused forever, so it never matters whether it also happens to be reserved.
 * Neither refusal has an override — a fresh step-up and a reason do not change this answer, which
 * is why this is a pure function of the two facts and nothing else.
 */
export function pieceDeletionRefusal(facts: PieceDeletionFacts): DeletionRefusal | null {
  if (facts.hasSoldOrderLine) {
    return { code: PIECE_SOLD_NOT_DELETABLE, message: PIECE_SOLD_NOT_DELETABLE_MESSAGE };
  }
  if (facts.hasActiveReservation) {
    return { code: PIECE_RESERVED, message: PIECE_RESERVED_MESSAGE };
  }
  return null;
}

/**
 * The refusal for a Product delete, or `null` when it may proceed. 05 §10.3.1's "refused if ever
 * sold" is shorthand and misleading (§2.2): the refusal is owning a Piece with a sold OrderLine,
 * NOT merely having historic OrderLines. A `LIMITED_STOCK` Product whose batch has orders but no
 * sold Piece may be deleted — the customer's order page, invoice and COA still render from the
 * OrderLine snapshots (DM-02). So the only fact that refuses is `ownsSoldPiece`.
 */
export function productDeletionRefusal(facts: { readonly ownsSoldPiece: boolean }): DeletionRefusal | null {
  if (facts.ownsSoldPiece) {
    return { code: PIECE_SOLD_NOT_DELETABLE, message: PIECE_SOLD_NOT_DELETABLE_MESSAGE };
  }
  return null;
}

/**
 * The inverse of a delete: a restored Product comes back as **DRAFT**, never straight back to
 * sale (§2.3). The owner republishes deliberately; a restore that returned a piece to `PUBLISHED`
 * could put a sold-out or half-corrected product back in front of customers by accident.
 */
export const RESTORED_PRODUCT_STATUS = 'DRAFT';

/**
 * Is a redirect decision REQUIRED for this delete? Only when the Product was ever published —
 * an unpublished Product has no indexed URL and no inbound links, so `GONE` and `REDIRECT` are
 * equally meaningless and the decision is simply not asked for (§2.2).
 */
export function redirectDecisionRequired(facts: { readonly wasPublished: boolean }): boolean {
  return facts.wasPublished;
}
