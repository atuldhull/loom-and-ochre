import {
  buildOrganizationNode,
  organizationId,
  siteOrigin,
  type OrganizationContactPoint,
  type OrganizationPostalAddress,
} from './organization-jsonld';
import type { JsonLdGraph, JsonLdNode, JsonLdValue } from './types';

/**
 * core/seo/contact-jsonld — the `/pages/contact` `@graph` (phase 14f §2D; PRD §5.1.24 SEO,
 * §17.11.1, §17.11.8, SD-A…SD-F).
 *
 * `ContactPage` + `Organization` (WITH `contactPoint`) + `BreadcrumbList`, in ONE `@graph`
 * (SD-C), server-rendered into the initial HTML (SD-A), with stable absolute `@id` fragments
 * (SD-D). §5.1.24's SEO line names exactly these three types and no others.
 *
 * SD-B — THE MARKUP MATCHES THE VISIBLE PAGE, and this builder is where that is made true: the
 * `contactPoint` email and the `address` are the SAME `Setting` values the page rendered, passed
 * in by the route. When a `Setting` row is absent the page omits that handoff, and so does this
 * graph — never a literal, never an invented address, never a `contactPoint` that reaches nobody.
 *
 * NO `aggregateRating`, NO `review`, ever (FR-REV-007, SD-E, NN-10). NO `telephone` on the
 * contactPoint: §5.1.24 publishes no phone number at v1. NO `LocalBusiness` (§17.11.8's explicit
 * decision — the studio is not a walk-in retail location and asserting one is a fabrication).
 *
 * Pure and framework-free: `core/` has no `URL` global, so the origin is derived by string means
 * from the Zod-validated `siteUrl`. `{{BRAND}}` and every `Setting` value arrive as parameters
 * (D3, NN-07), never as literals here.
 */

export type ContactJsonLdSettings = {
  /** `{{BRAND}}` — from config/`Setting` (D3), never a literal here. */
  readonly brandName: string;
  readonly siteUrl: string;
  /** The visible `<h1>` — the `ContactPage` `name`, so the markup names what the page shows. */
  readonly pageName: string;
  /** The page's one-line description, or null to omit it rather than invent one. */
  readonly description: string | null;
  /** `Setting.studioEmail`, or null — the `contactPoint` is then omitted entirely. */
  readonly studioEmail: string | null;
  /** BCP-47 tags for the `contactPoint`. Empty ⇒ `availableLanguage` is omitted. */
  readonly availableLanguages: readonly string[];
  /** `Setting.studioPostalAddress`, or null — the `address` is then omitted entirely. */
  readonly postalAddress: OrganizationPostalAddress | null;
};

/** The visible trail this graph must match exactly (SEO-014): Home › Contact. */
export const CONTACT_BREADCRUMB_LABEL = 'Contact';

/** schema.org's own vocabulary for the one channel we publish. */
const CONTACT_TYPE = 'customer support';

export function buildContactPageJsonLd(settings: ContactJsonLdSettings): JsonLdGraph {
  const origin = siteOrigin(settings.siteUrl);
  const contactUrl = `${origin}/pages/contact`;

  // The Organization is built by the ONE organization builder and EXTENDED here — never a
  // second Organization node (organization-jsonld's own instruction, SD-D).
  const contactPoint: OrganizationContactPoint | null =
    settings.studioEmail === null || settings.studioEmail.trim() === ''
      ? null
      : {
          email: settings.studioEmail,
          contactType: CONTACT_TYPE,
          availableLanguage: settings.availableLanguages,
        };

  const organization = buildOrganizationNode({
    brandName: settings.brandName,
    siteUrl: settings.siteUrl,
    contactPoint,
    address: settings.postalAddress,
  });

  const contactPage: Record<string, JsonLdValue> = {
    '@type': 'ContactPage',
    '@id': `${contactUrl}#contactpage`,
    url: contactUrl,
    name: settings.pageName,
    // The page is ABOUT reaching the studio, so its main entity IS the Organization — referenced
    // by the one stable @id (SD-D), never duplicated inline.
    mainEntity: { '@id': organizationId(settings.siteUrl) },
    isPartOf: { '@id': organizationId(settings.siteUrl) },
  };
  if (settings.description !== null && settings.description.trim() !== '') {
    contactPage['description'] = settings.description.trim();
  }

  const breadcrumb: JsonLdNode = {
    '@type': 'BreadcrumbList',
    '@id': `${contactUrl}#breadcrumb`,
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
      { '@type': 'ListItem', position: 2, name: CONTACT_BREADCRUMB_LABEL, item: contactUrl },
    ],
  };

  return {
    '@context': 'https://schema.org',
    '@graph': [contactPage, organization, breadcrumb],
  };
}
