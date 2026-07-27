import { nodeCryptoHash } from '@repo/adapter-local/node-crypto';
import { submitUrls } from '@repo/adapter-indexnow/client';
import { buildUrlSet, contentHash, type SitemapEntry } from '@repo/core';
import { revalidateTag } from 'next/cache';
import { createHash, timingSafeEqual } from 'node:crypto';

import { env } from '../../env';
import { SITEMAP_CACHE_TAG } from './documents';
import { CHILD_ENTRIES, SITEMAP_CHILDREN } from './entries';
import { redisSitemapStateStore, type SitemapStateStore } from './state-store';

/**
 * lib/sitemap/revalidate — **the `JOB-08` body** (phase 15c §2.3; PRD §20.7, §17.5.1 SM-8,
 * §17.6 SEO-15).
 *
 * BO-1, AS SHIPPED: §20.7 wants `JOB-08` to be an Inngest function, and **Inngest does not
 * exist until phase 27**. Phase 12 set the precedent — do the work inline in a route handler,
 * do not build Inngest early. So the work lives HERE, in a single exported function **with no
 * Next.js type in its signature**, and `app/api/internal/revalidate-sitemap/route.ts` is a
 * thin POST wrapper around it. **PHASE 27 LIFTS THIS FUNCTION INTO `jobs/job-08-sitemap.ts`
 * UNCHANGED** — that is what the signature is for.
 *
 * BO-3, AS SHIPPED: **this is the SEAM, not the caller.** There is no publish action until
 * phase 35, so the trigger is a `curl` with the shared secret and a nightly cron.
 * **PHASE 35's `product.publish` CALLS THIS ROUTE.** If it does not, a published piece reaches
 * Bing only at the next nightly run, and nothing will say so.
 *
 * THE PROPERTIES THIS FILE OWES, each of which has an acceptance test:
 *  1. **Constant-time authentication.** A `!==` on `REVALIDATE_SECRET` is a timing oracle on a
 *     value that can rewrite what search engines are told to crawl. See `secretMatches`.
 *  2. **Idempotence on `date + contentHash`.** A repeat over unchanged bytes is a no-op that
 *     returns `{ skipped: true }` and sends nothing.
 *  3. **It never throws and never 500s** (SM-8). Every failure is reported and answered 200: a
 *     stale sitemap is a P3, not an incident, and a sitemap rebuild must never block a write.
 *  4. **It never pings Google.** §20.7 says `JOB-08` "pings Google"; §17.6 says Google does not
 *     support IndexNow and that its Indexing API is `JobPosting`/`BroadcastEvent` only, so
 *     using it for products is a policy violation. **§17.6 wins** (SEO-16, CI-grepped).
 */

/** What the caller learns. No `Request`, no `Response`, no `NextResponse` — deliberately. */
export type RevalidateSitemapResult = {
  /** False ⇒ the secret did not match. The route turns this into a 401 and nothing else. */
  readonly authorised: boolean;
  /** True ⇒ the idempotency key was unchanged: no revalidation, no submission, no write. */
  readonly skipped: boolean;
  /** The URLs handed to IndexNow this run. Empty on a skip, a baseline or a failure. */
  readonly submittedUrls: readonly string[];
};

/** The optional seams. Both default to production; both exist so a test can drive the body. */
export type RevalidateSitemapInput = {
  /** The `x-revalidate-secret` header value, or `null` when the header was absent. */
  readonly secret: string | null;
  /** The clock, for the date half of the idempotency key. Defaults to now. */
  readonly now?: Date;
  /** Where the last run's key and fingerprints live. Defaults to Upstash Redis. */
  readonly store?: SitemapStateStore;
  /** The IndexNow submission. Defaults to the adapter, which never throws. */
  readonly submit?: (urls: readonly string[]) => Promise<void>;
};

const UNAUTHORISED: RevalidateSitemapResult = {
  authorised: false,
  skipped: false,
  submittedUrls: [],
};

/**
 * Constant-time secret comparison.
 *
 * `crypto.timingSafeEqual` throws a `RangeError` on unequal-length buffers, and length-checking
 * first would itself leak the secret's length. So both values are SHA-256'd — always 32 bytes,
 * whatever went in — and the digests are compared. Equal digests mean equal secrets (SHA-256 is
 * collision-resistant); unequal lengths are handled without a branch on the secret, and a wrong
 * secret of any length returns `false` rather than throwing.
 *
 * Exported so a test can prove the property directly, and so the next person who is tempted to
 * write `provided !== env.REVALIDATE_SECRET` finds the reason it is not written that way.
 */
