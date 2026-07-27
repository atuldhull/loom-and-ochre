'use client';

import type { CtaState, Money } from '@repo/core';
import { useEffect, useRef, useState } from 'react';

import { EnquiryCta } from '../enquiry/enquiry-cta';
import { ImageFrame } from '../media/image-frame';
import { Price } from '../primitives/price';
import type { StickyBarVariant } from './buy-box-model';
import { usePdpSelection } from './pdp-selection';

/**
 * The sticky mobile buy bar (phase 9c §2.3; PRD §7.29 / §15.9, A11Y-006). Mobile only —
 * desktop's buy box is sticky instead (§7.1); a `min-width: 1024px` rule removes it and the
 * component also never mounts there.
 *
 * Appears ONLY once the primary CTA has scrolled out of the viewport ABOVE (an
 * IntersectionObserver on the buy box's CTA row) — never on first paint, and it hides again
 * the moment the CTA is back in view. `position: sticky` at the end of the document flow
 * (§15.9 — not `fixed`), so it settles into place and never covers the footer.
 *
 * It carries the hero thumbnail, the price (and the selected variant, as text) and — in M1
 * (RELEASE-PLAN deviation D1) — the single ENQUIRY CTA, the same one the buy box shows, read
 * from the shared selection context; never a second implementation, never a duplicate picker.
 * There is NO add-to-cart control in any state, and no "choose a size" gate (you do not pick a
 * variant to ask a question). The purchase CTAs return with the cart in M2 (phase 17).
 *
 * Hidden while phase 8's lightbox is open by reading the platform's own signal — the CSS
 * rule `:root:has(dialog:modal) .ui-sticky-bar { display: none }` (styles.css) — no second
 * state store (phase 9c §2.3).
 *
 * WCAG 2.4.11: while visible it sets `--sticky-bar-height` on `<html>`; every focusable
 * element in the PDP carries `scroll-margin-bottom: var(--sticky-bar-height)` (styles.css),
 * so a focused element is never obscured. Last in the DOM; not a focus trap.
 */

/** §15.9's declared thumbnail box: 40 × 50 (4:5), reserved by the frame (phase 15e). */
const THUMB_WIDTH = 40;
const THUMB_HEIGHT = 50;

export function StickyBuyBar({
  thumb,
  productSlug,
  sold,
  fallback,
  variants,
}: {
  /** A 40 × 50 hero thumbnail (4:5, §15.9) with its REAL alt text — or null when video-only. */
  readonly thumb: { readonly src: string; readonly alt: string } | null;
  readonly productSlug: string;
  readonly sold: boolean;
  /** The nothing-selected presentation: the server-resolved CTA + price range. */
  readonly fallback: {
    readonly cta: CtaState;
    readonly price: Money;
    readonly range: { readonly min: Money; readonly max: Money } | null;
  };
  readonly variants: readonly StickyBarVariant[];
}) {
  const { selectedVariantSlug, getCtaAnchor } = usePdpSelection();
  const [visible, setVisible] = useState(false);
  const barRef = useRef<HTMLDivElement | null>(null);

  // Mobile only: never mount the bar at >= lg (the CSS rule is the backstop).
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 1023.98px)');
    const update = () => setIsMobile(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (!isMobile) {
      setVisible(false);
      return;
    }
    const anchor = getCtaAnchor();
    if (anchor === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry === undefined) return;
        // "Scrolled out" means scrolled PAST (above the viewport). The huge bottom
        // rootMargin extends the observed region far below the viewport, so NOT
        // intersecting means exactly one thing: the CTA is ABOVE the viewport. A CTA
        // still below the fold on first paint stays "intersecting" and never summons the
        // bar (§7.29: not present on first paint) — and an instant jump from page-bottom
        // to page-top crosses the threshold and fires (a bare viewport root would see
        // ratio 0 → 0 and never call back).
        setVisible(!entry.isIntersecting);
      },
      { threshold: 0, rootMargin: '0px 0px 100000px 0px' },
    );
    observer.observe(anchor);
    return () => observer.disconnect();
  }, [isMobile, getCtaAnchor]);

  // WCAG 2.4.11: publish the bar's real height while it is on screen; zero when it is not.
  useEffect(() => {
    const root = document.documentElement;
    if (!visible) {
      root.style.removeProperty('--sticky-bar-height');
      return;
    }
    const bar = barRef.current;
    if (bar !== null) {
      root.style.setProperty('--sticky-bar-height', `${String(bar.offsetHeight)}px`);
    }
    return () => {
      root.style.removeProperty('--sticky-bar-height');
    };
  }, [visible]);

  if (!isMobile || !visible) return null;

  const selected = variants.find((variant) => variant.variantSlug === selectedVariantSlug) ?? null;
  const cta = selected?.cta ?? fallback.cta;

  return (
    <div className="ui-sticky-bar" ref={barRef} data-testid="sticky-buy-bar">
      {thumb !== null && (
        <ImageFrame
          source={{ ...thumb, width: THUMB_WIDTH, height: THUMB_HEIGHT }}
          seed={thumb.src}
          ratio="4 / 5"
          frameClassName="ui-sticky-bar__thumb"
        />
      )}
      <div className="ui-sticky-bar__info">
        {selected !== null ? (
          <Price value={selected.price} />
        ) : fallback.range !== null ? (
          <Price value={fallback.range.min} range={[fallback.range.min, fallback.range.max]} />
        ) : (
          <Price value={fallback.price} struck={sold} />
        )}
        {selected !== null && <span className="ui-sticky-bar__variant">{selected.title}</span>}
      </div>
      {/* M1 is enquiry-only (D1): one control in every state — the enquiry CTA → the contact
          page carrying the piece. No add-to-cart, no dead commission/waitlist route, no "choose
          a size" gate. A single control leaves no room for the secondary wa.me link; the contact
          page it lands on carries the WhatsApp handoff. */}
      <EnquiryCta
        slug={productSlug}
        label={cta.label}
        buttonClassName="ui-button ui-button--primary ui-button--lg ui-sticky-bar__cta"
        testId="sticky-bar-enquiry"
      />
    </div>
  );
}
