import { createCloudinaryImageUrlBuilder } from '@repo/adapter-cloudinary/image-url';
import { readJournalPostUpdatedAt, readPageUpdatedAt } from '@repo/adapter-sanity/sitemap-dates';
import {
  formatLastmod,
  isColourCritical,
  maxLastmod,
  selectPublishedJournalPosts,
  sortMediaForGallery,
  type SitemapEntry,
} from '@repo/core';
import { homeRepository } from '@repo/db/repositories/home';
import { seoRepository } from '@repo/db/repositories/seo';

import { env } from '../../env';
import { POLICY_SLUGS } from '../content-pages';
import { loadJournalPosts } from '../journal/content';

/**
 * lib/sitemap/entries — the projection every sitemap file is serialised from (phase 15b §2.3;
 * PRD §17.3 the indexation matrix, §17.5.1 SM-1…SM-5, SEO-12).
 *
 * The rule that governs every function here is SM-1 / SEO-12: **only a canonical, indexable,
 * 200-status URL may be emitted.** So the sets are built from the same reads the routes
 * themselves render from — a published Product, a live open Collection, a live Category, a
 * published Journal post, the closed `/pages/{slug}` list — and never from a hand-typed path
 * list that could outlive the route behind it. Nothing in `PENDING_ROUTES` is emitted: those
 * routes 404, and sitemapping a 404 fails the build, correctly.
 *
 * CN-1: every `<loc>` is absolute, HTTPS and on `env.NEXT_PUBLIC_SITE_URL`. Never `VERCEL_URL`,
 * never `request.headers.host` — a staging host in a sitemap is a CI failure.
 */

/** The five children of the index, in the order §17.5.1 lists them. */
export const SITEMAP_CHILDREN = [
  'sitemap-products.xml',
  'sitemap-collections.xml',
  'sitemap-content.xml',
  'sitemap-journal.xml',
  'sitemap-images.xml',
] as const;

export type SitemapChildName = (typeof SITEMAP_CHILDREN)[number];

/**
 * §17.5.1 caps a `<url>` at 1,000 images and says "we will use 8–12". The locked recipe is
 * eight role shots (canon §8.2 #9); twelve leaves room for a Piece's own shots without ever
 * turning one PDP into a crawl budget sink.
 */
const MAX_IMAGES_PER_URL = 12;

/**
 * The width the PDP's own `<img>` and its JSON-LD already use for a role shot
 * (`lib/pdp-jsonld.ts`): `gallery-main`, JPEG, pinned quality, `cs_srgb`. SM-5: this is the
 * DELIVERY URL THE PAGE RENDERS — never a hand-built Cloudinary string, and never the
 * 2,000–4,000 px zoom derivative, which is a UX asset and not an indexing target.
 */
const IMAGE_SITEMAP_WIDTH = 1600;

/** CN-1: the one origin, from the boot-parsed env, with any trailing slash removed. */
export function siteOrigin(): string {
  return env.NEXT_PUBLIC_SITE_URL.replace(/\/+$/, '');
}

/** An absolute `<loc>` for a site-relative path. */
export function absoluteUrl(path: string): string {
  return `${siteOrigin()}${path}`;
}

/** `/products/{slug}` — every published, non-deleted PDP, `SOLD_ARCHIVED` included (SD-1). */
export async function productEntries(): Promise<readonly SitemapEntry[]> {
  const products = await seoRepository.listProducts();
  return products.map((product) => ({
    loc: absoluteUrl(`/products/${product.slug}`),
    lastmod: formatLastmod(product.updatedAt),
  }));
}

/**
 * `/shop`, every L1 and L2 Category, every indexable Collection. `the-sold-archive` is
 * EXCLUDED — it is `noindex` at Collection level (SD-7), and a `noindex` URL never appears in
 * a sitemap (SM-1). Its member PDPs are the asset, and they are in `sitemap-products.xml`.
 */
export async function collectionEntries(): Promise<readonly SitemapEntry[]> {
  const [categories, collections, catalogueUpdatedAt] = await Promise.all([
    seoRepository.listCategories(),
    seoRepository.listCollections(),
    seoRepository.getCatalogueUpdatedAt(),
  ]);

  const entries: SitemapEntry[] = [
    { loc: absoluteUrl('/shop'), lastmod: formatLastmod(catalogueUpdatedAt) },
  ];
  for (const category of categories) {
    const path =
      category.parentSlug === null
        ? `/shop/${category.slug}`
        : `/shop/${category.parentSlug}/${category.slug}`;
    entries.push({ loc: absoluteUrl(path), lastmod: formatLastmod(category.updatedAt) });
  }
  for (const collection of collections) {
    if (!collection.indexable) continue;
    entries.push({
      loc: absoluteUrl(`/collections/${collection.slug}`),
      lastmod: formatLastmod(collection.updatedAt),
    });
  }
  return entries;
}

/**
 * `/`, `/studio`, every `/pages/{slug}` and `/sitemap` (the HTML one).
 *
 * `/commissions*` and `/trade` are in §17.5.1's contents list and are NOT here: those routes
 * do not exist and return 404 (they are `PENDING_ROUTES`, phase 43). `/pages/contact` IS here
 * — §17.3 predates 14f, but the route is live, 200, `index` and self-canonical, and it is a
 * `/pages/{slug}`. Flagged in the 15b report.
 *
 * `lastmod` comes from Sanity's `_updatedAt` where the CMS can be reached. On the honest
 * UNCONFIGURED default the reader degrades to an empty map and NO `<lastmod>` is emitted for
 * those URLs — an omitted date beats a fabricated one (SM-2).
 */
