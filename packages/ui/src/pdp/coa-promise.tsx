import type { PdpEditionView } from '@repo/core';

/**
 * The COA promise (phase 9b §2.2; PRD §7.20, FR-PDP-019): the piece code + the locked body
 * copy. Rendered ONLY for `ONE_OF_A_KIND` — never for `LIMITED_STOCK` (COAs exist only for
 * Pieces, DM-08) — and kept on a SOLD_ARCHIVED PDP that carries a Piece (§11.7.1: the sold
 * state removes nothing except add-to-cart). The caller enforces the condition; this file
 * only renders.
 *
 * The em dashes around the piece number are §7.20's own punctuation (literal U+2014). The
 * photograph of a signed COA card (§7.20's visual) has no asset yet — phase 28 owns the COA
 * PDF pipeline; the visual joins when a real card exists to photograph.
 *
 * PHASE 14g / RELEASE-PLAN DEVIATION D4: the copy used to promise "a PDF appears in your account
 * the day it ships". There IS no account in M1 (phase 41/M4) and no COA PDF pipeline until phase
 * 28, so that sentence promised two things that do not exist. It now describes what actually
 * happens: the signed card travels WITH the piece. When 28 ships the PDF and M4 ships accounts,
 * this paragraph gains a sentence — it does not get its old one back.
 */
export function CoaPromise({
  pieceCode,
  edition,
}: {
  readonly pieceCode: string;
  readonly edition: PdpEditionView | null;
}) {
  return (
    <section className="ui-coa-promise" data-testid="coa-promise" aria-labelledby="coa-heading">
      <h2 id="coa-heading" className="m-0 font-display text-heading-m">
        Its certificate
      </h2>
      <p className="m-0 text-body-m text-ink-primary">
        Every one-of-one piece leaves here with a certificate I sign by hand. It carries the title,
        the medium, the dimensions, the year, the piece number — <strong>{pieceCode}</strong> — and
        a photograph of the work. The card travels in the box with the piece — it is the
        certificate, not a copy of one, and it is signed before the box is sealed.
      </p>
      {edition !== null && (
        <p className="m-0 text-body-s text-ink-secondary">
          Signed and numbered{' '}
          <em>{`${String(edition.editionNumber)}/${String(edition.editionSize)}`}</em> on the back.
        </p>
      )}
      <p className="m-0 text-micro uppercase text-ink-muted">{pieceCode}</p>
    </section>
  );
}
