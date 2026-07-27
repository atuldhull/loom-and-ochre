import type { PdpEditionView } from '@repo/core';
import { BADGE_COPY, fillCopy } from '@repo/core';

/**
 * The edition strip (phase 9b §2.2; canon §5.1, PRD §7.3): `Edition of 12 · No. 7` and the
 * live `5 of 12 still available` count. Both numbers come off the `Edition` entity via
 * `getEditionAvailability`'s reading (`PdpEditionView.availableCount` = live member Products
 * not `SOLD_ARCHIVED`, canon §8.2 #42) — never a scalar on the Product (DM-13).
 *
 * The edition LINE is phase 8's `type.micro` accent line, MOVED here (still rendered exactly
 * once on the page); its string is `BADGE_COPY.badge.EDITION_OF` — the same characters the
 * badge renders (one copy home, AC-PLP-05).
 *
 * Canon §5.1 also wants the strip to link to the edition's sibling members; no sibling-member
 * read exists on the 9a `PdpRepository` (it carries counts only), so the strip is text this
 * phase — flagged in the 9b report rather than invented here.
 */
export function EditionStrip({ edition }: { readonly edition: PdpEditionView }) {
  const line = fillCopy(BADGE_COPY.badge.EDITION_OF, {
    editionSize: String(edition.editionSize),
    editionNumber: String(edition.editionNumber),
  });
  return (
    <div className="ui-edition-strip" data-testid="edition-strip">
      <p className="m-0 text-micro uppercase text-accent">{line}</p>
      <p className="m-0 text-body-s text-ink-secondary" data-testid="edition-availability">
        {`${String(edition.availableCount)} of ${String(edition.editionSize)} still available`}
      </p>
    </div>
  );
}
