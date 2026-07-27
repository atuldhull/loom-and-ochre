import { siteOrigin } from './organization-jsonld';
import type { JsonLdGraph, JsonLdNode } from './types';

/**
 * core/seo/journal-jsonld — the `/journal` index `@graph` (phase 14a §2, §17.11, SD-A/SD-C/SD-D).
 *
 * `Blog` + `ItemList` + `BreadcrumbList` in ONE `@graph` (AC 6). NOT `CollectionPage` — that is the
 * PLP's type; NOT `Article` — that belongs to a single post (14b); and NEVER `aggregateRating` /
 * `Review` anywhere (FR-REV-007, SD-E, NN-10) — the shop shows nothing it cannot back. `Blog` is a
 * schema.org vendor vocabulary string, not our noun: the ubiquitous language stays "Journal Post"
 * (constraint 7).
 *
 * Pure and framework-free: `core/` has no `URL` global, so the origin is derived by string means
 * from the Zod-validated `siteUrl` (`siteOrigin`). `@id`s are stable absolute URL fragments (SD-D):
 * `#blog`, `#post-list`, `#breadcrumb`. `{{BRAND}}` arrives as a parameter (D3), never a literal.
 */

/** One published post, already selected and ordered by the caller (newest first). */
export type JournalIndexJsonLdPost = {
  readonly slug: string;
  readonly title: string;
  /** ISO `publishedAt` (never null here — the caller passes only published posts). */
  readonly publishedAt: string;
};

export type JournalIndexJsonLdSettings = {
  /** `{{BRAND}}` — from config/`Setting` (D3), never a literal here. */
  readonly brandName: string;
  readonly siteUrl: string;
  /** The visible H1 ("Studio journal"). */
  readonly title: string;
  /** The visible dek under the H1. */
  readonly description: string;
  /** The published posts on THIS page, newest first. */
  readonly posts: readonly JournalIndexJsonLdPost[];
};

export function buildJournalIndexJsonLd(settings: JournalIndexJsonLdSettings): JsonLdGraph {
  const origin = siteOrigin(settings.siteUrl);
  const journalUrl = `${origin}/journal`;

  // §17.11: the Blog node. `publisher` is inlined (not an `@id` reference) so the graph is
  // self-contained — the studio is the one maker (D3 brand as publisher name).
  const blog: JsonLdNode = {
    '@type': 'Blog',
    '@id': `${journalUrl}#blog`,
    url: journalUrl,
    name: settings.title,
    description: settings.description,
    publisher: { '@type': 'Organization', name: settings.brandName },
  };

  // The ItemList of posts, in the order the page renders them (newest first). Each entry points at
  // the post route (14b); `url` is the canonical post URL, `name` its title.
  const itemList: JsonLdNode = {
    '@type': 'ItemList',
    '@id': `${journalUrl}#post-list`,
    itemListElement: settings.posts.map((post, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      url: `${origin}/journal/${post.slug}`,
      name: post.title,
    })),
  };

  // §17.11 / SEO-014: the BreadcrumbList matches the visible trail exactly — Home › Journal.
  const breadcrumb: JsonLdNode = {
    '@type': 'BreadcrumbList',
    '@id': `${journalUrl}#breadcrumb`,
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
      { '@type': 'ListItem', position: 2, name: settings.title, item: journalUrl },
    ],
  };

  return { '@context': 'https://schema.org', '@graph': [blog, itemList, breadcrumb] };
}
