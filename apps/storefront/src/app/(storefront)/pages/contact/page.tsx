import { nodeCryptoHash } from '@repo/adapter-local/node-crypto';
import { sanityContentPort } from '@repo/adapter-sanity/content-port';
import {
  buildContactPageJsonLd,
  createFormTokenService,
  serializeJsonLd,
  whatsappEnquiryHref,
  type ContentResult,
  type Page,
} from '@repo/core';
import {
  findProductBlocks,
  findVisibleProductIdBySlug,
} from '@repo/db/repositories/product-block';
import { settingsRepository, type ContactSettings } from '@repo/db/repositories/settings';
import {
  Breadcrumbs,
  Container,
  ImageFrame,
  PortableTextRenderer,
  type PortableTextResolvers,
} from '@repo/ui';
import type { Metadata } from 'next';
import { unstable_cache } from 'next/cache';
import { cache } from 'react';

import { CONTACT_FORM_ID } from '../../../../actions/enquiry-create';
import { env } from '../../../../env';
import { cardMedia } from '../../../../lib/card-media';
import { buildRouteMetadata } from '../../_seo/metadata';
import { ContactForm } from './_components/contact-form';
// The copy button (§5.1.24 section 4). A tiny client island — the only client JS this page adds
// beyond the form itself, and it is OUR code: no third-party script enters the inventory.
import { CopyEmailButton } from './_components/copy-email-button';

/**
 * `/pages/contact` — the contact page (phase 14f; PRD §5.1.24 `PAGE-025`, FLOW-12, §17.11).
 *
 * **A STATIC ROUTE SEGMENT, NOT `/pages/[slug]`** (§1.2, §5 AC 11). `PAGE-025` and §17.11's CI
 * fixture list both name `/pages/contact`, and phase 12 explicitly deferred it ("not among the
 * nine"). Next resolves a static segment ahead of a sibling dynamic one, and phase 12's
 * `/pages/[slug]` is closed to the NINE launch slugs — `contact` is not among them, so it
 * neither pre-renders nor 404s this route first. Verified, and flagged in the 14f report.
 *
 * **`AC-CONT-01` — THIS ROUTE IS WHAT MAKES THE FOOTER LINK RESOLVE.** `SiteFooter` has rendered
 * `Contact` as the first item in *The studio* column on every page since phase 02 (A11Y-209,
 * WCAG 3.2.6), and the error pages have carried `Write to the studio` since phase 12e — all of
 * them 404ing, knowingly. Nothing about those links changed in this phase: no second link was
 * added and the existing one did not move. Only the destination came into existence.
 *
 * WHAT COMES FROM WHERE, and why the page cannot be taken down by any of it (§8, canon §13.9):
 *   - **the FORM, the seven topics, the four deflection cards, the accessibility line** — this
 *     route. `/pages/contact` is the site's safety valve: every error state routes here. The
 *     parts that make it WORK must not depend on the CMS being reachable, so they do not.
 *   - **the SLA line, the studio hours, the email, the WhatsApp number, the Instagram handle and
 *     the postal address** — `Setting` rows, read live (NN-07). A missing row OMITS that handoff:
 *     no crash, no empty row, no literal fallback (AC 14). The SLA rows are the SAME two the
 *     acknowledgement email quotes, so the page and the mail can never publish different
 *     promises (FLOW-12.6).
 *   - **the editorial preamble** — the Sanity `PAGE:contact` document, tag-cached under
 *     `page:contact` exactly as every other content route. Absent or degraded ⇒ the preamble is
 *     omitted and everything else renders. Sanity is on its honest UNCONFIGURED default today,
 *     so that is the live path, and it is correct current state rather than a defect.
 *
 * `force-dynamic`, for the same reason `/studio` and `/pages/[slug]` are: the `Setting` reads and
 * the form's signed render token must be per-request. A cached token would hand every visitor
 * the same timestamp and the <1.5 s timing check would start refusing real people.
 *
 * NO THIRD-PARTY SCRIPT, SDK OR WIDGET on this route (constraint 3, FLOW-12.7, PERF-201). The
 * WhatsApp and Instagram handoffs are plain `<a href rel="noopener noreferrer">` links. There is
 * no CAPTCHA and no challenge widget — WCAG 2.2 3.3.8 is satisfied by there being no test at all.
 */

