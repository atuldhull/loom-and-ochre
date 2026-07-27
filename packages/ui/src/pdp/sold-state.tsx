import type { PdpView } from '@repo/core';

import { AvailabilityModule } from './availability-module';

/**
 * The sold treatment's buy-box half (phase 9b §2.2; canon §5.2, PRD §11.7.1). The 40% ink scrim
 * on the hero lives with the gallery (the page passes it down); this file renders the sold badge
 * and the honest line.
 *
 * The recovery CTA is no longer here: in M1 (RELEASE-PLAN deviation D1) there is no commission
 * flow and no waitlist, so the sold buy box carries the SAME single enquiry CTA every other state
 * carries — `buy-box-dynamic.tsx` renders it (`EnquiryCta` → the contact page, carrying the
 * piece). ZERO add-to-cart controls anywhere in the DOM, in any state (AC-PDP-03).
 *
 * The line: the projection's sub-line IS canon §5.2's "This one found a home in {month year}."
 * (the month is `soldAt`'s, Asia/Kolkata). A sold Product with NO recorded `soldAt` — withdrawn
 * without a sale — says §11.7.1's other sentence instead of inventing a month.
 */

/** §11.7.1's "withdrawn without a sale" row, verbatim — the one sentence 9a does not carry. */
export const WITHDRAWN_LINE = 'This piece is no longer available.';

/** The sold availability module: badge + the honest line (found-a-home or withdrawn). */
export function SoldAvailability({ view }: { readonly view: PdpView }) {
  return (
    <AvailabilityModule
      availability={view.availability}
      subLineOverride={view.product.soldAt === null ? WITHDRAWN_LINE : null}
    />
  );
}
