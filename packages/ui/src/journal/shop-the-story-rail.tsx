import type { ReactNode } from 'react';

import { ProductGrid } from '../product-card/product-grid';

/**
 * ShopTheStoryRail — the end-of-post commerce rail (phase 14c §2D; PRD §5.1.18 §6, §15.28).
 *
 * The maker's sign-off has already run; this is the "shop the story" step: the Products in the
 * post's `relatedProductIds[]`, as the design system's own `ProductCard`s, then one link back to
 * `/journal`. It is deliberately NOT a wall of "you may also like" — the caller passes only the
 * curated related pieces, and omits this whole component when there are none (never an empty grid).
 *
 * The grid is the `paintings` `ProductGrid`: 2-up mobile at 4:5, 3-up desktop (§15.28 / §5.1.18) —
 * and because the cards come from the same live projection the inline block reads, a sold piece
 * shows `ProductCard`'s own sold treatment here too (struck price, quiet scrim, `Sold` badge). The
 * caller composes the `<li><ProductCard/></li>` children so `ui/` builds no vendor URL (canon §3).
 */
export function ShopTheStoryRail({
  heading,
  journalHref,
  backLabel,
  children,
}: {
  readonly heading: string;
  readonly journalHref: string;
  readonly backLabel: string;
  /** The `<li><ProductCard/></li>` items — one per LIVE related Product. */
  readonly children: ReactNode;
}) {
  return (
    <section className="ui-shop-the-story" aria-labelledby="shop-the-story">
      <h2 id="shop-the-story" className="ui-shop-the-story__heading font-display text-heading-l">
        {heading}
      </h2>
      <ProductGrid variant="paintings" className="ui-shop-the-story__grid">
        {children}
      </ProductGrid>
      <p className="ui-shop-the-story__back text-body-m">
        <a className="ui-link ui-link--inline" href={journalHref}>
          {backLabel}
        </a>
      </p>
    </section>
  );
}