export const dynamic = 'force-dynamic';

/** The Sanity `PAGE` slug for the editorial preamble. The ROUTE is its own static segment. */
const CONTACT_PAGE_SLUG = 'contact';

const CONTACT_REVALIDATE_SECONDS = 86_400;

/**
 * The preamble is PROSE ONLY. An `imageBlock` or a `productBlock` in the contact document
 * renders NOTHING: this page sells nothing and §3 forbids building a second product block here.
 * (An unknown block already renders nothing and never throws — 12D.)
 */
const PREAMBLE_RESOLVERS: PortableTextResolvers = {
  renderImageBlock: () => null,
  renderProductBlock: () => null,
};

/** The visible `<h1>`. Route-owned: this page must render with the CMS unreachable. */
const PAGE_TITLE = 'Write to the studio';

/** The `ContactPage` description, and the `<meta name="description">` when Sanity is silent. */
const PAGE_DESCRIPTION =
  'Write to the studio to buy a painting, ask about an order or a return, or commission a piece. Preeti reads every message herself.';

/**
 * The 12D `DegradedRead` posture, verbatim: a degraded read must NEVER enter the cache, or the
 * outage is frozen in for a day after the CMS recovers. Throwing keeps the key empty.
 */
class DegradedRead extends Error {
  constructor(readonly result: ContentResult<Page>) {
    super('degraded contact-page read — not cached');
    this.name = 'DegradedRead';
  }
}

/** The ONE content read, deduped between `generateMetadata` and the body. No second fetch path. */
const loadContactPage = cache(async (): Promise<ContentResult<Page>> => {
  const readLive = (): Promise<ContentResult<Page>> => sanityContentPort.getPage(CONTACT_PAGE_SLUG);
  try {
    const cached = await unstable_cache(
      async () => {
        const result = await readLive();
        if (result.degraded) throw new DegradedRead(result);
        return result;
      },
      ['content-page', CONTACT_PAGE_SLUG],
      { tags: [`page:${CONTACT_PAGE_SLUG}`], revalidate: CONTACT_REVALIDATE_SECONDS },
    )();
    return cached.degraded ? readLive() : cached;
  } catch (error) {
    return error instanceof DegradedRead ? error.result : readLive();
  }
});

/**
 * The `Setting` reads, deduped per request. A read that THROWS degrades to "every handoff
 * absent" rather than taking the page down — the form is what this page is for, and it does not
 * need a single one of these rows to work (§8).
 */
const loadContactSettings = cache(async (): Promise<ContactSettings> => {
  try {
    return await settingsRepository.getContactSettings();
  } catch {
    return {
      enquirySlaLine: null,
      studioHoursLine: null,
      studioEmail: null,
      whatsappNumber: null,
      instagramHandle: null,
      studioPostalAddress: null,
      studioLanguages: [],
    };
  }
});

export async function generateMetadata(): Promise<Metadata> {
  const result = await loadContactPage();
  const page = result.data;
  // §5.1.24: index, follow. Self-canonical — `?ref` never enters the canonical URL.
  return buildRouteMetadata('/pages/contact', undefined, {
    // §5.1.24 SEO: `Contact the studio — {{BRAND}}`. 34g/NN-07: the brand is a `Setting`, read live.
    title: `${page?.seoTitle ?? 'Contact the studio'} · ${await settingsRepository.brandName()}`,
    description: page?.seoDescription ?? PAGE_DESCRIPTION,
  });
}

/**
 * §2B.2 — "Route the question first": FOUR deflection cards, BEFORE the form.
 *
 * The deflection rate is a real product metric (§5.1.24 Analytics): if most contacts are "where
 * is my order", the order-status page has failed. The honest thing is to answer before asking
 * someone to write.
 *
 * PHASE 14g / RELEASE-PLAN DEVIATION D1 — THREE OF THESE FOUR USED TO BE LINKS TO NOTHING.
 * 14f linked `/orders` (phase 28), `/commissions` and `/trade` (phase 43, M4) on the grounds
 * that "a 404 in dev is the honest state". It is not: a deflection card exists to spare the
 * visitor a message, and one that 404s costs them the message AND their patience — on the one
 * page the whole of M1 depends on. A card now carries a link only when the destination exists;
 * the rest state the answer and let the form below (which has `A commission` and `Trade or
 * bulk` among its seven topics) do the routing. The links come back with their phases.
 */
