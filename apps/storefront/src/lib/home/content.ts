import { sanityContentPort } from '@repo/adapter-sanity/content-port';
import type { ContentResult, HomeModule, HomeModuleView } from '@repo/core';
import { orderHomeModules } from '@repo/core';
import { unstable_cache } from 'next/cache';
import { cache } from 'react';

import { reportHomeModuleDropped } from '../observability';

/**
 * lib/home/content — the ONE Sanity read on the homepage (phase 13b §2.2, AC 1/AC 11).
 *
 * The caching shape is EXACTLY the mechanism phases 12/13a already use (§2.2's own instruction:
 * no third mechanism, no global PPR flag). The route is `force-dynamic`; this ONE Sanity read
 * (the module words + art direction) sits in `unstable_cache` tagged `home` — the exact tag
 * 12C's webhook revalidates on a `HOME_MODULE` publish — with a 60 s window and the 12D
 * `DegradedRead` guard so a degraded result never poisons the cache. Every price, count and
 * availability is a live per-request Postgres read in the module bodies (DM-10) and is never
 * baked into anything cached — which is why selling a Piece and reloading `/` flips its card to
 * `Sold` with no revalidate (AC-HOME-03).
 *
 * A Sanity outage NEVER throws into the render: the port already degrades to last-good or null
 * (12B), and `orderHomeModules` drops any malformed or price-bearing document (DM-10) rather
 * than blanking the page. Cold cache ⇒ no editorial modules ⇒ the page still returns 200.
 */

/** The 60 s window: an editorial reorder shows within a minute even without the webhook (AC 1). */
const HOME_REVALIDATE_SECONDS = 60;

/**
 * The 12D `DegradedRead` marker, verbatim posture: a degraded read must NEVER enter the cache —
 * caching `{ degraded: true }` would freeze the last-good words even after the CMS recovered.
 * Throwing keeps the cache empty; the caller serves the carried result.
 */
class DegradedRead extends Error {
  constructor(readonly result: ContentResult<readonly HomeModule[]>) {
    super('degraded home-module read — not cached');
    this.name = 'DegradedRead';
  }
}

/** The tag-cached list read, mirroring the collection page's `loadEditorial` exactly. */
const loadHomeModuleList = cache(async (): Promise<ContentResult<readonly HomeModule[]>> => {
  const readLive = () => sanityContentPort.listHomeModules();
  try {
    const cached = await unstable_cache(
      async () => {
        const result = await readLive();
        if (result.degraded) throw new DegradedRead(result);
        return result;
      },
      ['home-modules'],
      { tags: ['home'], revalidate: HOME_REVALIDATE_SECONDS },
    )();
    return cached.degraded ? readLive() : cached;
  } catch (error) {
    return error instanceof DegradedRead ? error.result : readLive();
  }
});

/**
 * The ordered, validated home-module stack for `/`. Sanity down + warm cache ⇒ last-good;
 * cold ⇒ `[]` (no editorial, still 200). A price-bearing document is dropped and reported to
 * the Sentry seam (DM-10, AC 3).
 */
export async function loadHomeModules(): Promise<HomeModuleView[]> {
  const result = await loadHomeModuleList();
  return orderHomeModules(result.data ?? [], reportHomeModuleDropped);
}
