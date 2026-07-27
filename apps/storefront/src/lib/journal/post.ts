import { sanityContentPort } from '@repo/adapter-sanity/content-port';
import type { ContentResult, JournalPost } from '@repo/core';
import { unstable_cache } from 'next/cache';
import { cache } from 'react';

/**
 * lib/journal/post — the ONE Sanity read behind `/journal/[slug]` (phase 14b §2).
 *
 * The caching shape is EXACTLY the mechanism `lib/journal/content.ts` (14a) and `lib/page` (12D)
 * use — no third mechanism, no global PPR flag: the ONE Sanity read (the post body) sits in
 * `unstable_cache` tagged `journal`, which 12C's webhook revalidates on ANY `JOURNAL_POST` publish
 * (it also revalidates `journal:{documentId}`, but the domain `JournalPost` carries no `_id`, so the
 * coarse `journal` tag is what a slug-keyed read can carry — a publish still busts it). An ordinary
 * request never pays the Sanity round trip.
 *
 * DM-10: this route reads WORDS only — no price, stock or availability — so the shell is safely
 * cacheable. **14c note:** 14c adds a LIVE Postgres read (the product block's price/availability) to
 * this route. It must NOT cache that read; the small change is to stream the block inside a
 * `<Suspense>` dynamic hole (the `/pages/*` productBlock pattern) or make the route request-time
 * dynamic. This shell read stays exactly as-is — the shell render and the (currently absent) block
 * data-fetch are already separable, so 14c is an addition, not a rewrite.
 *
 * A Sanity outage NEVER throws into the render: the port degrades to last-good or null (12B). Warm
 * cache ⇒ `{ data, degraded: true }`; cold ⇒ `{ data: null, degraded: true }`. The `DegradedRead`
 * guard keeps a degraded result out of the 24-hour cache so recovery is immediate, not a day away.
 */

/** The 24-hour floor: a publish busts it via the `journal` tag; this is belt-and-braces. */
const JOURNAL_POST_REVALIDATE_SECONDS = 86_400;

/**
 * The 12D `DegradedRead` marker, verbatim posture: a degraded read must NEVER enter the cache —
 * caching `{ degraded: true }` would freeze the last-good post even after the CMS recovered.
 * Throwing keeps the cache empty; the caller serves the carried result.
 */
class DegradedRead extends Error {
  constructor(readonly result: ContentResult<JournalPost>) {
    super('degraded journal-post read — not cached');
    this.name = 'DegradedRead';
  }
}

/**
 * The tag-cached single-post read, keyed by slug. `cache()` dedupes the read between
 * `generateMetadata` and the page body within one request. There is no second fetch path — this is
 * the port.
 */
export const loadJournalPost = cache(async (slug: string): Promise<ContentResult<JournalPost>> => {
  const readLive = (): Promise<ContentResult<JournalPost>> =>
    sanityContentPort.getJournalPost(slug);
  try {
    const cached = await unstable_cache(
      async () => {
        const result = await readLive();
        if (result.degraded) throw new DegradedRead(result);
        return result;
      },
      ['journal-post', slug],
      { tags: ['journal', `journal:${slug}`], revalidate: JOURNAL_POST_REVALIDATE_SECONDS },
    )();
    return cached.degraded ? readLive() : cached;
  } catch (error) {
    return error instanceof DegradedRead ? error.result : readLive();
  }
});
