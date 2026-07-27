import { buildOrganizationNode, organizationId, siteOrigin } from './organization-jsonld';
import type { JsonLdGraph, JsonLdNode, JsonLdValue } from './types';

/**
 * core/seo/studio-jsonld — the `/studio` `@graph` (phase 14d §2E, §17.11, SD-A…SD-E).
 *
 * `Person` + `AboutPage` + `BreadcrumbList` + `Organization` in ONE `@graph` (AC 8). The Person IS
 * the maker; the AboutPage IS the page about her; the Organization is the studio she `worksFor`,
 * referenced by the ONE `#organization` @id (SD-D) so the graph is self-consistent and never emits
 * a second Organization node.
 *
 * NEVER `aggregateRating` / `Review` anywhere on the Person or the Organization (FR-REV-007, SD-E,
 * NN-10): a knowledge panel is assembled from `sameAs`, not from ratings we cannot back. `sameAs` is
 * the Instagram profile (`Setting.instagramHandle`, §5.1.16 SEO) plus any press links — omitted
 * ENTIRELY when neither exists (never an empty array, E-1). The markup matches the visible page
 * (SD-B): the name, the portrait, the description and the traditions are exactly what the page shows.
 *
 * Pure and framework-free: `core/` has no `URL` global, so the origin is derived by string means
 * from the Zod-validated `siteUrl` (`siteOrigin`). `@id`s are stable absolute URL fragments (SD-D):
 * `#person`, `#aboutpage`, `#breadcrumb`; `worksFor`/`publisher` reference `#organization` by @id.
 * `{{BRAND}}` and every `Setting`-driven value arrive as parameters (D3, NN-07), never literals here.
 */

export type StudioJsonLdSettings = {
  /** `{{BRAND}}` — from config/`Setting` (D3), never a literal here. */
  readonly brandName: string;
  readonly siteUrl: string;
  /** The maker's name (`Setting.artisanName`, NN-07) — the visible `<h1>` and the Person `name`. */
  readonly artisanName: string;
  /** The page title, for the AboutPage `name` (the visible page name). */
  readonly pageName: string;
  /** Her one sentence (`studioProfile.oneSentence`) — the Person `description`. Null omits it. */
  readonly description: string | null;
  /** Absolute, publicly-fetchable portrait URL (Cloudinary), or null — the Person `image` is then omitted. */
  readonly portraitUrl: string | null;
  /** The full Instagram profile URL from `Setting.instagramHandle`, or null. Feeds `sameAs`. */
  readonly instagramUrl: string | null;
  /** Press-link URLs (`studioProfile.pressLinks[].url`), in page order. Feed `sameAs`. */
  readonly pressUrls: readonly string[];
  /**
   * The traditions her work sits in — the L1 Category labels DERIVED from the live grid (AC-ART-01),
   * for the Person `knowsAbout`. Empty ⇒ `knowsAbout` is omitted (never an empty array).
   */
  readonly knowsAbout: readonly string[];
};

export function buildStudioJsonLd(settings: StudioJsonLdSettings): JsonLdGraph {
  const origin = siteOrigin(settings.siteUrl);
  const studioUrl = `${origin}/studio`;
  const personId = `${studioUrl}#person`;

  // §2E: sameAs = the Instagram profile + any press links, in a stable order. Deduped and
  // emitted ONLY when non-empty — an empty `sameAs` array is never written (E-1).
  const sameAs: string[] = [];
  if (settings.instagramUrl !== null && settings.instagramUrl.trim() !== '') {
    sameAs.push(settings.instagramUrl.trim());
  }
  for (const url of settings.pressUrls) {
    const trimmed = url.trim();
    if (trimmed !== '' && !sameAs.includes(trimmed)) sameAs.push(trimmed);
  }

  // The Person node — the maker. `jobTitle` is the honest constant "Artisan" (the ubiquitous
  // language; §2E). `worksFor` references the ONE Organization by @id, never an inline duplicate.
  const person: Record<string, JsonLdValue> = {
    '@type': 'Person',
    '@id': personId,
    name: settings.artisanName,
    jobTitle: 'Artisan',
    url: studioUrl,
    worksFor: { '@id': organizationId(settings.siteUrl) },
  };
  if (settings.description !== null && settings.description.trim() !== '') {
    person['description'] = settings.description.trim();
  }
  if (settings.portraitUrl !== null && settings.portraitUrl.trim() !== '') {
    person['image'] = settings.portraitUrl.trim();
  }
  if (sameAs.length > 0) person['sameAs'] = sameAs;
  if (settings.knowsAbout.length > 0) person['knowsAbout'] = [...settings.knowsAbout];

  // The AboutPage — the page ABOUT the maker. `mainEntity` → the Person by @id (SD-D).
  const aboutPage: JsonLdNode = {
    '@type': 'AboutPage',
    '@id': `${studioUrl}#aboutpage`,
    url: studioUrl,
    name: settings.pageName,
    mainEntity: { '@id': personId },
    isPartOf: { '@id': organizationId(settings.siteUrl) },
  };

  // §17.11 / SEO-014: the BreadcrumbList matches the visible trail exactly — Home › Studio.
  const breadcrumb: JsonLdNode = {
    '@type': 'BreadcrumbList',
    '@id': `${studioUrl}#breadcrumb`,
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
      { '@type': 'ListItem', position: 2, name: 'Studio', item: studioUrl },
    ],
  };

  // The ONE Organization node — §2.1's minimal shape, so the `worksFor`/`isPartOf` @id references
  // resolve (SD-D). Built by the ONE organization builder; never a second one. No aggregateRating.
  const organization = buildOrganizationNode({
    brandName: settings.brandName,
    siteUrl: settings.siteUrl,
  });

  return {
    '@context': 'https://schema.org',
    '@graph': [person, aboutPage, breadcrumb, organization],
  };
}