export function secretMatches(provided: string | null | undefined, expected: string): boolean {
  if (provided === null || provided === undefined) return false;
  const providedDigest = createHash('sha256').update(provided, 'utf8').digest();
  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

/**
 * The whole job. Never throws.
 *
 * ORDER MATTERS, and it is the order §2.3 lists:
 *   1. authenticate — **a wrong or missing secret does nothing at all**: no DB read, no
 *      revalidation, no submission, no cache write. That is why this is the first statement;
 *   2. build the current bytes and derive `date + contentHash`;
 *   3. an unchanged key ⇒ `{ skipped: true }` and stop;
 *   4. `revalidateTag('sitemap')`;
 *   5. submit the URLs that ACTUALLY CHANGED — never the whole catalogue;
 *   6. record the new state.
 */
export async function revalidateSitemap(
  input: RevalidateSitemapInput,
): Promise<RevalidateSitemapResult> {
  // --- 1. Authenticate, before anything observable happens ---------------------------------
  if (!secretMatches(input.secret, env.REVALIDATE_SECRET)) return UNAUTHORISED;

  const store = input.store ?? redisSitemapStateStore;
  const submit = input.submit ?? submitUrls;
  const now = input.now ?? new Date();

  try {
    // --- 2. The current bytes, read FRESH ---------------------------------------------------
    // Deliberately NOT through `loadSitemapChild`: that reads the `sitemap`-tagged cache, which
    // is precisely the stale thing we are here to replace. The entries come straight from the
    // repository and the content port, and are serialised by the one serialiser that writes a
    // sitemap byte (`core/seo/sitemap.ts`) — so the hash below is the hash of the file the
    // routes are about to serve, not of an approximation of it.
    const entries: SitemapEntry[] = [];
    const documents: string[] = [];
    for (const child of SITEMAP_CHILDREN) {
      const childEntries = await CHILD_ENTRIES[child]();
      entries.push(...childEntries);
      documents.push(buildUrlSet(childEntries));
    }

    // The §20.7 idempotency key: `date + a content hash`. The date is UTC and the hash is
    // SHA-256 of the serialised bytes of all five children (15b's `contentHash`, which is
    // byte-deterministic over unchanged data by construction — SEO-13). The date half is what
    // makes the nightly cron a real run rather than a permanent no-op once the catalogue
    // settles; the hash half is what makes a burst of publishes cost one rebuild, not ten.
    const key = `${now.toISOString().slice(0, 10)}:${contentHash(documents.join('\n'), nodeCryptoHash)}`;

    const previous = await store.read();

    // --- 3. Idempotence ---------------------------------------------------------------------
    if (previous !== null && previous.key === key) {
      return { authorised: true, skipped: true, submittedUrls: [] };
    }

    // --- 4. Bust the one tag ----------------------------------------------------------------
    // Every sitemap document — the index and all five children — is cached under this single
    // tag by `lib/sitemap/documents.ts`. There is no second tag scheme, here or in the Sanity
    // webhook. 'max' is Next 16's required cache profile argument.
    revalidateTag(SITEMAP_CACHE_TAG, 'max');

    // --- 5. Tell IndexNow what changed ------------------------------------------------------
    const urls = fingerprint(entries);
    const changed = changedUrls(previous?.urls ?? null, urls);
    await submit(changed);

    // --- 6. Record the run ------------------------------------------------------------------
    await store.write({ key, urls });

    return { authorised: true, skipped: false, submittedUrls: changed };
  } catch (error) {
    // SM-8 / §4 constraint 3: the job never 500s. The cache is deliberately left ALONE on a
    // failed projection — busting the tag would only push the same failure onto the next
    // visitor's request, and a slightly stale sitemap beats a 500 on `/sitemap.xml`.
    reportSitemapRevalidationFailed(error);
    return { authorised: true, skipped: false, submittedUrls: [] };
  }
}

/**
 * `loc → lastmod` (the empty string when a URL carries no `<lastmod>`), which is the whole
 * fingerprint a URL needs: `lastmod` is the entity's real `updatedAt`, so a URL whose date
 * moved is a URL whose page changed.
 *
 * A `loc` appears in two children (a PDP is in both `sitemap-products.xml` and
 * `sitemap-images.xml`), so the later date wins — one URL, one fingerprint, and no dependence
 * on which child happened to be read first.
 */
function fingerprint(entries: readonly SitemapEntry[]): Record<string, string> {
  const urls: Record<string, string> = {};
  for (const entry of entries) {
    const lastmod = entry.lastmod ?? '';
    const existing = urls[entry.loc];
    if (existing === undefined || lastmod > existing) urls[entry.loc] = lastmod;
  }
  return urls;
}

/**
 * The URLs that actually changed — **never the whole catalogue** (§2.3 step 4).
 *
 * A URL is submitted when it is NEW or when its `lastmod` moved. Two deliberate omissions:
 *
 *  - **A REMOVED URL IS NOT SUBMITTED.** An unpublished piece 404s, and we never advertise a
 *    URL we would not put in a sitemap (SM-1/SEO-12). It also makes the degraded-content case
 *    safe: when Sanity is unreachable the Journal entries vanish from the projection, and a
 *    removal ping would turn an outage into a crawl storm.
 *  - **NO PREVIOUS STATE MEANS NOTHING IS SUBMITTED.** A cold or unreachable store means "we
 *    do not know what changed", and upgrading that to "everything changed" would ping every
 *    URL on the site each time Redis is flushed. The run records a baseline instead, and the
 *    next publish — or the next nightly — sends the real, small list.
 */
function changedUrls(
  previous: Readonly<Record<string, string>> | null,
  current: Readonly<Record<string, string>>,
): readonly string[] {
  if (previous === null) return [];
  const changed: string[] = [];
  for (const [loc, lastmod] of Object.entries(current)) {
    const before = previous[loc];
    if (before === undefined || before !== lastmod) changed.push(loc);
  }
  // Sorted so two runs over the same change produce the same request body.
  return changed.sort();
}

/**
 * The failure seam. Phase 49 re-points this at Sentry without touching the call site — the
 * same contract as `lib/observability.ts`. A failed sitemap rebuild raises an owner alert, not
 * a 500 (SM-8).
 */
function reportSitemapRevalidationFailed(error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`SITEMAP_REVALIDATION_FAILED detail=${detail}`);
}
