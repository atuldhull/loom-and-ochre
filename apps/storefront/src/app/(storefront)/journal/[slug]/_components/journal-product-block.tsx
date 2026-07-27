import { productBlockSoldLine, type ProductBlockProjection } from '@repo/core';
import { JournalProductBlock, JournalProductBlockCaption } from '@repo/ui';

import { cardMedia } from '../../../../../lib/card-media';

/**
 * The app-side wrapper for a Journal Post `productBlock` (phase 14c §2C). It takes the already-
 * resolved `ProductBlockProjection` (from the ONE `findProductBlocks` Map the page read — never a
 * second read, SD-B) and renders the design-system block: a live shell + price/availability, the
 * sold treatment inline, or the quiet caption. Server-only: the projection never crosses into a
 * client component and no `Money`/`bigint` reaches the browser (constraint 1).
 *
 * `ui/` never builds a vendor URL (canon §3) — the Cloudinary URL is built HERE through the shared
 * `cardMedia` seam. The sold sub-line is derived from the ONE availability rule
 * (`productBlockSoldLine` → `resolveAvailability`), never a second copy of the sentence.
 */
export function JournalProductBlockSlot({
  projection,
  now,
  whatsappNumber,
}: {
  readonly projection: ProductBlockProjection;
  readonly now: Date;
  /** `Setting.whatsappNumber` (D1) — the sold block's enquiry CTA `wa.me` link; null omits it. */
  readonly whatsappNumber: string | null;
}) {
  // Deleted / unpublished / unpriced (or a malformed id) → the quiet caption (AC 3).
  if (projection.kind === 'UNAVAILABLE') return <JournalProductBlockCaption />;

  const { card, soldOn } = projection;
  const image = cardMedia(card.primaryImage);
  return (
    <JournalProductBlock
      href={`/products/${card.slug}`}
      title={card.title}
      // `null` when the DAM is unconfigured — the ImageFrame motif is the block (15e).
      image={image}
      price={card.price}
      badge={card.badge}
      availabilityType={card.availabilityType}
      isSold={card.isSold}
      soldLine={productBlockSoldLine(soldOn, now)}
      slug={card.slug}
      whatsappNumber={whatsappNumber}
    />
  );
}
