import { whatsappEnquiryHref } from '@repo/core';

/**
 * The enquiry affordance (RELEASE-PLAN deviation D1). M1 is enquiry-only — nobody can buy
 * anything — so every purchase-shaped control on the site is replaced by this: a link that
 * lands the visitor on the real contact page, carrying the piece they came from, plus (when the
 * studio has published a WhatsApp number) the `wa.me` quick-link the deviation asks for.
 *
 * The contact route and its `?ref=` contract are 14f's, taken from disk. The `wa.me` URL is built
 * from `core/enquiry`'s ONE builder off `Setting.whatsappNumber` — never a literal (NN-07) — and
 * is simply absent when the Setting is absent. No SDK, no widget, no script on our origin.
 */

/** The contact route 14f built — a static segment ahead of the dynamic `/pages/[slug]`. */
export const CONTACT_PATH = '/pages/contact';

/** The enquiry destination for a piece: `/pages/contact?ref={slug}` (D1; `?ref` = product slug). */
export function contactHref(ref: string | null): string {
  return ref === null || ref === ''
    ? CONTACT_PATH
    : `${CONTACT_PATH}?ref=${encodeURIComponent(ref)}`;
}

/** The secondary WhatsApp link's label — the studio's own "WhatsApp is faster" voice. */
export const ENQUIRE_ON_WHATSAPP = 'Or message me on WhatsApp';

/**
 * A fragment, not a wrapper: each surface (buy box, sold state, spotlight, journal block, the
 * zero-results panel) has its own container — the buy box's, for one, is the sticky-bar
 * IntersectionObserver anchor — so the caller supplies the wrapper and this renders the links
 * inside it. `buttonClassName` lets each surface keep its existing button treatment (AC 8: no
 * visual regression beyond the removals).
 */
export function EnquiryCta({
  slug,
  label,
  whatsappNumber = null,
  buttonClassName = 'ui-button ui-button--primary ui-button--lg ui-buybox__cta',
  testId = 'enquiry-cta',
}: {
  readonly slug: string;
  readonly label: string;
  /** `Setting.whatsappNumber`, or `null`; the `wa.me` link is omitted when it is `null`. */
  readonly whatsappNumber?: string | null;
  readonly buttonClassName?: string;
  readonly testId?: string;
}) {
  const whatsappUrl = whatsappEnquiryHref({ whatsappNumber, productRef: slug });
  return (
    <>
      <a href={contactHref(slug)} className={buttonClassName} data-testid={testId}>
        <span className="ui-button__label">{label}</span>
      </a>
      {whatsappUrl !== null && (
        <a
          href={whatsappUrl}
          rel="noopener noreferrer"
          className="ui-enquiry-whatsapp ui-link ui-link--inline"
          data-testid="enquiry-whatsapp"
        >
          {ENQUIRE_ON_WHATSAPP}
        </a>
      )}
    </>
  );
}
