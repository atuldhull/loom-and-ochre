import type { ProductCardView } from '@repo/core';
import { aspectClass } from '../media/aspect-class';

import { cn } from '../cn';
import { ImageFrame } from '../media/image-frame';
import { Badge, type BadgeVariant } from '../primitives/badge';

/**
 * ProductCard — PRD §6.14, phase 07c.
 *
 * The image is the card: 4:5, `radius.none`, `elevation.0`, no chrome. The whole card is ONE
 * `<a>` to the PDP; the wishlist slot beside it stays EMPTY until phase 14 (no heart, no
 * aria-label, no handler — §6.14.4 is deliberately not built here).
 *
 * Money discipline (constraint 1): `view.price` / `view.compareAtPrice` arrive as FORMATTED
 * STRINGS from the 7B repository. This component never formats, never compares and never sees a
 * number — the compare-at suppression (not strictly above the live price ⇒ `null`) was decided
 * once, in `toCard`, and is not re-implemented here.
 *
 * Image delivery is the caller's: `ui/` never builds a vendor URL (canon §3 — the builder lives
 * in adapters/cloudinary and the app maps `CardImage` → `ProductCardMedia`).
 */

/** The resolved image slice: URLs built by the app from `view.primaryImage` (never here). */
export type ProductCardMedia = {
  readonly src: string;
  readonly srcSet: string | null;
  readonly sizes: string | null;
  readonly alt: string;
  /** Intrinsic dimensions from the Media row — `width`/`height` on EVERY `<img>` (CLS 0). */
  readonly width: number;
  readonly height: number;
};

export type ProductCardProps = {
  readonly view: ProductCardView;
  /**
   * The resolved image, or `null` when there is none to deliver yet (no Media row, or the DAM is
   * unconfigured — phase 15e §2.1.2). `null` renders the designed placeholder motif in the same
   * 4:5 box; it is never an error and never a broken `<img>`.
   */
  readonly primary: ProductCardMedia | null;
  /**
   * The hover cross-fade URL (role priority decided by 7B). Applied as a CSS custom property
   * consumed ONLY inside a `:hover` rule, so the byte is never fetched until hover (UX-002).
   * `null` — a one-image card — renders no hover layer at all: no swap, no flicker (§2.1).
   */
  readonly hoverSrc: string | null;
  /** Grid position, 0-based: first 4 eager, card 1 `fetchpriority="high"` (§18.3.7). */
  readonly index: number;
};

/**
 * The badge variant for a card's availability — exported so the `/pages/*` `productBlock`
 * (phase 12D) renders the same badge the PLP card does, from the same mapping (no second
 * badge table). Takes just the two fields it needs, so a non-card caller need not build a
 * whole `ProductCardView`.
 */
export function productCardBadgeVariant(view: {
  readonly isSold: boolean;
  readonly availabilityType: ProductCardView['availabilityType'];
}): BadgeVariant {
  if (view.isSold) return 'sold';
  switch (view.availabilityType) {
    case 'ONE_OF_A_KIND':
      return 'one-of-one';
    case 'LIMITED_STOCK':
      return 'small-batch';
    case 'MADE_TO_ORDER':
      return 'made-to-order';
    case 'PRE_ORDER':
      return 'pre-order';
    case 'SOLD_ARCHIVED':
      return 'sold';
  }
}

/**
 * A painting is shown in its OWN shape, never cropped to a uniform box. The card carries an
 * aspect class (`ui-ar-<n>`, see media/aspect-class.ts — a class, because the CSP drops inline
 * styles) that sets `--ar`; the frame's aspect-ratio and the painting grid's justified rows
 * (equal height per row, width proportional to shape) both read it.
 * `wide` (wider than 1.15 : 1) only asks for a larger image, since a wide card is wider.
 */
const WIDE_RATIO = 1.15;

