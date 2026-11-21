'use client';

import { formatMoney } from '@repo/core';
import { useState, type ReactNode } from 'react';

import { cn } from '../cn';
import { EnquiryCta } from '../enquiry/enquiry-cta';
import { AvailabilityModule } from './availability-module';
import type { BuyBoxModel, BuyBoxVariantSnapshot } from './buy-box-model';
import { DeliveryPromiseLine } from './delivery-promise';
import { usePdpSelection } from './pdp-selection';
import { PdpPrice } from './price';
import { VariantSelector } from './variant-selector';

/**
 * The buy box's dynamic zone (phase 9c §2.4; RELEASE-PLAN deviation D1): price → availability →
 * variant selector → delivery line → the enquiry CTA → the ONE polite live region.
 *
 * M1 is ENQUIRY-ONLY. There is no cart, so there is no Add-to-cart control and no quantity
 * stepper anywhere in this DOM — not disabled, not hidden, not present (D1; the criterion 09b
 * already carried for a sold piece, now extended to every state). The projection collapses every
 * §7.8 state to a single `ENQUIRE` CTA (server-side, core/catalog/availability.ts), and this
 * component renders it as a link to the contact page carrying the piece. The stepper and the
 * purchase CTAs return with the cart in M2 (phase 17); `quantity-stepper.tsx` is kept for it.
 *
 * Selection still updates EVERYTHING from the already-loaded server snapshots — one `setState`,
 * one paint, no fetch, no navigation, no flash (§7-local FR-PDP-013). The client's only fact is
 * the selected `variantSlug`; price, badge, sub-line and promise are the server's pre-resolved
 * values for that slug (constraint 1 — never trust the client).
 *
 * Server-rendered too (this client component SSRs), so the initial HTML is byte-identical to 9b's
 * server rendering and hydration shifts nothing (CLS = 0).
 */

/**
 * The selection announcement (AC-PDP-26 — one polite region, announced once). Nothing in the PRD
 * locks this sentence; minimal and factual, flagged as an assumption in the report.
 */
export function selectionAnnouncement(snapshot: BuyBoxVariantSnapshot): string {
  const base = `Selected ${snapshot.title}. ${formatMoney(snapshot.price)}.`;
  return snapshot.availability.available > 0 ? base : `${base} Sold out.`;
}

export function BuyBoxDynamic({
  model,
  beforeCta = null,
  whatsappNumber = null,
}: {
  readonly model: BuyBoxModel;
  /**
   * Phase 10a §2.5 — server-rendered content that must sit in document order BEFORE the primary
   * CTA (the §12.4.2 variance line and its disclosure). A ReactNode prop so the prose rides the
   * server HTML, not this client chunk.
   */
  readonly beforeCta?: ReactNode;
  /** `Setting.whatsappNumber` (D1) — the enquiry CTA's `wa.me` link; omitted when null. */
  readonly whatsappNumber?: string | null;
}) {
  const selection = usePdpSelection(model.initialVariantSlug);
  const [status, setStatus] = useState('');

  const selected =
    model.snapshots.find((snapshot) => snapshot.variantSlug === selection.selectedVariantSlug) ??
    null;

  const availability = selected?.availability ?? model.unselected.availability;
  const deliveryPromise = selected?.deliveryPromise ?? model.unselected.deliveryPromise;
  const cta = availability.cta;

  function handleSelect(snapshot: BuyBoxVariantSnapshot): void {
    selection.select(snapshot.variantSlug);
    setStatus(selectionAnnouncement(snapshot)); // announced ONCE, in the one region below
  }

  return (
    <div
      // The --variants modifier scopes the CLS-0 height reservations (styles.css): only a page
      // whose surfaces can SWAP reserves the sub-line and delivery heights.
      className={cn('ui-buybox__dynamic', model.showSelector && 'ui-buybox__dynamic--variants')}
      data-testid="buybox-dynamic"
      data-selected-variant={selected?.variantSlug ?? undefined}
      // AC-PDP-18's SKU leg: structured data is phase 10's — until then the selected SKU's one
      // observable surface is this attribute, read from the same snapshot as the price.
      data-selected-sku={selected?.sku ?? undefined}
    >
      <PdpPrice
        price={selected?.price ?? model.unselected.price}
        compareAt={selected === null ? model.unselected.compareAtPrice : selected.compareAtPrice}
        range={model.sold || selected !== null ? null : model.unselected.range}
        struck={model.sold}
      />

      <AvailabilityModule availability={availability} subLineOverride={model.soldSubLineOverride} />

      {model.showSelector && (
        <VariantSelector
          axes={model.axes}
          snapshots={model.snapshots}
          selectedVariantSlug={selection.selectedVariantSlug}
          productSlug={model.slug}
          onSelect={handleSelect}
          announce={setStatus}
          registerPicker={selection.registerPicker}
        />
      )}

      {/* NONE (SOLD_ARCHIVED / nothing purchasable) renders no delivery line at all. On a
          multi-variant page the slot wrapper reserves one line so a swap shifts nothing. */}
      {model.showSelector ? (
        <div className="ui-buybox__delivery-slot">
          <DeliveryPromiseLine promise={deliveryPromise} />
        </div>
      ) : (
        <DeliveryPromiseLine promise={deliveryPromise} />
      )}

      {/* §12.4.2 / FR-PDP-606: above the CTA in document order, visible without interaction —
          never a footer, never a tab, never "read more". */}
      {beforeCta}

      {/* §7.29's IntersectionObserver target: the CTA row. In M1 it is the enquiry CTA in every
          state — available, sold, pre-order, out of stock (D1). */}
      <div ref={selection.registerCtaAnchor} className="ui-buybox__cta-row">
        <EnquiryCta slug={model.slug} label={cta.label} whatsappNumber={whatsappNumber} />
      </div>

      {/* How buying works (simple site): no cart — an enquiry, then a payment link by email. */}
      {availability.available > 0 && (
        <p className="ui-buybox__how-to-buy text-body-s text-ink-secondary" data-testid="how-to-buy">
          How buying works: send an enquiry, I confirm the painting is yours and email you a secure
          payment link. Free insured shipping within the US.
        </p>
      )}

      {/* The ONE polite live region for every buy-box status change (AC-PDP-26): variant
          selection announces HERE. */}
      <p role="status" className="sr-only" data-testid="buybox-status">
        {status}
      </p>
    </div>
  );
}
