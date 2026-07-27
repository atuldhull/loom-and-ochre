import { sanityContentPort } from '@repo/adapter-sanity/content-port';
import type { ContentResult, Page } from '@repo/core';
import { unstable_cache } from 'next/cache';
import { cache } from 'react';

/**
 * lib/studio/content — the ONE Sanity read behind `/studio` (phase 14d §2).
 *
 * The caching shape is EXACTLY the mechanism phases 12/13/14 already use (no third mechanism, no
 * global PPR flag): the words — the `PAGE` document with slug `studio` — sit in `unstable_cache`
 * tagged `page:studio`, the exact tag 12C's webhook revalidates on a `PAGE` publish, so a publish
 * busts the story and an ordinary request never pays the Sanity round trip. Everything COMMERCIAL
 * (the live grids, the numbers-strip counts) is read per request in the route, which is
 * `force-dynamic` — a stale story can never quote a stale price or a sold Piece as available (DM-10).
 *
 * A Sanity outage NEVER throws into the render: the port already degrades to last-good or null
 * (12B). Warm cache ⇒ `{ data: page, degraded: true }` — the last-good story still renders (canon
 * §13.9); cold ⇒ `{ data: null, degraded: true }` ⇒ the route's minimal fallback, HTTP 200, never a
 * 500 (AC 7).
 */

/** The PAGE slug the Artisan story lives under. `/studio` is its own route, not `/pages/studio`. */
export const STUDIO_PAGE_SLUG = 'studio';

/** The 24-hour window: a publish busts it via the `page:studio` tag; this is the belt-and-braces floor. */
const STUDIO_REVALIDATE_SECONDS = 86_400;

/**
 * The 12D `DegradedRead` marker, verbatim posture: a degraded read must NEVER enter the cache —
 * caching `{ degraded: true }` would freeze the last-good story for a day after the CMS recovered.
 * Throwing keeps the cache empty for the key; the caller serves the carried result.
 */
class DegradedRead extends Error {
  constructor(readonly result: ContentResult<Page>) {
    super('degraded studio-page read — not cached');
    this.name = 'DegradedRead';
  }
}

/**
 * The tag-cached story read. `cache()` dedupes it between `generateMetadata` and the page body.
 * There is no second fetch path — this is the port.
 */
export const loadStudioPage = cache(async (): Promise<ContentResult<Page>> => {
  const readLive = (): Promise<ContentResult<Page>> => sanityContentPort.getPage(STUDIO_PAGE_SLUG);
  try {
    const cached = await unstable_cache(
      async () => {
        const result = await readLive();
        if (result.degraded) throw new DegradedRead(result);
        return result;
      },
      ['content-page', STUDIO_PAGE_SLUG],
      { tags: [`page:${STUDIO_PAGE_SLUG}`], revalidate: STUDIO_REVALIDATE_SECONDS },
    )();
    // Belt and braces: a degraded value that somehow reached the cache is never served.
    return cached.degraded ? readLive() : cached;
  } catch (error) {
    return error instanceof DegradedRead ? error.result : readLive();
  }
});