export async function contentEntries(): Promise<readonly SitemapEntry[]> {
  const pageDates = await readPageUpdatedAt();
  const lastmodFor = (slug: string): string | null => formatLastmod(pageDates.get(slug) ?? null);

  const entries: SitemapEntry[] = [
    // The homepage is assembled from HOME_MODULE documents and live Postgres reads, not from
    // one PAGE with one `_updatedAt`, so there is no single honest date to claim — and `/` and
    // `/sitemap` therefore carry NO `<lastmod>` rather than a made-up one (SM-2).
    { loc: absoluteUrl('/'), lastmod: null },
    { loc: absoluteUrl('/studio'), lastmod: lastmodFor('studio') },
    { loc: absoluteUrl('/sitemap'), lastmod: null },
    { loc: absoluteUrl('/pages/contact'), lastmod: lastmodFor('contact') },
  ];
  for (const slug of POLICY_SLUGS) {
    entries.push({ loc: absoluteUrl(`/pages/${slug}`), lastmod: lastmodFor(slug) });
  }
  return entries;
}

/** `/journal` + every published post. Draft and future-dated posts 404 and are never emitted. */
export async function journalEntries(): Promise<readonly SitemapEntry[]> {
  const [result, postDates] = await Promise.all([loadJournalPosts(), readJournalPostUpdatedAt()]);
  const published = selectPublishedJournalPosts(result.data ?? [], new Date());

  const entries: SitemapEntry[] = published.map((post) => ({
    loc: absoluteUrl(`/journal/${post.slug}`),
    // §17.5.1: `publishedAt` / `_updatedAt`. `_updatedAt` wins when the CMS is reachable —
    // an edited post is genuinely newer than its publication date.
    lastmod: formatLastmod(postDates.get(post.slug) ?? post.publishedAt),
  }));
  // The index's own date is the newest post it lists — never the clock.
  entries.push({ loc: absoluteUrl('/journal'), lastmod: maxLastmod(entries) });
  return entries;
}

/**
 * One `<url>` per PDP **and per Journal post**, each carrying its `<image:loc>` entries
 * (SM-4: `<image:loc>` and no other image child element).
 *
 * SM-5: the URLs are the HERO and the seven other role shots as the PAGE RENDERS THEM —
 * `gallery-main`, JPEG, pinned quality, `cs_srgb`, built through the media PORT. Videos are
 * excluded (a still is not an image asset), and the zoom derivative appears nowhere: this file
 * never reads `zoomAssetPublicId`, and neither does `db/repositories/seo.ts`.
 */
export async function imageEntries(): Promise<readonly SitemapEntry[]> {
  const builder = createCloudinaryImageUrlBuilder({ cloudName: env.CLOUDINARY_CLOUD_NAME });
  const [products, journal] = await Promise.all([
    seoRepository.listProductMedia(),
    journalImages(builder),
  ]);

  const entries: SitemapEntry[] = [];
  for (const product of products) {
    const images = sortMediaForGallery(product.media)
      .filter((item) => !item.isVideo)
      .slice(0, MAX_IMAGES_PER_URL)
      .map((item) =>
        builder.buildImageUrl({
          publicId: item.cloudinaryPublicId,
          colourCritical: isColourCritical(item, {
            leafCategorySlug: product.leafCategorySlug,
            tags: product.tags,
          }),
          preset: 'gallery-main',
          width: IMAGE_SITEMAP_WIDTH,
          format: 'jpg',
        }),
      );
    if (images.length === 0) continue;
    entries.push({
      loc: absoluteUrl(`/products/${product.slug}`),
      lastmod: formatLastmod(product.updatedAt),
      images,
    });
  }
  return [...entries, ...journal];
}

/** A Journal post's hero, resolved from the Postgres `Media` its `heroMediaId` names (DM-10). */
async function journalImages(
  builder: ReturnType<typeof createCloudinaryImageUrlBuilder>,
): Promise<readonly SitemapEntry[]> {
  const [result, postDates] = await Promise.all([loadJournalPosts(), readJournalPostUpdatedAt()]);
  const published = selectPublishedJournalPosts(result.data ?? [], new Date());
  const heroIds = published
    .map((post) => post.heroMediaId)
    .filter((id): id is string => id !== null);
  if (heroIds.length === 0) return [];

  const media = await homeRepository.getMediaByIds(heroIds);
  const byId = new Map(media.map((item) => [item.id, item]));

  const entries: SitemapEntry[] = [];
  for (const post of published) {
    const hero = post.heroMediaId === null ? undefined : byId.get(post.heroMediaId);
    if (hero === undefined || hero.isVideo) continue;
    entries.push({
      loc: absoluteUrl(`/journal/${post.slug}`),
      lastmod: formatLastmod(postDates.get(post.slug) ?? post.publishedAt),
      images: [
        builder.buildImageUrl({
          publicId: hero.cloudinaryPublicId,
          // The Journal hero is a photograph of the work; the role decides, never a guess.
          colourCritical: isColourCritical(hero, { leafCategorySlug: '', tags: [] }),
          preset: 'gallery-main',
          width: IMAGE_SITEMAP_WIDTH,
          format: 'jpg',
        }),
      ],
    });
  }
  return entries;
}

/** The one dispatch table the five child routes and the index share. */
export const CHILD_ENTRIES: Readonly<
  Record<SitemapChildName, () => Promise<readonly SitemapEntry[]>>
> = {
  'sitemap-products.xml': productEntries,
  'sitemap-collections.xml': collectionEntries,
  'sitemap-content.xml': contentEntries,
  'sitemap-journal.xml': journalEntries,
  'sitemap-images.xml': imageEntries,
};
