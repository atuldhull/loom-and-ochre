import {
  buildJournalPostJsonLd,
  formatJournalDate,
  formatReadingTime,
  isLiveProductBlock,
  selectPublishedJournalPosts,
  serializeJsonLd,
  type JournalPost,
  type JournalPostJsonLdImage,
  type Media,
  type ProductBlockProjection,
} from '@repo/core';
import { createCloudinaryImageUrlBuilder } from '@repo/adapter-cloudinary/image-url';
import { homeRepository } from '@repo/db/repositories/home';
import { findProductBlocks } from '@repo/db/repositories/product-block';
import { settingsRepository } from '@repo/db/repositories/settings';
import { Breadcrumbs, Container, PortableTextRenderer, type PortableTextResolvers } from '@repo/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { env } from '../../../../env';
import { homeImageSlice, type HomeImageSlice } from '../../../../lib/home/media';
import { loadJournalPost } from '../../../../lib/journal/post';
import { loadJournalPosts } from '../../../../lib/journal/content';
import { buildRouteMetadata } from '../../_seo/metadata';
import { JournalHero } from './_components/journal-hero';
import { JournalImage } from './_components/journal-image';
import { JournalProductBlockSlot } from './_components/journal-product-block';
import { ShareControl } from './_components/share-control';
import { ShopTheStorySlot } from './_components/shop-the-story';

/**
 * 14c makes the product read LIVE: the block's price/availability is read from Postgres on EVERY
 * request, never baked into a static page (a Piece can sell in the next forty seconds and a cached
 * "Available" on a sold one is NN-04-adjacent, DM-10). The route is therefore `force-dynamic` — the
 * same posture the PDP and `/pages/*` already take (§7-local FR-PDP-007). The post SHELL (the Sanity
 * body) is unaffected: it stays `unstable_cache`d under the `journal` tag (`loadJournalPost`), so an
 * ordinary request never pays the Sanity round trip while the price stays honest per request.
 *
 * AC 1 is the referee: change `variant_price` in `psql`, reload, and the number changes with no
 * Sanity edit and no revalidation call — which only holds because this read is not cached.
 */
export const dynamic = 'force-dynamic';

/**
 * `/journal/[slug]` — the Journal Post long-read (phase 14b; PRD §5.1.18 PAGE-019, template
 * `journal-post`, FR-JRNL-001, FR-MOB-027, §17.11.9).
 *
 * WORDS from Sanity, COMMERCE from Postgres (DM-10): the body is Sanity's, tag-cached under `journal`
 * (`loadJournalPost`); the hero BYTES resolve from the Postgres `Media` the post's `heroMediaId`
 * points at, and the byline name from `Setting.artisanName` (NN-07) — never a price, count or
 * availability from Sanity. 14c adds the LIVE commerce: a `productBlock`'s title/hero/price/
 * availability, the shop-the-story rail and the crawlable JSON-LD ItemList are all read from ONE
 * `findProductBlocks` call (§2B / AC 5) — the same Map feeds all three (SD-B), and the price is read
 * per request (this route is `force-dynamic`, above), never a cached or Sanity value.
 *
 * Cache policy (§2A): the post SHELL is `unstable_cache`d with a 24-hour floor and the `journal` tag
 * (12C's webhook busts it on any publish); the PRODUCT read is NOT cached — it runs live on every
 * request, so changing `variant_price` in the DB changes the number with no Sanity edit and no
 * revalidation call (AC 1). The two are separable exactly as `lib/journal/post.ts` promised.
 *
 * The block renderer is the SHARED `PortableTextRenderer` (12D), reused verbatim rather than forked
 * (the codebase's never-fork contract; the phase named a `PortableTextBody`, but an adequate renderer
 * already exists — flagged in the report). The journal supplies its own per-request resolvers: a
 * full-bleed `imageBlock`, and a `productBlock` that reads the live projection Map.
 */

const origin = new URL(env.NEXT_PUBLIC_SITE_URL).origin;

/** The hero is full-bleed — one width descriptor covers every breakpoint. */
const HERO_SIZES = '100vw';

/**
 * Every `productId` this post references — its body `productBlock`s AND its `relatedProductIds[]` —
 * so ONE `findProductBlocks` call resolves them all (§2B / AC 5: one query, no N+1). The body scan
 * mirrors the renderer's own guard (`_type === 'productBlock'`, a non-empty string `productId`), so
 * the ids collected here are exactly the ids the renderer will ask for.
 */
