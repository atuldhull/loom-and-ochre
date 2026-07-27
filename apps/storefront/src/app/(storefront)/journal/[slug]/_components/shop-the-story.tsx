import { isLiveProductBlock, type ProductBlockProjection } from '@repo/core';
import { ProductCard, ShopTheStoryRail } from '@repo/ui';

import { cardHoverSrc, cardMedia } from '../../../../../lib/card-media';

/**
 * The end-of-post shop-the-story rail (phase 14c §2D). It reads the SAME `findProductBlocks`
 * projections the inline blocks and the JSON-LD read — never a second query (SD-B) — keeping only
 * the LIVE ones (an `UNAVAILABLE` related id contributes no card, §2D). When nothing survives
 * (empty `relatedProductIds[]`, or every id `UNAVAILABLE`), the whole rail is omitted — never an
 * empty grid (AC 7).
 *
 * A sold related piece renders `ProductCard`'s own sold treatment (struck price, quiet scrim, `Sold`
 * badge) because the card IS the live projection. `ui/` never builds a vendor URL (canon §3) — the
 * Cloudinary URLs are built here through the shared `cardMedia` / `cardHoverSrc` seam.
 */
export function ShopTheStorySlot({
  projections,
}: {
  /** The related projections, in `relatedProductIds[]` order (LIVE and UNAVAILABLE mixed). */
  readonly projections: readonly ProductBlockProjection[];
}) {
  const live = projections.filter(isLiveProductBlock);
  if (live.length === 0) return null;

  return (
    <ShopTheStoryRail
      heading="Shop the story"
      journalHref="/journal"
      backLabel="More from the journal"
    >
      {live.map((projection, index) => (
        <li key={projection.productId}>
          <ProductCard
            view={projection.card}
            primary={cardMedia(projection.card.primaryImage)}
            hoverSrc={cardHoverSrc(projection.card.hoverImage)}
            index={index}
          />
        </li>
      ))}
    </ShopTheStoryRail>
  );
}
