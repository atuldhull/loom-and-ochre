import type { ProductCardView } from '@repo/core';

import { ProductCard, type ProductCardMedia } from '../product-card/product-card';

/**
 * SimilarPiecesRail — phase 10C §2.4 (PRD §7.25 / FR-PDP-016, §16.5.2's permitted
 * scroll-snap rail #2).
 *
 * Server-rendered into the initial HTML, never a client fetch (PERF-003): three PLP product
 * cards (the phase-7 card, reused — never a second card) in a mobile scroll-snap track that
 * becomes a static 3-up grid at >= md, because a grid hides nothing. Every card's image box
 * reserves its 4:5 height, so the rail's CLS contribution is 0 by construction.
 *
 * The honesty rule (FR-PDP-016): EXACTLY three or nothing. Fewer than three qualifying
 * candidates means the caller does not render this module at all — and this component
 * enforces the same rule itself, so a partial rail is unrepresentable. No filler, no
 * unrelated objects, never a `SOLD_ARCHIVED` card (the repository already excludes them;
 * rendering one here would be the exact §7.25 failure).
 */

export const SIMILAR_HEADING = 'You might also like';
/** §7.25's sold special case — the commission funnel doing its job (canon §5.2). */
export const SIMILAR_HEADING_SOLD = 'Close to the one that sold';

/** How many cards the rail shows — FR-PDP-016's "exactly three". */
export const SIMILAR_RAIL_SIZE = 3;

export type SimilarRailCard = {
  readonly view: ProductCardView;
  /**
   * URLs built by the app through the media port (`ui/` never builds a vendor URL), or `null`
   * when there is no photograph to deliver — the ImageFrame motif is the card then (15e).
   */
  readonly primary: ProductCardMedia | null;
  readonly hoverSrc: string | null;
};

export function SimilarPiecesRail({
  sold,
  cards,
}: {
  /** Whether the CURRENT Product (the PDP being viewed) is SOLD_ARCHIVED. */
  readonly sold: boolean;
  readonly cards: readonly SimilarRailCard[];
}) {
  // Exactly three or absent — a two-card rail is a lie about the catalogue (§2.4).
  if (cards.length !== SIMILAR_RAIL_SIZE) return null;
  return (
    <section
      className="ui-similar-rail"
      data-testid="similar-pieces-rail"
      aria-labelledby="similar-pieces-heading"
    >
      <h2 id="similar-pieces-heading" className="ui-similar-rail__heading">
        {sold ? SIMILAR_HEADING_SOLD : SIMILAR_HEADING}
      </h2>
      <ul className="ui-similar-rail__track">
        {cards.map((card, index) => (
          <li key={card.view.id} className="ui-similar-rail__item">
            {/* index + 4: the rail sits below the fold, so every card image is lazy +
                async-decoded and none competes with the gallery hero for fetch priority
                (the card's own eager/LCP rules are written for grid position 0–3). */}
            <ProductCard
              view={card.view}
              primary={card.primary}
              hoverSrc={card.hoverSrc}
              index={index + 4}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
