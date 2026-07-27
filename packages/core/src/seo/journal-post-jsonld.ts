import { buildOrganizationNode, organizationId, siteOrigin } from './organization-jsonld';
import type { JsonLdGraph, JsonLdNode, JsonLdValue } from './types';

/**
 * core/seo/journal-post-jsonld — the `/journal/[slug]` `@graph` (phase 14b §2, §17.11.9, SD-A…SD-D).
 *
 * `Article` (`BlogPosting`) + `BreadcrumbList` + `ImageObject` + `Organization` in ONE `@graph`
 * (AC 9). Emitted for a SINGLE post — the index (14a) emits `Blog` + `ItemList` and NEVER `Article`;
 * this file is that `Article`. NEVER `aggregateRating` / `Review` / `VideoObject` (SD-E, FR-REV-007,
 * NN-10, SM-7): the shop shows nothing it cannot back, and none of our posts carries a real process
 * film, so an empty `VideoObject` is never emitted. `BlogPosting` is a schema.org vendor vocabulary
 * string, not our noun — the ubiquitous language stays "Journal Post" (constraint 7); the word
 * `blog` never appears in our copy or logic.
 *
 * DM-10 / AC-POST-02: NO price, stock, availability or `Product`/`Offer` node here — the PDP is the
 * canonical product page, and duplicating `Product` markup on a post risks a price/availability
 * mismatch between two pages and a Google manual action (§5.1.18 SEO). The crawlable link block to
 * the related Products (14c, §17.11.9 — "the money property for us") is therefore an `ItemList` of
 * `name` + `url` ONLY, built from the SAME live projection the page renders (SD-B): exactly the
 * Products the shop-the-story rail showed, an `UNAVAILABLE` id contributing no link, and an empty
 * set emitting no `ItemList` at all. There is no `Product`, `Offer`, `price`, `priceCurrency` or
 * `availability` anywhere in this graph.
 *
 * Pure and framework-free: `core/` has no `URL` global, so the origin is derived by string means
 * from the Zod-validated `siteUrl` (`siteOrigin`). `@id`s are stable absolute URL fragments (SD-D):
 * `#article`, `#breadcrumb`, `#primaryimage`; `publisher` references the ONE `#organization` node by
 * `@id`. `{{BRAND}}` and the Artisan's name arrive as parameters (D3, NN-07), never literals here.
 */

/** The §17.11.9 `headline` cap — Google truncates past ~110 chars, so we truncate honestly. */
const HEADLINE_MAX = 110;

/** The primary image, already resolved to an absolute URL by the caller (the page's hero read). */
export type JournalPostJsonLdImage = {
  /** Absolute, publicly-fetchable image URL (Cloudinary). */
  readonly url: string;
  /** Intrinsic pixels from the Postgres `Media` row — schema.org wants real dimensions. */
  readonly width: number;
  readonly height: number;
  /** The hero's human-written alt text — reused as the `ImageObject.caption` (NN-03). */
  readonly altText: string;
};

export type JournalPostJsonLdSettings = {
  /** `{{BRAND}}` — from config/`Setting` (D3), never a literal here. */
  readonly brandName: string;
  readonly siteUrl: string;
  readonly slug: string;
  /** The visible post title (also the `<h1>`). */
  readonly title: string;
  /** `seoDescription` (hand-written) or the dek — already chosen by the caller. May be null. */
  readonly description: string | null;
  /** ISO `publishedAt` — the post is published, so this is never null at the call site. */
  readonly datePublished: string;
  /** ISO `dateModified` — we hold no separate modified timestamp, so the caller passes `publishedAt`. */
  readonly dateModified: string;
  /**
   * The Artisan's name (`Setting.artisanName`, NN-07) for `author` → `Person`, or null when the
   * studio has not set one — in which case `author` is omitted rather than invented.
   */
  readonly authorName: string | null;
  /** The hero image, or null when it could not be resolved (the `ImageObject`/`image` is then omitted). */
  readonly image: JournalPostJsonLdImage | null;
  /**
   * The crawlable related-product link block (phase 14c §2E) — `name` + absolute `url` ONLY, in the
   * order the page rendered them (SD-B, from the one `findProductBlocks` Map; an `UNAVAILABLE` id
   * contributes none). NEVER a `Product`/`Offer`/`price` (AC-POST-02, DM-10). Omitted or empty ⇒ no
   * `ItemList` node is emitted at all — never an empty list.
   */
  readonly relatedProducts?: readonly { readonly name: string; readonly url: string }[];
};