function collectProductIds(post: JournalPost): {
  readonly relatedIds: readonly string[];
  readonly allIds: readonly string[];
} {
  const bodyIds: string[] = [];
  for (const block of post.bodyPortableText) {
    if (block._type === 'productBlock') {
      const productId = block['productId'];
      if (typeof productId === 'string' && productId.trim() !== '') bodyIds.push(productId);
    }
  }
  const relatedIds = post.relatedProductIds;
  return { relatedIds, allIds: [...new Set([...bodyIds, ...relatedIds])] };
}

/**
 * The resolvers, built PER REQUEST so the `productBlock` renderer reads from the ONE `blocks` Map
 * (never a second read, SD-B). An id with no entry degrades to the quiet caption via `UNAVAILABLE`.
 * The `imageBlock` is unchanged from 14b — a full-bleed Cloudinary `<img>`.
 */
function buildResolvers(
  blocks: Map<string, ProductBlockProjection>,
  now: Date,
  whatsappNumber: string | null,
): PortableTextResolvers {
  return {
    renderImageBlock: ({ mediaId, altText }) => (
      <JournalImage mediaId={mediaId} altText={altText} />
    ),
    renderProductBlock: ({ productId }) => (
      <JournalProductBlockSlot
        projection={blocks.get(productId) ?? { kind: 'UNAVAILABLE', productId }}
        now={now}
        whatsappNumber={whatsappNumber}
      />
    ),
  };
}

type Params = Promise<{ slug: string }>;

/**
 * Only PUBLISHED posts are prebuilt (AC 1). A slug not listed still renders on demand (default
 * `dynamicParams`), where the page's own published gate turns an unpublished/unknown slug into a real
 * 404 (AC 2 / AC-POST-04). A degraded (Sanity-down) list yields no params — the pages render on demand.
 */
export async function generateStaticParams(): Promise<{ slug: string }[]> {
  const result = await loadJournalPosts();
  const published = selectPublishedJournalPosts(result.data ?? [], new Date());
  return published.map((post) => ({ slug: post.slug }));
}

/** A post is publicly renderable iff `publishedAt` is set AND not in the future (AC 2). */
function isPublished(post: JournalPost, now: Date): boolean {
  if (post.publishedAt === null) return false;
  const millis = Date.parse(post.publishedAt);
  return !Number.isNaN(millis) && millis <= now.getTime();
}

type PostResolution = {
  /** The published post to render, or null when the slug is unknown/unpublished or a cold outage. */
  readonly post: JournalPost | null;
  /** True ONLY in a TOTAL cold outage (no per-post read AND no list), where a fallback beats a 404. */
  readonly coldOutage: boolean;
};

/**
 * Resolve the post to render, and decide 404-vs-fallback (AC 2 / AC-POST-04 / AC 10).
 *
 * The per-post read (`loadJournalPost`) is the primary shell source (tag-cached under `journal`; 14c
 * makes it live). The published LIST is the WARM existence authority: in the honest UNCONFIGURED /
 * outage state EVERY live read is degraded, so `{ data: null, degraded: true }` alone cannot tell an
 * unknown slug from a briefly-unreadable known post — the list can. A slug that is not a currently
 * published post is a real 404; a known published slug whose per-post key is cold still renders from
 * the list entry; and only a TOTAL cold outage (neither read has anything) degrades to the fallback.
 * Both reads are `cache()`-deduped, so `generateMetadata` and the page share one round trip.
 */
async function resolvePost(slug: string, now: Date): Promise<PostResolution> {
  const [postResult, listResult] = await Promise.all([loadJournalPost(slug), loadJournalPosts()]);
  const listPost =
    selectPublishedJournalPosts(listResult.data ?? [], now).find((p) => p.slug === slug) ?? null;
  // The per-post doc only counts when it is itself published; otherwise fall back to the list entry
  // (which is already published-filtered), so an unpublished per-post doc can never leak (AC 2).
  const post =
    postResult.data !== null && isPublished(postResult.data, now) ? postResult.data : listPost;
  const coldOutage = post === null && postResult.degraded && listResult.data === null;
  return { post, coldOutage };
}

/** Resolve the hero `Media` row (Postgres) for a `heroMediaId`, degrading to null on any failure. */
async function resolveHero(post: JournalPost): Promise<Media | null> {
  if (post.heroMediaId === null) return null;
  try {
    const rows = await homeRepository.getMediaByIds([post.heroMediaId]);
    return rows[0] ?? null;
  } catch {
    // A Media read failure degrades to the sunken placeholder frame (UX-008), never a 500.
    return null;
  }
}

