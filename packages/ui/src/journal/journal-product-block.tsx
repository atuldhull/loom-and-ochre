import { CTA_COPY } from '@repo/core';
import type { ProductCardView } from '@repo/core';

import { cn } from '../cn';
import { EnquiryCta } from '../enquiry/enquiry-cta';
import { ImageFrame } from '../media/image-frame';
import { Badge } from '../primitives/badge';
import { VisuallyHidden } from '../primitives/visually-hidden';
import { productCardBadgeVariant } from '../product-card/product-card';

/**
 * JournalProductBlock — a live Product embedded in a Journal Post (phase 14c §2C).
 *
 * Pure and framework-free: the app hands `image.src` already built by the Cloudinary adapter
 * (`ui/` never builds a vendor URL, canon §3) and the price already formatted once through
 * `core/money` (`ProductCardView.price` — no `Money`/`bigint` ever crosses into this component,
 * constraint 1). The badge copy and variant come from the ONE `product-card` mapping and
 * `core/catalog/badge.ts`, never a second table.
 *
 * There is NO cart until phase 17, so there is NO Add-to-cart control in ANY state — not a
 * disabled one, not a hidden one (phase 14c §2C / AC 4). The live block's only affordance is a
 * link to the PDP; the sold block adds ONE enquiry CTA (RELEASE-PLAN deviation D1).
 *
 * Sold (canon §5.2): the quiet 40% `color.scrim.sold` overlay (`aria-hidden`, decorative), a
 * visually-hidden `Sold.` in the DOM, the live price STILL shown (struck, never hidden — hiding it
 * reads as evasive), the honest "found a home" line, and — in M1 — a single ENQUIRY CTA to the
 * contact page carrying the piece (`EnquiryCta`). The dead `/commissions/request` + `/waitlist`
 * links are gone; the commission and waitlist flows do not exist in M1. Never red, never a stamp,
 * never a dead card, never a 404. The card links to the LIVE sold PDP.
 *
 * Layout (§5.1.18 mobile deltas): full-width in the reading flow below md — never sticky, never
 * fixed — with the price PERSISTENTLY visible (never revealed on tap); a two-column media/detail
 * split from md up. `width`/`height` on the `<img>` reserve its box (CLS 0.00); it is below the
 * fold, so `loading="lazy" decoding="async" fetchpriority="low"`.
 */

/** The CTA label on a LIVE block — a plain link to the PDP, the whole card is that link. */
export const SEE_PIECE_CTA = 'See this piece';

export type JournalProductImage = {
  readonly src: string;
  readonly srcSet: string | null;
  readonly sizes: string | null;
  /** Real, human-written alt text from the Media row (rule 5) — never the product title. */
  readonly alt: string;
  readonly width: number;
  readonly height: number;
};

export type JournalProductBlockProps = {
  /** The PDP link — `/products/{slug}`, live for a sold piece too. */
  readonly href: string;
  readonly title: string;
  /** `null` when there is no photograph yet — the ImageFrame motif is the placeholder (15e). */
  readonly image: JournalProductImage | null;
  /** The formatted price string (`ProductCardView.price`), shown in every state. */
  readonly price: string;
  readonly badge: string | null;
  readonly availabilityType: ProductCardView['availabilityType'];
  readonly isSold: boolean;
  /** Canon §5.2's "This one found a home in {Month Year}." — null when there is no recorded sale. */
  readonly soldLine: string | null;
  /** The piece's slug — the enquiry CTA's `?ref` (sold only). */
  readonly slug: string;
  /** `Setting.whatsappNumber` (D1) — the enquiry CTA's `wa.me` link; omitted when null. */
  readonly whatsappNumber: string | null;
};

export function JournalProductBlock({
  href,
  title,
  image,
  price,
  badge,
  availabilityType,
  isSold,
  soldLine,
  slug,
  whatsappNumber,
}: JournalProductBlockProps) {
  return (
    <figure className={cn('ui-journal-product', isSold && 'ui-journal-product--sold')}>
      <a className="ui-journal-product__link focus-on-image" href={href}>
        {/* Phase 15e: the ONE image component — the frame reserves the box and the motif is the
            placeholder when the piece has no photograph yet. */}
        <ImageFrame
          source={image}
          seed={slug}
          frameClassName="ui-journal-product__frame"
          imageClassName="ui-journal-product__image"
          loading="lazy"
          decoding="async"
          fetchPriority="low"
        >
          {/* Decorative overlay only — the sold state is ANNOUNCED by the visually-hidden text. */}
          {isSold && <span aria-hidden="true" className="ui-journal-product__scrim" />}
        </ImageFrame>
        <span className="ui-journal-product__meta">
          <span className="ui-journal-product__title text-heading-s text-ink-primary">{title}</span>
          {isSold && <VisuallyHidden>Sold.</VisuallyHidden>}
          <span className="ui-journal-product__price-row">
            {/* Sold: struck but STILL VISIBLE (canon §5.2). Live: persistently visible (§5.1.18). */}
            <span className={cn('ui-price', isSold && 'ui-price--struck')}>
              <span className="ui-price__amount">{price}</span>
            </span>
            {badge !== null && (
              <Badge variant={productCardBadgeVariant({ isSold, availabilityType })}>{badge}</Badge>
            )}
          </span>
          {isSold ? (
            soldLine !== null && (
              <span className="ui-journal-product__soldline text-body-s text-ink-secondary">
                {soldLine}
              </span>
            )
          ) : (
            // The affordance lives INSIDE the card link so a screen reader hears one link, not
            // two, to the same PDP; `aria-hidden` keeps it visual (the link's name is the card).
            <span aria-hidden="true" className="ui-journal-product__cta-hint">
              {SEE_PIECE_CTA}
            </span>
          )}
        </span>
      </a>
      {/* The recovery CTA is a SEPARATE link — it goes elsewhere than the PDP (§2C): to the
          contact page carrying the piece (D1), plus the WhatsApp handoff when the Setting is set. */}
      {isSold && (
        <div className="ui-journal-product__ctas">
          <EnquiryCta
            slug={slug}
            label={CTA_COPY.ENQUIRE}
            whatsappNumber={whatsappNumber}
            buttonClassName="ui-button ui-button--primary ui-journal-product__cta"
          />
        </div>
      )}
    </figure>
  );
}

/**
 * The degraded caption (phase 14c §2C / AC 3): a `productBlock` pointing at a deleted, unpublished
 * or unpriced Product renders THIS — a quiet line inside the prose measure, never a broken image,
 * never an empty card, never a throw. Copy is the journal's own ("no longer listed").
 */
export function JournalProductBlockCaption() {
  return (
    <p className="ui-journal-product__caption text-body-s text-ink-secondary">
      This piece is no longer listed.
    </p>
  );
}
