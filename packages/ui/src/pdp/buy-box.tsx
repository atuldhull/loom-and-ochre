import type { DeliveryPromise, PdpView } from '@repo/core';

import { contactHref } from '../enquiry/enquiry-cta';
import { BuyBoxDynamic } from './buy-box-dynamic';
import { buildBuyBoxModel, type BuyBoxModel } from './buy-box-model';
import { EditionStrip } from './edition-strip';
import { SafetyLine } from './safety-line';
import { VariancePromise } from './variance-promise';

/**
 * The buy box (phases 9b §2.2 + 9c §2.4; PRD §7.1 zone 2): title · subtitle ·
 * edition-or-piece line · then the DYNAMIC zone (price · availability · variant selector ·
 * delivery line · quantity stepper · CTA · the one live region — `buy-box-dynamic.tsx`) ·
 * ask · the returns one-liner. Still exactly one `<h1>`, same DOM order (§15.8).
 *
 * One server read (`PdpView`, AC-PDP-02) drives every availability surface: the 9c model
 * (`buildBuyBoxModel`) pre-resolves EVERY variant's snapshot on the server, so selection
 * swaps surfaces atomically from the already-loaded payload — no fetch, no navigation
 * (phase 9c §1.1.2). Desktop sticky (`.ui-pdp__summary` at ≥ lg) until the reviews module —
 * reviews are phase 10's; the release-at-reviews boundary lands with them.
 */
export function BuyBox({
  view,
  model,
  fallbackDeliveryPromise = null,
  showUnderThreeWarning = false,
  whatsappNumber = null,
}: {
  readonly view: PdpView;
  /** The page passes its prebuilt model (shared with the sticky bar); tests may omit it. */
  readonly model?: BuyBoxModel;
  /** See `buildBuyBoxModel` — the purchasable promise when the SELECTED variant is not. */
  readonly fallbackDeliveryPromise?: DeliveryPromise | null;
  /**
   * Decided by `isNotSuitableUnder3` (core/catalog/toy-safety.ts, the ONE derivation) at the
   * call site, never here (phase 35b §2.3, replacing 10a's `requiresUnderThreeWarning` read).
   * Renders the line exactly once, before the primary CTA, above the fold at 390×844.
   */
  readonly showUnderThreeWarning?: boolean;
  /** `Setting.whatsappNumber` (D1) — threaded to the enquiry CTA; the `wa.me` link is absent
   *  when it is null (NN-07). */
  readonly whatsappNumber?: string | null;
}) {
  const { product, edition, pieceCode } = view;
  const resolvedModel = model ?? buildBuyBoxModel(view, fallbackDeliveryPromise);

  return (
    <section className="ui-buybox" aria-label="Purchase information" data-testid="buy-box">
      {/* §2.1: the FIRST thing in the buy box — before the title, so it clears the
          390×844 fold on every fixture (measured: after the header it lands ~30px under
          the fold); §12.4.2: persistent, non-dismissible, warning colour, never danger. */}
      {showUnderThreeWarning && <SafetyLine />}

      <header className="ui-buybox__header">
        <h1 className="font-display text-display-l">{product.title}</h1>
        {/* Omitted entirely when blank — no empty space (§7.3). */}
        {product.subtitle !== null && product.subtitle.trim() !== '' && (
          <p className="m-0 text-body-l text-ink-secondary">{product.subtitle}</p>
        )}
        {edition !== null ? (
          <EditionStrip edition={edition} />
        ) : pieceCode !== null ? (
          // §7.3: the thing Julian will quote in an email — never a UUID (DM-03). Renders on
          // SOLD_ARCHIVED PDPs too (honest provenance, the 8b posture).
          <p className="m-0 text-micro uppercase text-ink-muted">Piece {pieceCode}</p>
        ) : null}
      </header>

      <BuyBoxDynamic
        model={resolvedModel}
        whatsappNumber={whatsappNumber}
        beforeCta={
          // §12.4.2 / FR-PDP-606: the variance line sits ABOVE Add to cart in document
          // order, with its in-place `<button aria-expanded>` disclosure. A SOLD_ARCHIVED
          // PDP has no Add to cart and promises nothing about a future delivery — the
          // sold treatment keeps ZERO <button>s in the buy box (canon §5.2, the 9b pin).
          resolvedModel.sold ? null : <VariancePromise returnWindowDays={view.returnWindowDays} />
        }
      />

      {/* The §7.9 ask control's landing: 8b's colour note links to #ask. In M1 it resolves to the
          contact page carrying this piece (D1) — a real destination, not an inert anchor. */}
      <p className="m-0 text-body-s text-ink-secondary">
        <a id="ask" className="ui-link ui-link--inline" href={contactHref(product.slug)}>
          Ask me about this piece
        </a>{' '}
        — I reply from the studio within one working day.
      </p>

      {/* The returns ONE-LINER (§7.19's headline; FR-PDP-021). Phase 10a wires it to
          `Setting.returnWindowDays` (FR-PDP-006 — never a literal 14); the full returns
          MODULE lives in the body; /pages/returns is phase 12's route. */}
      <p className="m-0 text-body-s text-ink-secondary" data-testid="returns-one-liner">
        {view.returnWindowDays} days, no questions asked.{' '}
        <a className="ui-link ui-link--inline" href="/pages/returns">
          The full policy {'→'}
        </a>
      </p>
    </section>
  );
}
