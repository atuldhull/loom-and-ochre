import { sanityContentPort } from '@repo/adapter-sanity/content-port';
import type { ContentResult, JournalPost } from '@repo/core';
import { unstable_cache } from 'next/cache';
import { cache } from 'react';

/**
 * lib/journal/content — the ONE Sanity read behind `/journal` (phase 14a §2).
 *
 * The caching shape is EXACTLY the mechanism phases 12/13 use (§2: no third mechanism, no global
 * PPR flag): the ONE Sanity read — the published-post list — sits in `unstable_cache` tagged
 * `journal`, the exact tag 12C's webhook revalidates on a `JOURNAL_POST` publish, so a publish
 * busts the index and an ordinary request never pays the Sanity round trip. There are NO prices on
 * this route, so ISR is safe here (§2) — unlike the post route (14c), nothing commercial is read.
 *
 * A Sanity outage NEVER throws into the render: the port already degrades to last-good or null
 * (12B). Warm cache ⇒ `{ data: [...], degraded: true }`; cold ⇒ `{ data: null, degraded: true }`.
 * The 12D `DegradedRead` guard keeps a degraded result out of the 24-hour cache so recovery is
 * immediate rather than a day away.
 */

/** The 24-hour window: a publish busts it via the `journal` tag; this is the belt-and-braces floor. */
const JOURNAL_REVALIDATE_SECONDS = 86_400;

/**
 * The 12D `DegradedRead` marker, verbatim posture: a degraded read must NEVER enter the cache —
 * caching `{ degraded: true }` would freeze the last-good list even after the CMS recovered.
 * Throwing keeps the cache empty; the caller serves the carried result.
 */
class DegradedRead extends Error {
  constructor(readonly result: ContentResult<readonly JournalPost[]>) {
    super('degraded journal-list read — not cached');
    this.name = 'DegradedRead';
  }
}

/**
 * The tag-cached list read, mirroring `lib/home/content.ts` exactly. `cache()` dedupes the read
 * between `generateMetadata` and the page body. There is no second fetch path — this is the port.
 */
export const loadJournalPosts = cache(async (): Promise<ContentResult<readonly JournalPost[]>> => {
  const readLive = () => sanityContentPort.listJournalPosts();
  try {
    const cached = await unstable_cache(
      async () => {
        const result = await readLive();
        if (result.degraded) throw new DegradedRead(result);
        return result;
      },
      ['journal-posts'],
      { tags: ['journal'], revalidate: JOURNAL_REVALIDATE_SECONDS },
    )();
    return cached.degraded ? readLive() : cached;
  } catch (error) {
    return error instanceof DegradedRead ? error.result : readLive();
  }
});
