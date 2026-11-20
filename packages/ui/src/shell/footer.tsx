import { Button } from '../primitives/button';
import { describedBy, Field } from '../primitives/field';
import { CATEGORY_TREE, categoryHref } from '../nav/categories';

/**
 * The footer — FR-DS-087, FR-DS-088, FR-DS-089, FR-NAV-003.
 *
 * A server component. It has no state, and the newsletter form is deliberately inert this phase
 * (no `action`, no submit handler, no server action — that is phase 41).
 *
 * **FR-DS-088: no trust badges.** No shields, no padlocks, no "100% secure", no payment-network
 * logo soup. The trust signals on this site are a real return policy, a real human and the work
 * itself. A padlock graphic is what a shop shows when it has none of those.
 *
 * **Omitted on purpose, and flagged for the Lead PM, not forgotten:**
 *   - the studio's postal address and the legal/GST entity line — `[BLOCKED: OQ-01]`;
 *   - the GPSR / EU-Authorised-Representative block — `[BLOCKED: OQ-04]`.
 *     (The `/pages/gpsr` link is here; the *block* is not. Inventing an address is a lie that
 *      ships, and it would be printed on every EU listing.)
 *   - the currency switcher — phase 26. INR only, no picker.
 *   - "Track your order" — the PRD defines no guest-tracking route at v1 (only the token-signed
 *     `/orders/{signedToken}`), and inventing a slug is forbidden. Phase 28.
 *
 * The nine `/pages/*` slugs are all linked below and, as of phase 12E, every one resolves to a
 * real 200 page (FR-NAV-003). `Contact` (`/pages/contact`), `The maker` (`/studio`) and `Journal`
 * now resolve too. The dead M4 routes `/commissions` and `/trade` are removed (RELEASE-PLAN
 * deviation D1) — M1 links nothing to a route that does not exist.
 */

const NEWSLETTER_EMAIL_ID = 'newsletter-email';

