import type { JsonLdNode, JsonLdValue } from './types';

/**
 * core/seo/organization-jsonld — THE `Organization` node (phase 10D §2.1). Nothing in the
 * repo emitted one before this file, and the PDP graph references it (`seller`), so this
 * sub-phase owns it. Deliberately MINIMAL: `@id`, `name`, `url` — and `logo` only when a
 * real logo asset exists (none does today; a half-true logo URL is worse than none).
 * The §17.11.8 FULL Organization (`sameAs`, `founder`, `address`, `contactPoint`) is
 * phase 14's; phases 13 and 14 IMPORT this builder and extend the node — they must not
 * write a second one.
 *
 * `brandName` arrives as a parameter ({{BRAND}} from `Setting`/config, D3) — never a
 * literal in core/.
 */

/** SD-D: the stable `@id` fragment. The full `@id` is `${origin}/#organization`. */
export const ORGANIZATION_ID_FRAGMENT = '#organization';

/**
 * core/ is framework-free with no `URL` global (ES lib only), so the origin is derived by
 * string means: `NEXT_PUBLIC_SITE_URL` is Zod-validated as a URL at boot (`@repo/env`) and
 * carries no path — stripping any trailing slash IS its origin.
 */
export function siteOrigin(siteUrl: string): string {
  return siteUrl.replace(/\/+$/, '');
}

/** The absolute, stable `@id` (SD-D) every graph on the site references, e.g. `https://www.example.com/#organization`. */
export function organizationId(siteUrl: string): string {
  return `${siteOrigin(siteUrl)}/${ORGANIZATION_ID_FRAGMENT}`;
}

/**
 * §17.11.8's `PostalAddress`. Every part is OPTIONAL because the studio decides how much of it
 * to publish: "**A woman running a business alone from home should not be required to publish
 * her street address for a rich result**" — so `streetAddress` is omitted unless the `Setting`
 * row actually carries one, and locality/region/country alone is a complete, honest address.
 */
export type OrganizationPostalAddress = {
  readonly streetAddress?: string | null;
  readonly addressLocality?: string | null;
  readonly addressRegion?: string | null;
  readonly postalCode?: string | null;
  /** ISO-3166-1 alpha-2, e.g. `IN`. */
  readonly addressCountry?: string | null;
};

/**
 * §17.11.8's `contactPoint` — sourced from "the `/pages/contact` details" and therefore from the
 * same `Setting` rows that page RENDERED (SD-B: the markup matches what the visitor sees).
 *
 * **No `telephone`.** §5.1.24 section 4: "No phone number at v1 … a phone number she cannot
 * answer is worse than none." A `telephone` key here would assert a channel that does not exist.
 */
export type OrganizationContactPoint = {
  readonly email: string;
  /** `customer support` — schema.org's own vocabulary for this. */
  readonly contactType: string;
  /** BCP-47 tags, e.g. `['en', 'hi']`. Omitted entirely when empty — never an empty array. */
  readonly availableLanguage?: readonly string[];
};

export type OrganizationSettings = {
  /** `{{BRAND}}` — from config/`Setting` (D3), never a literal here. */
  readonly brandName: string;
  readonly siteUrl: string;
  /** Absolute logo URL — omitted entirely when no real asset exists (omit rather than invent). */
  readonly logoUrl?: string | null;
  /**
   * §17.11.8's `contactPoint`, added by phase 14f's `/pages/contact`. Omitted when the studio
   * has published no contact address — a `contactPoint` with no way to reach anyone is a lie.
   */
  readonly contactPoint?: OrganizationContactPoint | null;
  /** §17.11.8's `address`. Omitted when no part of it is published. */
  readonly address?: OrganizationPostalAddress | null;
};

/** A trimmed non-empty string, or `null`. Whitespace is not a published value. */
function present(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** The `PostalAddress` node, or `null` when the studio has published no part of an address. */
function addressNode(address: OrganizationPostalAddress): Record<string, JsonLdValue> | null {
  const parts: Record<string, string> = {};
  const streetAddress = present(address.streetAddress);
  const addressLocality = present(address.addressLocality);
  const addressRegion = present(address.addressRegion);
  const postalCode = present(address.postalCode);
  const addressCountry = present(address.addressCountry);
  if (streetAddress !== null) parts['streetAddress'] = streetAddress;
  if (addressLocality !== null) parts['addressLocality'] = addressLocality;
  if (addressRegion !== null) parts['addressRegion'] = addressRegion;
  if (postalCode !== null) parts['postalCode'] = postalCode;
  if (addressCountry !== null) parts['addressCountry'] = addressCountry;
  if (Object.keys(parts).length === 0) return null;
  return { '@type': 'PostalAddress', ...parts };
}

export function buildOrganizationNode(settings: OrganizationSettings): JsonLdNode {
  const origin = siteOrigin(settings.siteUrl);
  const node: Record<string, JsonLdValue> = {
    '@type': 'Organization',
    '@id': organizationId(settings.siteUrl),
    name: settings.brandName,
    url: `${origin}/`,
  };
  if (typeof settings.logoUrl === 'string' && settings.logoUrl !== '') {
    node['logo'] = settings.logoUrl;
  }

  // 14f: the contactPoint, from the SAME Setting row `/pages/contact` rendered (SD-B). No
  // `telephone` — §5.1.24 publishes no phone number at v1, so there is none to assert.
  const contactEmail = present(settings.contactPoint?.email);
  if (
    settings.contactPoint !== null &&
    settings.contactPoint !== undefined &&
    contactEmail !== null
  ) {
    const contactPoint: Record<string, JsonLdValue> = {
      '@type': 'ContactPoint',
      contactType: settings.contactPoint.contactType,
      email: contactEmail,
    };
    const languages = (settings.contactPoint.availableLanguage ?? [])
      .map((language) => present(language))
      .filter((language): language is string => language !== null);
    if (languages.length > 0) contactPoint['availableLanguage'] = languages;
    node['contactPoint'] = contactPoint;
  }

  if (settings.address !== null && settings.address !== undefined) {
    const address = addressNode(settings.address);
    if (address !== null) node['address'] = address;
  }

  return node;
}