/** The hero image slice for the `<img>`, or null when the hero could not be resolved. */
function heroSlice(post: JournalPost, media: Media | null): HomeImageSlice | null {
  if (media === null) return null;
  return homeImageSlice(media, HERO_SIZES, post.heroAltText);
}

/** The absolute hero URL + real pixels for the JSON-LD `ImageObject`, or null when unresolved. */
function heroJsonLdImage(post: JournalPost, media: Media | null): JournalPostJsonLdImage | null {
  if (media === null) return null;
  const builder = createCloudinaryImageUrlBuilder({ cloudName: env.CLOUDINARY_CLOUD_NAME });
  return {
    // A stable, absolute, publicly-fetchable derivative ≥ 1200px (§17.11.9). `gallery-main` allows
    // 1280 (the plp-card ladder caps at 1024); paintings are colour-critical (AMENDMENT-02).
    url: builder.buildImageUrl({
      publicId: media.cloudinaryPublicId,
      colourCritical: true,
      preset: 'gallery-main',
      width: 1280,
      format: 'jpg',
    }),
    width: media.width,
    height: media.height,
    altText: post.heroAltText,
  };
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const { post } = await resolvePost(slug, new Date());
  if (post === null) return {};
  return buildRouteMetadata(`/journal/${slug}`, undefined, {
    // PRD §5.1.18 SEO: "{Post title} — Studio journal — {{BRAND}}" (34g/NN-07: brand is a Setting).
    title: `${post.title} — Studio journal — ${await settingsRepository.brandName()}`,
    description: post.seoDescription ?? post.dek ?? undefined,
  });
}

/**
 * The minimal honest fallback (§2, canon §13.9): Sanity down AND nothing in the last-good cache
 * (the cold-outage edge). HTTP 200, the layout shell, one honest line and a route forward — never a
 * 500, and never a false-permanent 404 for a post that is simply briefly unreadable.
 */
function MinimalFallback() {
  return (
    <Container width="prose" className="py-16">
      <p className="text-body-l text-ink-secondary">
        This post is briefly unavailable while I update the journal. Everything in the shop still
        works.
      </p>
      <p className="mt-6 text-body-m">
        <a className="ui-link ui-link--inline" href="/journal">
          Back to the journal
        </a>
      </p>
    </Container>
  );
}

