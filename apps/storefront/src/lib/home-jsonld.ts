import { buildOrganizationNode, organizationId, serializeJsonLd, siteOrigin } from '@repo/core';
import type { JsonLdNode } from '@repo/core';

/**
 * lib/home-jsonld — the homepage `@graph` (phase 13b §2.2, SD-A/SD-C). `Organization` +
 * `WebSite` ONLY: NO `ItemList`, NO `AggregateRating`, NO `SearchAction` on Home (§2.2). The
 * `Organization` node is phase 10D's ONE builder, extended never duplicated; the `WebSite`
 * node references it as its publisher by stable `@id` (SD-D).
 *
 * `{{BRAND}}` arrives as a parameter (D3), never a literal.
 */
export function buildHomeJsonLdScript(args: {
  readonly siteUrl: string;
  readonly brandName: string;
}): string {
  const origin = siteOrigin(args.siteUrl);
  const organization = buildOrganizationNode({
    brandName: args.brandName,
    siteUrl: args.siteUrl,
  });
  const website: JsonLdNode = {
    '@type': 'WebSite',
    '@id': `${origin}/#website`,
    url: `${origin}/`,
    name: args.brandName,
    publisher: { '@id': organizationId(args.siteUrl) },
  };
  return serializeJsonLd({ '@context': 'https://schema.org', '@graph': [organization, website] });
}