const DEFLECTIONS: readonly { question: string; href: string | null; answer: string }[] = [
  {
    question: 'How do I buy a painting?',
    href: null,
    answer:
      'Press “Enquire” on the painting. I confirm it is still available and email you a secure payment link. Once it is paid, it ships within three working days.',
  },
  {
    question: 'Where is my order?',
    href: null,
    answer:
      'When it ships you get a tracking number by email. Can’t find it? Reply to that email and I will look it up.',
  },
  {
    question: 'Can I return it?',
    href: '/pages/returns',
    answer: 'Fourteen days, and I pay the return postage on anything damaged.',
  },
  {
    question: 'Can you make me something?',
    href: null,
    answer:
      'Often, yes. Choose “A commission” below and tell me the room, the size and the date you need it by.',
  },
];

function DeflectionCards() {
  return (
    <section aria-labelledby="contact-deflections" className="ui-contact-deflections-section">
      <h2 id="contact-deflections" className="font-display text-heading-m text-ink-primary">
        This might be quicker
      </h2>
      {/* §5.1.24 mobile delta: 2×2 on mobile. The grid does that at every width below `md`. */}
      <ul className="ui-contact-deflections">
        {DEFLECTIONS.map((card) => (
          <li key={card.question} className="ui-contact-deflection">
            <h3 className="text-heading-s text-ink-primary">
              {card.href === null ? (
                // D1: no destination exists, so there is no link — never an inert anchor, which
                // is the same lie in a smaller font. The answer itself is the deflection.
                card.question
              ) : (
                <a className="ui-link ui-link--standalone" href={card.href}>
                  {card.question}
                </a>
              )}
            </h3>
            <p className="mt-2 text-body-s text-ink-secondary">{card.answer}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * §2B.4 — "Other ways". Every one of these comes from a `Setting` row, and **a missing row
 * simply omits that handoff** (AC 14): no crash, no empty row, no literal fallback, no invented
 * address. There is NO PHONE NUMBER at v1 (§5.1.24: one she cannot answer is worse than none).
 *
 * The WhatsApp and Instagram handoffs are plain links with `rel="noopener noreferrer"` — **no
 * SDK, no widget, no script** (FLOW-12.7, constraint 3). The public script inventory is
 * byte-for-byte unchanged by this page.
 */
function OtherWays({
  settings,
  whatsappUrl,
}: {
  readonly settings: ContactSettings;
  readonly whatsappUrl: string | null;
}) {
  const address = settings.studioPostalAddress;
  const addressLines =
    address === null
      ? []
      : [
          address.streetAddress,
          address.addressLocality,
          address.addressRegion,
          address.postalCode,
          address.addressCountry,
        ].filter((line): line is string => line !== null);

  return (
    <section aria-labelledby="contact-other-ways" className="ui-contact-other">
      <h2 id="contact-other-ways" className="font-display text-heading-m text-ink-primary">
        Other ways to reach me
      </h2>

      {settings.studioEmail !== null ? (
        <div className="ui-contact-other__item">
          <h3 className="text-heading-s text-ink-primary">Email</h3>
          {/* §5.1.24's [ASSUMPTION], honoured: the address as TEXT (a bare `mailto:` opens a
              broken desktop client for a lot of people) with a copy button — AND also a
              `mailto:` link for everyone it does work for. Both, never one. */}
          <p className="mt-2 text-body-m text-ink-primary">
            <a className="ui-link ui-link--inline" href={`mailto:${settings.studioEmail}`}>
              {settings.studioEmail}
            </a>
          </p>
          <CopyEmailButton email={settings.studioEmail} />
        </div>
      ) : null}

      {whatsappUrl !== null ? (
        <div className="ui-contact-other__item">
          <h3 className="text-heading-s text-ink-primary">WhatsApp</h3>
          <p className="mt-2 text-body-s text-ink-secondary">
            {/* FLOW-12.3: the form carries the SLA; the handoffs carry a quieter, honest line. */}
            Aarti answers these from her phone, between making things.
          </p>
          <p className="mt-2 text-body-m">
            <a
              className="ui-link ui-link--external"
              href={whatsappUrl}
              rel="noopener noreferrer"
              target="_blank"
            >
              Message the studio on WhatsApp
            </a>
          </p>
        </div>
      ) : null}

      {settings.instagramHandle !== null ? (
        <div className="ui-contact-other__item">
          <h3 className="text-heading-s text-ink-primary">Instagram</h3>
          <p className="mt-2 text-body-m">
            <a
              className="ui-link ui-link--external"
              href={`https://www.instagram.com/${settings.instagramHandle}/`}
              rel="noopener noreferrer"
              target="_blank"
            >
              @{settings.instagramHandle}
            </a>
          </p>
        </div>
      ) : null}

      {addressLines.length > 0 ? (
        <div className="ui-contact-other__item">
          <h3 className="text-heading-s text-ink-primary">By post</h3>
          <address className="ui-contact-address mt-2 text-body-m text-ink-secondary">
            {addressLines.map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))}
          </address>
        </div>
      ) : null}
    </section>
  );
}

type EnquiryPiece = {
  readonly slug: string;
  readonly title: string;
  readonly price: string;
  readonly image: ReturnType<typeof cardMedia>;
};

async function loadEnquiryPiece(slug: string): Promise<EnquiryPiece | null> {
  try {
    const id = await findVisibleProductIdBySlug(slug);
    if (id === null) return null;
    const projection = (await findProductBlocks([id], env.NEXT_PUBLIC_DEFAULT_CURRENCY)).get(id);
    if (projection?.kind !== 'LIVE') return null;
    const card = projection.card;
    return { slug: card.slug, title: card.title, price: card.price, image: cardMedia(card.primaryImage) };
  } catch {
    return null;
  }
}

export default async function ContactRoute({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [result, settings, params] = await Promise.all([
    loadContactPage(),
    loadContactSettings(),
    searchParams,
  ]);

  // `?ref` — A PRODUCT SLUG in this phase (FLOW-12.4). It is NOT `?ref={signedToken}`, the
  // order-status deep link (`AC-CONT-04`): that page is phase 28, and the param COLLISION is
  // flagged in the 14f report. Read here only to pass through the form; it is resolved to a
  // `productId` SERVER-SIDE, by slug, inside the mutation — never taken from the client as an id.
  const rawRef = params['ref'];
  const productRef = typeof rawRef === 'string' && rawRef !== '' ? rawRef : null;

  // "You're asking about" — show the piece the visitor came from, so the enquiry has its context
  // on screen (picture, title, price). Any failure simply omits the panel; the form still works.
  const enquiryPiece = productRef === null ? null : await loadEnquiryPiece(productRef);

  // The signed render token, issued PER REQUEST from the server clock. The honeypot's field name
  // is derived from the same instant and rotates every UTC day, so a bot cannot hard-code it.
  const formTokens = createFormTokenService(nodeCryptoHash, env.FORM_HONEYPOT_PEPPER);
  const { fieldName, token } = formTokens.issueFormToken(CONTACT_FORM_ID, new Date());

  // FLOW-12.7: a plain `wa.me` link, pre-filled with context. No API, no SDK, no script.
  // Phase 14g moved the builder into `core/enquiry` so this page and every enquiry CTA on the
  // site share ONE message and ONE number — they cannot drift apart (D1).
  const whatsappUrl = whatsappEnquiryHref({
    whatsappNumber: settings.whatsappNumber,
    productRef,
  });

  // §2D: ONE `@graph`, ONE script, server-rendered into the initial HTML (SD-A/SD-C). The
  // `contactPoint` and the address are the SAME `Setting` values rendered above (SD-B) — when a
  // row is absent, the page omits the handoff and so does the markup. Phase 49's CSP adds the
  // nonce to this tag; there is no nonce seam in the tree yet, so it renders without one, which
  // is the posture every other JSON-LD emitter in this repo already takes.
  const jsonLd = serializeJsonLd(
    buildContactPageJsonLd({
      brandName: await settingsRepository.brandName(),
      siteUrl: env.NEXT_PUBLIC_SITE_URL,
      pageName: PAGE_TITLE,
      description: result.data?.seoDescription ?? PAGE_DESCRIPTION,
      studioEmail: settings.studioEmail,
      availableLanguages: settings.studioLanguages,
      postalAddress: settings.studioPostalAddress,
    }),
  );

  const preamble = result.data;

  return (
    <Container width="prose" className="py-12 md:py-16">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      <div className="mb-8">
        <Breadcrumbs
          items={[
            { label: 'Home', href: '/' },
            { label: 'Contact', href: null },
          ]}
        />
      </div>

      {/* §2B.1 — THE PROMISE. Exactly ONE <h1>. */}
      <h1 className="font-display text-display-l text-ink-primary">{PAGE_TITLE}</h1>

      {enquiryPiece !== null ? (
        <section className="ui-enquiry-piece mt-6" aria-label="The piece you are asking about">
          <a className="ui-enquiry-piece__link" href={`/products/${enquiryPiece.slug}`}>
            <ImageFrame
              source={enquiryPiece.image}
              seed={enquiryPiece.slug}
              frameClassName="ui-enquiry-piece__frame"
              imageClassName="ui-enquiry-piece__image"
              decorative
            />
            <span className="ui-enquiry-piece__words">
              <span className="text-label text-ink-secondary">You are asking about</span>
              <span className="ui-enquiry-piece__title">{enquiryPiece.title}</span>
              <span className="ui-price">
                <span className="ui-price__amount">{enquiryPiece.price}</span>
              </span>
            </span>
          </a>
        </section>
      ) : null}

      {preamble?.dek !== null && preamble?.dek !== undefined && preamble.dek.trim() !== '' ? (
        <p className="mt-4 text-body-l text-ink-secondary">{preamble.dek}</p>
      ) : null}

      {/* The SLA and the hours, from `Setting` — each OMITTED when its row is absent. We never
          publish a promise we cannot source; an invented SLA would be NN-10's unverifiable
          claim, and FLOW-12.6 requires this copy to be correctable with no deploy. */}
      {settings.enquirySlaLine !== null || settings.studioHoursLine !== null ? (
        <div className="ui-contact-promise mt-6">
          {settings.enquirySlaLine !== null ? (
            <p className="text-body-l text-ink-primary">{settings.enquirySlaLine}</p>
          ) : null}
          {settings.studioHoursLine !== null ? (
            <p className="mt-2 text-body-m text-ink-secondary">{settings.studioHoursLine}</p>
          ) : null}
        </div>
      ) : null}

      {/* The editorial preamble from Sanity — OMITTED entirely when the document is absent or
          the CMS is unreachable. The page works without it; that is the whole design (§8). No
          resolvers are passed: this document carries prose only, and an unknown block already
          renders nothing rather than throwing (12D). */}
      {preamble !== null && preamble.bodyPortableText.length > 0 ? (
        <div className="ui-contact-preamble mt-8">
          <PortableTextRenderer blocks={preamble.bodyPortableText} resolvers={PREAMBLE_RESOLVERS} />
        </div>
      ) : null}

      <div className="mt-10">
        <DeflectionCards />
      </div>

      {/* §2B.3 — THE FORM, after the deflection cards. */}
      <section aria-labelledby="contact-form-heading" className="mt-16">
        <h2 id="contact-form-heading" className="font-display text-heading-l text-ink-primary">
          Write to me
        </h2>
        <div className="mt-6">
          <ContactForm
            honeypotFieldName={fieldName}
            formToken={token}
            productRef={productRef}
            studioEmail={settings.studioEmail}
            whatsappUrl={whatsappUrl}
          />
        </div>
      </section>

      <div className="mt-16">
        <OtherWays settings={settings} whatsappUrl={whatsappUrl} />
      </div>

      {/* §2B.5 — the accessibility line, verbatim. It is also the contact channel named in
          `/pages/accessibility`, which is why the wording matches that page's promise. */}
      <p className="ui-contact-a11y-line mt-16 text-body-m text-ink-secondary">
        If any part of this site is hard to use, tell me and I will fix it.
      </p>
    </Container>
  );
}
