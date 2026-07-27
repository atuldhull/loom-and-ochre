import { sanityContentPort } from '@repo/adapter-sanity/content-port';
import { type ContentResult, type Page } from '@repo/core';
import { settingsRepository } from '@repo/db/repositories/settings';
import { Breadcrumbs, Container, PortableTextRenderer, type PortableTextResolvers } from '@repo/ui';
import type { Metadata } from 'next';
import { unstable_cache } from 'next/cache';
import { notFound } from 'next/navigation';
import { cache, Suspense } from 'react';

// The nine launch slugs (12E §2.1 / AC 1) — real copy behind every one; a tenth is a 404. The
// list moved to `lib/content-pages.ts` in 15b so the sitemap cannot drift from the route.
import { isPolicySlug, POLICY_SLUGS, type PolicySlug } from '../../../../lib/content-pages';
import { buildRouteMetadata } from '../../_seo/metadata';
import { CareHubTemplate } from './_components/care-hub-template';
import { ContentImage } from './_components/content-image';
import { EditorialLongTemplate } from './_components/editorial-long-template';
import { FaqTemplate } from './_components/faq-template';
import { GpsrResponsibleSection } from './_components/gpsr-responsible-section';
import { breadcrumbNode, crumbsFor, PageJsonLd } from './_components/page-chrome';
import { ProductBlock } from './_components/product-block';
import { ReturnPolicyJsonLd } from './_components/return-policy-jsonld';

/**
 * `/pages/[slug]` — the CMS page route (phase 12D §2.1).
 *
 * The words (the Sanity body) are tag-cached with a 24-hour window: `loadPage` wraps the port
 * in `unstable_cache` keyed `page:{slug}` — the exact tag 12C's webhook revalidates — so a
 * publish busts the copy and an ordinary request never pays the Sanity round trip. Everything
 * COMMERCIAL or SETTING-DRIVEN (a productBlock's price/availability, the returns day-count, the
 * GPSR responsible person) is read LIVE per request, so a stale page can never quote a stale
 * price, a sold Piece as "Available", or a return window the studio has since changed (PRD
 * §18.5 R-1, DM-10).
 *
 * The route is `force-dynamic`: PRD §18.5 wanted an ISR static shell with a PPR dynamic hole,
 * but Next 16.2 merged per-route PPR (`experimental_ppr`) into the GLOBAL `cacheComponents`
 * flag, which would change caching semantics for every existing route (out of this phase's
 * scope). The equivalent, scoped, reversible shape is this: a dynamic route whose one expensive
 * read — the CMS body — is `unstable_cache`d (24h + the `page:{slug}` tag), while price,
 * availability and Settings stay live. Same guarantees, flagged for the Lead PM. (This is the
 * same posture the PDP already takes — `force-dynamic`, §7-local FR-PDP-007.)
 *
 * `generateStaticParams` is closed to the NINE launch slugs (FR-CMS-002) — 12D's six policy
 * pages plus 12E's about/faq/care. Any other slug → `notFound()`.
 */

export const dynamic = 'force-dynamic';

export function generateStaticParams(): { slug: PolicySlug }[] {
  return POLICY_SLUGS.map((slug) => ({ slug }));
}

/**
 * A marker for a degraded read INSIDE the `unstable_cache` callback. A degraded result must
 * NEVER enter the 24-hour cache — caching `{ data: null, degraded: true }` would poison the
 * page for a day after the CMS came back (proven live during 12D verification). Throwing
 * keeps the cache empty for the key; the caller catches and serves the carried result.
 */
class DegradedRead extends Error {
  constructor(readonly result: ContentResult<Page>) {
    super('degraded content read — not cached');
    this.name = 'DegradedRead';
  }
}

/**
 * The ONE content read, tag-cached under `page:{slug}` — the exact tag the webhook
 * revalidates (12C). Only a HEALTHY result is cached for 24 hours; a degraded read (dead
 * Sanity → last-good or null, 12B) is served for THIS request only and re-tried on the next,
 * so recovery is immediate rather than a day away. `cache()` dedupes the read between
 * `generateMetadata` and the page body. There is no second fetch path — this is the port.
 */
const loadPage = cache(async (slug: PolicySlug): Promise<ContentResult<Page>> => {
  const readLive = (): Promise<ContentResult<Page>> => sanityContentPort.getPage(slug);
  try {
    const cached = await unstable_cache(
      async () => {
        const result = await readLive();
        if (result.degraded) throw new DegradedRead(result);
        return result;
      },
      ['content-page', slug],
      { tags: [`page:${slug}`], revalidate: 86400 },
    )();
    // Belt and braces: a degraded value that somehow reached the cache (e.g. written by an
    // older build) is never served — read live instead.
    return cached.degraded ? readLive() : cached;
  } catch (error) {
    // The degraded read, uncached. Any OTHER cache failure degrades the same honest way —
    // the port itself never throws (12B).
    return error instanceof DegradedRead ? error.result : readLive();
  }
});

