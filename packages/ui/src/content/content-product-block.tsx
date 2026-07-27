import type { ReactNode } from 'react';

import { cn } from '../cn';
import { ImageFrame } from '../media/image-frame';
import { Badge } from '../primitives/badge';
import { productCardBadgeVariant } from '../product-card/product-card';

/**
 * The `/pages/*` productBlock presentation (phase 12D §2.3) — pure and framework-free, split
 * to honour PRD §18.5 R-1: the STATIC shell (title, image, link) can ride the 24-hour ISR
 * page; the price and availability live ONLY in the streamed dynamic hole (`children`), read
 * live from Postgres per request and height-reserved so they contribute 0 to CLS (R-3).
 *
 * `ui/` never builds a vendor URL (canon §3) — the app hands `image.src` already built by the
 * Cloudinary adapter. The commerce values are rendered by `ContentProductCommerce`, which
 * reuses the design system's own `Badge` and `ui-price` markup (no second price formatter, no
 * second badge table — §2.3).
 */

export type ContentProductImage = {
  readonly src: string;
  /** Real, human-written alt text from the Media row (rule 5) — never the product title. */
  readonly alt: string;
  readonly width: number;
  readonly height: number;
};

/** The static shell: image + title + link, with the streamed commerce hole as `children`. */
export function ContentProductBlock({
  href,
  title,
  image,
  children,
}: {
  readonly href: string;
  readonly title: string;
  /** `null` when there is no photograph yet — the ImageFrame motif is the placeholder (15e). */
  readonly image: ContentProductImage | null;
  readonly children: ReactNode;
}) {
  return (
    <figure className="ui-content-product">
      <a className="ui-link focus-on-image" href={href}>
        {/* Phase 15e: the ONE image component — one placeholder, everywhere. */}
        <ImageFrame
          source={image}
          seed={href}
          frameClassName="ui-content-product__frame"
          imageClassName="ui-content-product__image"
          loading="lazy"
          decoding="async"
        />
        <span className="ui-content-product__title text-heading-s text-ink-primary">{title}</span>
      </a>
      {/* R-3: the height-reserved dynamic hole. */}
      <div className="ui-content-product__commerce">{children}</div>
    </figure>
  );
}

/**
 * The streamed commerce values (price + availability badge) — rendered inside the Suspense
 * hole, from a LIVE Postgres read. Price is the formatted string built once in `core/money`
 * (via the PLP card's `toCard`); the badge copy and variant come from the same card mapping.
 */
export function ContentProductCommerce({
  price,
  badge,
  isSold,
  availabilityType,
}: {
  readonly price: string;
  readonly badge: string | null;
  readonly isSold: boolean;
  readonly availabilityType: Parameters<typeof productCardBadgeVariant>[0]['availabilityType'];
}) {
  return (
    <>
      <span className={cn('ui-price', isSold && 'ui-price--struck')}>
        <span className="ui-price__amount">{price}</span>
      </span>
      {badge !== null && (
        <Badge variant={productCardBadgeVariant({ isSold, availabilityType })}>{badge}</Badge>
      )}
    </>
  );
}

/** The Suspense fallback while the live commerce read resolves — same height, so CLS 0 (R-3). */
export function ContentProductCommerceSkeleton() {
  return <span aria-hidden="true" className="ui-content-product__commerce-skeleton" />;
}

/**
 * A productBlock pointing at a deleted, unpublished or missing Product degrades to THIS — a
 * quiet caption, never a broken block and never a 500 (§2.3 / AC 4).
 */
export function ContentProductBlockCaption() {
  return (
    <p className="ui-content-product__caption text-body-s text-ink-muted">
      This piece is no longer available.
    </p>
  );
}
