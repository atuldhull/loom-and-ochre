import { buildSitemapIndex, buildUrlSet, maxLastmod, type SitemapChild } from '@repo/core';
import { unstable_cache } from 'next/cache';

import { absoluteUrl, CHILD_ENTRIES, SITEMAP_CHILDREN, type SitemapChildName } from './entries';

/**
 * lib/sitemap/documents — the cached XML documents behind the six routes (phase 15b §2.3).
 *
 * **The cache tag is `sitemap` and the backstop is nightly**, on every one of the six. That is
 * the whole seam 15c needs: a `revalidateTag('sitemap')` from the publish path or the Sanity
 * webhook is then a two-line change rather than a rewrite. Wiring it now is the point; nothing
 * in this phase busts the tag (15c ships the buster — no revalidate route, no cron, no
 * IndexNow here, §3).
 *
 * A degraded read never poisons the cache in the phase-12D sense here, because there is
 * nothing to poison: every entry set is derived from Postgres (which is the system of record)
 * or from the content port, which already degrades to last-good on its own. What the cache
 * must never hold is a CLOCK — and it cannot: `core/seo/sitemap.ts` writes no timestamp of its
 * own, so re-serialising unchanged data is byte-identical (SM-2 / SEO-13).
 */

/** The nightly backstop (§2.3). A publish busts the `sitemap` tag long before this fires. */
export const SITEMAP_REVALIDATE_SECONDS = 86_400;

/** The one cache tag. 15c's buster targets exactly this string. */
export const SITEMAP_CACHE_TAG = 'sitemap';

/** One child file: its serialised XML and the max `lastmod` the index must quote for it. */
export type SitemapDocument = { readonly xml: string; readonly lastmod: string | null };

async function buildChild(child: SitemapChildName): Promise<SitemapDocument> {
  const entries = await CHILD_ENTRIES[child]();
  return { xml: buildUrlSet(entries), lastmod: maxLastmod(entries) };
}

/** The tag-cached child document. `unstable_cache` is the same mechanism phases 12–14 use. */
export function loadSitemapChild(child: SitemapChildName): Promise<SitemapDocument> {
  return unstable_cache(() => buildChild(child), ['sitemap-child', child], {
    tags: [SITEMAP_CACHE_TAG],
    revalidate: SITEMAP_REVALIDATE_SECONDS,
  })();
}

/**
 * The index. §17.5.1: each child's `<lastmod>` is the MAX of that child's own entries —
 * **never `now()`**, for exactly SM-2's reason.
 */
export function loadSitemapIndex(): Promise<string> {
  return unstable_cache(
    async () => {
      const children: SitemapChild[] = [];
      for (const child of SITEMAP_CHILDREN) {
        const document = await loadSitemapChild(child);
        children.push({ loc: absoluteUrl(`/${child}`), lastmod: document.lastmod });
      }
      return buildSitemapIndex(children);
    },
    ['sitemap-index'],
    { tags: [SITEMAP_CACHE_TAG], revalidate: SITEMAP_REVALIDATE_SECONDS },
  )();
}

/** The one response shape for all six routes. XML, UTF-8, and cheap to re-fetch. */
export function xmlResponse(xml: string): Response {
  return new Response(xml, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      // A sitemap a CDN pins for a day is a sitemap we cannot correct for a day; the server
      // side is already cached under the `sitemap` tag.
      'cache-control': 'public, max-age=0, must-revalidate',
    },
  });
}