export default async function JournalPostPage({ params }: { params: Params }) {
  const { slug } = await params;
  const now = new Date();
  const { post, coldOutage } = await resolvePost(slug, now);

  if (post === null) {
    // Total cold outage (Sanity down AND nothing cached) → the minimal fallback, HTTP 200, never a
    // 500 and never a false-permanent 404 (§2, AC 10). Otherwise the slug is unknown or unpublished
    // → the NORMAL 404 page (AC 2 / AC-POST-04).
    if (coldOutage) return <MinimalFallback />;
    notFound();
  }

  const media = await resolveHero(post);
  const artisanName = await settingsRepository.getArtisanName().catch(() => null);
  // D1 — the sold product block's enquiry CTA `wa.me` link; a missing/throwing Setting omits it.
  const whatsappNumber = await settingsRepository
    .getContactSettings()
    .then((settings) => settings.whatsappNumber)
    .catch(() => null);

  // §2B / AC 5: resolve EVERY referenced Product — body blocks and the related rail — in ONE live
  // read (INR only, D1). A Postgres failure degrades to an empty Map, so the prose still renders and
  // every block falls back to its quiet caption — the read never takes the post down (§13.9 / AC 10).
  const { relatedIds, allIds } = collectProductIds(post);
  const blocks = await findProductBlocks(allIds, env.NEXT_PUBLIC_DEFAULT_CURRENCY).catch(
    () => new Map<string, ProductBlockProjection>(),
  );
  const resolvers = buildResolvers(blocks, now, whatsappNumber);
  const relatedProjections: ProductBlockProjection[] = relatedIds.map(
    (id) => blocks.get(id) ?? { kind: 'UNAVAILABLE', productId: id },
  );
  const liveRelated = relatedProjections.filter(isLiveProductBlock);
  // The rail renders (and owns the single "back to journal" link) only when a LIVE related piece
  // survives; otherwise the footer keeps that link (§2D / AC 7 — never an empty grid).
  const hasRail = liveRelated.length > 0;

  const date = formatJournalDate(post.publishedAt);
  const readingTime = formatReadingTime(post.bodyPortableText);
  const postUrl = `${origin}/journal/${slug}`;

  // §2 / §2E / AC 9: ONE ld+json, ONE @graph — BlogPosting + BreadcrumbList + ImageObject +
  // Organization, plus 14c's crawlable related-product ItemList (name + url ONLY, from the SAME
  // `blocks` Map — SD-B, an UNAVAILABLE id contributes no link, and NO Product/Offer/price ever,
  // AC-POST-02). Server-rendered into the initial HTML, no aggregateRating anywhere. Phase 49's CSP
  // adds the nonce; there is no nonce seam in the tree yet, so it renders without one.
  const jsonLd = serializeJsonLd(
    buildJournalPostJsonLd({
      brandName: await settingsRepository.brandName(),
      siteUrl: env.NEXT_PUBLIC_SITE_URL,
      slug,
      title: post.title,
      description: post.seoDescription ?? post.dek,
      // The post is published, so publishedAt is a real ISO string here.
      datePublished: post.publishedAt ?? '',
      // We hold no separate modified timestamp; publishedAt is the honest dateModified (flagged).
      dateModified: post.publishedAt ?? '',
      authorName: artisanName,
      image: heroJsonLdImage(post, media),
      relatedProducts: liveRelated.map((projection) => ({
        name: projection.card.title,
        url: `${origin}/products/${projection.card.slug}`,
      })),
    }),
  );

  return (
    <article className="ui-journal-post">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      {/* Section 1–2: breadcrumb + title block, in the prose measure. */}
      <div className="ui-journal-post__measure">
        <Breadcrumbs
          items={[
            { label: 'Home', href: '/' },
            { label: 'Journal', href: '/journal' },
            { label: post.title, href: null },
          ]}
        />
        <header className="ui-journal-post__head">
          <h1 className="ui-journal-post__title font-display text-display-l text-ink-primary">
            {post.title}
          </h1>
          {post.dek !== null && post.dek.trim() !== '' && (
            <p className="ui-journal-post__dek text-body-l text-ink-secondary">{post.dek}</p>
          )}
          <p className="ui-journal-post__byline text-body-s text-ink-muted">
            {/* NN-07: the name is a Setting, never a literal; "The studio" is the honest neutral
                fallback that still links to /studio. /studio does not exist until 14d — link anyway. */}
            <span>
              By{' '}
              <a className="ui-link ui-link--inline" href="/studio">
                {artisanName ?? 'The studio'}
              </a>
            </span>
            {date !== null && (
              <>
                <span aria-hidden="true"> · </span>
                <time dateTime={date.machine}>{date.label}</time>
              </>
            )}
            <span aria-hidden="true"> · </span>
            <span>{readingTime}</span>
          </p>
        </header>
      </div>

      {/* Section 3: the full-bleed hero (the LCP). */}
      <JournalHero image={heroSlice(post, media)} seed={post.slug} />

      {/* Section 4: the body, in the ≤ 68ch prose measure. Editorial images bleed full-width below md
          (the CSS lives on the figures the renderer emits); a productBlock and any unknown block
          render nothing and never throw (AC 3). */}
      <div className="ui-journal-post__measure ui-journal-post__body">
        <PortableTextRenderer blocks={post.bodyPortableText} resolvers={resolvers} />
      </div>

      {/* §2D: the shop-the-story rail — every LIVE related Product as a ProductCard (2-up mobile /
          3-up desktop at 4:5), read from the SAME projection Map (SD-B). Omitted entirely when there
          is no LIVE related piece — never an empty grid (AC 7). It owns the one "back to journal"
          link when present. */}
      <ShopTheStorySlot projections={relatedProjections} />

      {/* Section: the maker's sign-off + the single share control. Below the fold, so
          content-visibility skips its layout until it scrolls near (§4 constraint 6). When the rail
          is absent it also carries the single "back to journal" link, so there is always exactly
          one and never two. */}
      <footer className="ui-journal-post__measure ui-journal-post__end">
        <p className="ui-journal-post__signoff font-display text-heading-m text-ink-primary">
          Thank you for reading. Everything here is made and photographed by one pair of hands.
        </p>
        {!hasRail && (
          <p className="text-body-m">
            <a className="ui-link ui-link--inline" href="/journal">
              More from the journal
            </a>
          </p>
        )}
        <ShareControl url={postUrl} title={post.title} />
      </footer>
    </article>
  );
}