export function cardShape(primary: ProductCardMedia | null): { className: string; wide: boolean } {
  if (primary === null) return { className: aspectClass(0, 0), wide: false };
  return {
    className: aspectClass(primary.width, primary.height),
    wide: primary.height > 0 && primary.width / primary.height > WIDE_RATIO,
  };
}

export function ProductCard({ view, primary, hoverSrc, index }: ProductCardProps) {
  const titleId = `product-card-title-${view.id}`;
  const isLcpCandidate = index === 0;
  const eager = index < 4;
  const shape = cardShape(primary);
  // A wide card spans two grid columns, so it asks for a larger image than a 1-column card.
  const source =
    primary !== null && shape.wide
      ? { ...primary, sizes: '(min-width: 1024px) 66vw, (min-width: 768px) 100vw, 100vw' }
      : primary;

  return (
    <article
      className={cn(
        'ui-product-card',
        view.isSold && 'ui-product-card--sold',
        shape.wide && 'ui-product-card--wide',
        shape.className,
      )}
    >
      {/* §6.14.2: image + title + subtitle + price are ONE link; the full title is its
          accessible name (aria-labelledby), so 24 cards read as 24 titles, not 24 paragraphs. */}
      <a
        className="ui-product-card__link focus-on-image"
        href={`/products/${view.slug}`}
        aria-labelledby={titleId}
      >
        {/* Phase 15e: the ONE image component. The 4:5 box is reserved by the frame, and the
            motif behind the image IS the placeholder and the failure state (UX-008) — never a
            broken-image icon, never alt text painted across the card. */}
        <ImageFrame
          source={source}
          seed={view.id}
          frameClassName="ui-product-card__frame"
          imageClassName="ui-product-card__image"
          loading={eager ? 'eager' : 'lazy'}
          // §18.3.5: async decode on every NON-LCP image; the LCP candidate omits it — an
          // async decode on the LCP element can defer the paint.
          decoding={isLcpCandidate ? undefined : 'async'}
          fetchPriority={isLcpCandidate ? 'high' : undefined}
        >
          {hoverSrc !== null && (
            // A real (lazy) image through the one image component, revealed on hover by CSS. It
            // used to be a CSS custom property in an inline style, which the public CSP drops.
            <ImageFrame
              source={{
                src: hoverSrc,
                alt: '',
                width: primary?.width ?? 4,
                height: primary?.height ?? 5,
              }}
              seed={`${view.id}-hover`}
              decorative
              motif="none"
              frameClassName="ui-product-card__hover-frame"
              imageClassName="ui-product-card__hover"
              loading="lazy"
              decoding="async"
            />
          )}
          {view.isSold && <span aria-hidden="true" className="ui-product-card__scrim" />}
          {view.badge !== null && (
            <span className="ui-product-card__badge">
              <Badge variant={productCardBadgeVariant(view)}>{view.badge}</Badge>
            </span>
          )}
        </ImageFrame>
        <span className="ui-product-card__meta">
          <span id={titleId} className="ui-product-card__title">
            {view.title}
          </span>
          {/* Omitted ENTIRELY when blank — no empty row, no placeholder dash (§6.14.2). */}
          {view.subtitle !== null && view.subtitle.trim() !== '' && (
            <span className="ui-product-card__subtitle">{view.subtitle}</span>
          )}
          <span className="ui-product-card__price-row">
            {/* Sold: struck but STILL VISIBLE — hiding it reads as evasive (canon §5.2). */}
            <span className={cn('ui-price', view.isSold && 'ui-price--struck')}>
              <span className="ui-price__amount">{view.price}</span>
            </span>
            {/* Compare-at AFTER the live price, muted, struck. No percentage, no red (NN-01). */}
            {view.compareAtPrice !== null && (
              <s className="ui-product-card__compare-at">
                <span className="ui-price__amount">{view.compareAtPrice}</span>
              </s>
            )}
          </span>
        </span>
      </a>
      {/* Phase 07c §2.1: the wishlist DOM slot, empty and unstyled. Phase 14 fills it. */}
      <div className="card-actions" />
    </article>
  );
}