export function Footer({
  brandName = null,
  studioEmail = null,
}: {
  /** For the copyright line; omitted when null. */
  brandName?: string | null;
  /** The studio's published address; omitted when null. */
  studioEmail?: string | null;
} = {}) {
  return (
    <footer className="ui-footer">
      <div className="ui-footer__inner">
        <div className="ui-footer__columns">
          <section className="ui-footer__column" aria-labelledby="footer-shop">
            <h2 className="ui-footer__heading" id="footer-shop">
              The shop
            </h2>
            {/* M1 is enquiry-only (RELEASE-PLAN deviation D1): `Commissions` and `Trade` (both M4)
                pointed at routes that do not exist and are removed. The category links resolve to
                real `/shop/[category]` routes. */}
            <ul className="ui-footer__links">
              {CATEGORY_TREE.map((l1) => (
                <li key={l1.slug}>
                  <a className="ui-footer__link" href={categoryHref(l1)}>
                    {l1.label}
                  </a>
                </li>
              ))}
            </ul>
          </section>

          <section className="ui-footer__column" aria-labelledby="footer-studio">
            <h2 className="ui-footer__heading" id="footer-studio">
              The studio
            </h2>
            <ul className="ui-footer__links">
              <li>
                {/* PRD §5.1.0.2 / WCAG 3.2.6 (Consistent Help): Contact is ALWAYS the first
                    item in The studio column, on every page and every checkout step. Phase 14
                    ships the route; today the link is an inert <a href> and a 404 behind it
                    is expected (12E §2.6). Do not move it. */}
                <a className="ui-footer__link" href="/pages/contact">
                  Contact
                </a>
              </li>
              <li>
                <a className="ui-footer__link" href="/studio">
                  The maker
                </a>
              </li>
              <li>
                <a className="ui-footer__link" href="/pages/events">
                  Exhibitions &amp; events
                </a>
              </li>
              <li>
                <a className="ui-footer__link" href="/journal">
                  Journal
                </a>
              </li>
              <li>
                <a className="ui-footer__link" href="/pages/about">
                  About
                </a>
              </li>
            </ul>
          </section>

          <section className="ui-footer__column" aria-labelledby="footer-help">
            <h2 className="ui-footer__heading" id="footer-help">
              Help
            </h2>
            <ul className="ui-footer__links">
              <li>
                <a className="ui-footer__link" href="/pages/shipping">
                  Shipping
                </a>
              </li>
              <li>
                <a className="ui-footer__link" href="/pages/returns">
                  Returns
                </a>
              </li>
              <li>
                <a className="ui-footer__link" href="/pages/care">
                  Care
                </a>
              </li>
              <li>
                <a className="ui-footer__link" href="/pages/faq">
                  FAQ
                </a>
              </li>
              <li>
                <a className="ui-footer__link" href="/pages/accessibility">
                  Accessibility
                </a>
              </li>
            </ul>
          </section>

          <section className="ui-footer__column" aria-labelledby="footer-practical">
            <h2 className="ui-footer__heading" id="footer-practical">
              Practical
            </h2>

            <NewsletterForm />

            <ul className="ui-footer__links">
              <li>
                <a className="ui-footer__link" href="/pages/privacy">
                  Privacy
                </a>
              </li>
              <li>
                <a className="ui-footer__link" href="/pages/terms">
                  Terms
                </a>
              </li>
              <li>
                <a className="ui-footer__link" href="/pages/gpsr">
                  GPSR
                </a>
              </li>
              {/* SEO-14 (phase 15b): the HTML sitemap is linked from the footer of every page —
                  it is the stable internal-link surface that keeps a retired Collection's pages
                  from being orphaned (IL-7). */}
              <li>
                <a className="ui-footer__link" href="/sitemap">
                  Sitemap
                </a>
              </li>
            </ul>
          </section>
        </div>

        {(brandName !== null || studioEmail !== null) && (
          <div className="ui-footer__bottom">
            {studioEmail !== null && (
              <p className="ui-footer__contact">
                Write to the studio:{' '}
                <a className="ui-footer__link" href={`mailto:${studioEmail}`}>
                  {studioEmail}
                </a>
              </p>
            )}
            {brandName !== null && (
              <p className="ui-footer__copyright">
                © {String(new Date().getFullYear())} {brandName}. All rights reserved. All artwork
                and images © the artist.
              </p>
            )}
          </div>
        )}
      </div>
    </footer>
  );
}

/**
 * FR-DS-089. The heading and the sentence are **locked copy** — they are not a draft.
 *
 * The consent checkbox ships **unticked**: it carries no pre-checked attribute of any kind, and it
 * never will (NN-01: nothing is ever pre-ticked to obtain consent). **There is no discount hook,
 * ever** — we do not bribe people onto a list with 10% off, because that devalues the price we ask
 * Julian to pay.
 */
function NewsletterForm() {
  return (
    <div className="ui-newsletter">
      <h3 className="ui-newsletter__heading">One letter a month, from the studio.</h3>
      <p className="ui-newsletter__body">
        New pieces before they go on Instagram, what is on the loom, and nothing else. Unsubscribe
        in one click.
      </p>

      {/* Inert this phase: no action, no method, no handler. Phase 41 gives it a server action. */}
      <div className="ui-newsletter__form">
        <Field
          id={NEWSLETTER_EMAIL_ID}
          label="Email"
          hint="I will only use this to send the letter."
          required
        >
          <input
            className="ui-input"
            id={NEWSLETTER_EMAIL_ID}
            type="email"
            name="email"
            autoComplete="email"
            aria-describedby={describedBy(NEWSLETTER_EMAIL_ID, { hint: true })}
          />
        </Field>

        <div className="ui-newsletter__consent">
          <input className="ui-checkbox" id="newsletter-consent" type="checkbox" name="consent" />
          <label className="ui-newsletter__consent-label" htmlFor="newsletter-consent">
            Yes, send me the letter. I can unsubscribe in one click.
          </label>
        </div>

        <Button
          type="button"
          variant="primary"
          size="md"
          id="newsletter-submit"
          disabled
          disabledReason="Not open yet — the newsletter goes live shortly."
        >
          Join the letter
        </Button>
      </div>
    </div>
  );
}