/** `headline` (≤ 110 chars, §17.11.9): trimmed, and truncated on a word boundary where possible. */
function toHeadline(title: string): string {
  const trimmed = title.trim();
  if (trimmed.length <= HEADLINE_MAX) return trimmed;
  const clipped = trimmed.slice(0, HEADLINE_MAX);
  const lastSpace = clipped.lastIndexOf(' ');
  return lastSpace > 0 ? clipped.slice(0, lastSpace) : clipped;
}

export function buildJournalPostJsonLd(settings: JournalPostJsonLdSettings): JsonLdGraph {
  const origin = siteOrigin(settings.siteUrl);
  const journalUrl = `${origin}/journal`;
  const postUrl = `${journalUrl}/${settings.slug}`;
  const imageId = `${postUrl}#primaryimage`;

  // §17.11.9: the Article (BlogPosting). `mainEntityOfPage` is the canonical post URL; `articleSection`
  // is the section this post belongs to — the Journal. There is no topic/section field on
  // JOURNAL_POST (12A froze the schema; the phase forbids adding one), so the section is the honest
  // constant "Journal" rather than an invented topic (flagged).
  const article: Record<string, JsonLdValue> = {
    '@type': 'BlogPosting',
    '@id': `${postUrl}#article`,
    headline: toHeadline(settings.title),
    name: settings.title,
    url: postUrl,
    mainEntityOfPage: postUrl,
    datePublished: settings.datePublished,
    dateModified: settings.dateModified,
    articleSection: 'Journal',
    // publisher → the ONE Organization node, referenced by @id (§17.11.9); the node is in this graph.
    publisher: { '@id': organizationId(settings.siteUrl) },
    isPartOf: { '@id': `${journalUrl}#blog` },
  };

  if (settings.description !== null && settings.description.trim() !== '') {
    article['description'] = settings.description.trim();
  }

  // author → Person (the Artisan), linked to /studio — the same link the visible byline carries.
  // Omitted entirely when the studio has not set `artisanName` (NN-07): never a guessed name.
  if (settings.authorName !== null && settings.authorName.trim() !== '') {
    article['author'] = {
      '@type': 'Person',
      name: settings.authorName.trim(),
      url: `${origin}/studio`,
    };
  }

  const nodes: JsonLdNode[] = [];

  // §17.11.9: the ImageObject — a real image with real pixels, referenced from the Article by @id.
  // Omitted (with the Article's `image`) when the hero could not be resolved, rather than emitting a
  // dangling reference or a zero-dimension placeholder.
  if (settings.image !== null) {
    article['image'] = { '@id': imageId };
    nodes.push({
      '@type': 'ImageObject',
      '@id': imageId,
      url: settings.image.url,
      contentUrl: settings.image.url,
      width: settings.image.width,
      height: settings.image.height,
      caption: settings.image.altText,
    });
  }

  nodes.unshift(article);

  // §17.11 / SEO-014: the BreadcrumbList matches the visible trail exactly — Home › Journal › {title}.
  nodes.push({
    '@type': 'BreadcrumbList',
    '@id': `${postUrl}#breadcrumb`,
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
      { '@type': 'ListItem', position: 2, name: 'Journal', item: journalUrl },
      { '@type': 'ListItem', position: 3, name: settings.title, item: postUrl },
    ],
  });

  // §17.11.9 / SD-B: the crawlable related-product link block — an ItemList of name + url ONLY,
  // exactly the Products the page rendered (an UNAVAILABLE id was already dropped by the caller).
  // NEVER a Product/Offer/price node (AC-POST-02). Emitted only when there is at least one link —
  // an empty ItemList is never emitted (the rail is omitted too when there are none).
  const relatedProducts = settings.relatedProducts ?? [];
  if (relatedProducts.length > 0) {
    nodes.push({
      '@type': 'ItemList',
      '@id': `${postUrl}#related-products`,
      itemListElement: relatedProducts.map((product, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: product.name,
        url: product.url,
      })),
    });
  }

  // The Organization node — §2.1's minimal shape, emitted ONCE in this graph so the `publisher`
  // @id reference resolves (SD-D). Built by the ONE organization builder; never a second one.
  nodes.push(buildOrganizationNode({ brandName: settings.brandName, siteUrl: settings.siteUrl }));

  return { '@context': 'https://schema.org', '@graph': nodes };
}