/**
 * The two blocks the pure renderer cannot resolve alone — the app supplies them: an
 * `imageBlock` becomes a Cloudinary-built `<img>`; a `productBlock` becomes the static shell +
 * the streamed live price/availability hole (§2.2, §2.3).
 */
const resolvers: PortableTextResolvers = {
  renderImageBlock: ({ mediaId, altText }) => <ContentImage mediaId={mediaId} altText={altText} />,
  renderProductBlock: ({ productId }) => <ProductBlock productId={productId} />,
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  if (!isPolicySlug(slug)) return {};
  const result = await loadPage(slug);
  if (result.data === null) {
    // Degraded cold → the minimal fallback still needs an honest title. CMS up but no such
    // document → the route 404s, and the metadata need not describe a page that won't render.
    if (!result.degraded) return {};
    return buildRouteMetadata(`/pages/${slug}`, undefined, {
      title: await settingsRepository.brandName(),
    });
  }
  const page = result.data;
  // §2.1: index, follow (a policy page is indexable) — self-canonical, `?…` never enters it.
  // 34g / NN-07: the shop name is a `Setting`, read live here (never the deleted env var).
  return buildRouteMetadata(`/pages/${slug}`, undefined, {
    title: `${page.seoTitle ?? page.title} · ${await settingsRepository.brandName()}`,
    description: page.seoDescription ?? page.dek ?? undefined,
  });
}

/**
 * The minimal fallback (§2.4, AC 6): wordmark + nav (from the storefront layout's Header),
 * one honest line, footer (the layout's Footer) — HTTP 200, never a blank page, never a stack
 * trace. Rendered only on a COLD degrade (Sanity down AND nothing in the last-good cache).
 */
function MinimalFallback() {
  return (
    <Container width="prose" className="py-16">
      <p className="text-body-l text-ink-secondary">
        This page is briefly unavailable while I update it. Everything in the shop still works —
        browse the pieces, or write to me and I&apos;ll answer.
      </p>
      <p className="mt-6 text-body-m">
        <a className="ui-link ui-link--inline" href="/shop">
          Browse the shop
        </a>
      </p>
    </Container>
  );
}

/**
 * The `policy` template (12D §2.1). 12E added `editorial-long` / `faq` / `care-hub` beside it
 * via the dispatch in the route body; this template is unchanged.
 */
function PolicyTemplate({ page, slug }: { page: Page; slug: PolicySlug }) {
  const crumbs = crumbsFor(page);
  return (
    <Container width="prose" className="py-12 md:py-16">
      {/* §2.5: BreadcrumbList JSON-LD on every /pages/* — static (the trail never changes). */}
      <PageJsonLd nodes={[breadcrumbNode(page, slug)]} />
      {/* §2.5: the returns MerchantReturnPolicy — its own live Setting read, streamed. */}
      {slug === 'returns' && (
        <Suspense fallback={null}>
          <ReturnPolicyJsonLd />
        </Suspense>
      )}

      <div className="mb-8">
        <Breadcrumbs items={crumbs} />
      </div>

      {/* §2.2: exactly ONE <h1> — the page title. */}
      <h1 className="font-display text-display-l text-ink-primary">{page.title}</h1>
      {page.dek !== null && page.dek.trim() !== '' && (
        <p className="mt-4 text-body-l text-ink-secondary">{page.dek}</p>
      )}

      <div className="mt-8">
        <PortableTextRenderer blocks={page.bodyPortableText} resolvers={resolvers} />
      </div>

      {/* §2.6: the GPSR responsible-person branch (OQ-04) — a live Setting read, streamed, so
          filling in one Setting row flips it with no deploy (AC 9). */}
      {slug === 'gpsr' && (
        <Suspense fallback={null}>
          <GpsrResponsibleSection />
        </Suspense>
      )}
    </Container>
  );
}

export default async function PagesRoute({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  // generateStaticParams is closed to six; any other slug is a real 404 (§2.1 / AC 1).
  if (!isPolicySlug(slug)) notFound();

  const result = await loadPage(slug);

  if (result.data === null) {
    // §2.4: degraded && !data → the minimal fallback, HTTP 200. A genuine "no such document"
    // (CMS up, degraded false) is a real 404 — every shipped slug has a seed behind it.
    if (result.degraded) return <MinimalFallback />;
    notFound();
  }

  // §2.4: degraded && data → render the cached content, NO error shown. The visitor sees the
  // page. The template dispatch (12E §2.2): about → editorial-long, faq → faq, care →
  // care-hub, the six policy slugs → policy. The param list is closed above, so an unknown
  // template is unreachable.
  const page = result.data;
  switch (slug) {
    case 'about':
      return <EditorialLongTemplate page={page} slug={slug} resolvers={resolvers} />;
    case 'faq':
      return <FaqTemplate page={page} slug={slug} resolvers={resolvers} />;
    case 'care':
      return <CareHubTemplate page={page} slug={slug} resolvers={resolvers} />;
    default:
      return <PolicyTemplate page={page} slug={slug} />;
  }
}
