import 'server-only';

import { env } from '@repo/env';

import { reportIndexNowFailure, reportIndexNowSkipped } from './report';

/**
 * adapters/indexnow/client — the IndexNow submission client (phase 15c §2.1; PRD §17.6,
 * SEO-15 `[SHOULD]`).
 *
 * This is the only file in the repository that names IndexNow's endpoint (canon §3: the
 * vendor's name appears under `adapters/` and nowhere else). `core/seo` stays framework-free
 * and network-free; the route handler decides WHICH urls changed, this file decides HOW they
 * are told.
 *
 * **WE NEVER PING GOOGLE.** PRD §20.7 says `JOB-08` "pings Google"; §17.6 says Google does not
 * support IndexNow and that its Indexing API is `JobPosting`/`BroadcastEvent` only — using it
 * for products is a policy violation. §17.6 wins, SEO-16 makes it a `[MUST]`, and
 * `tests/ci/seo-guards.test.ts` greps the whole tree for that API's hostname (the literal
 * string is deliberately absent from this file, so a raw grep finds nothing outside the guard
 * and the PRD). The engines behind this endpoint are Bing, Yandex, Naver, Seznam and Yep — and
 * Bing's index feeds ChatGPT and Copilot (§17.17), which is the real reason this exists.
 *
 * No SDK: one `fetch` against the documented REST endpoint, the same ruling
 * `adapters/upstash/client.ts` and `adapters/resend/email-port.ts` made.
 *
 * **It never throws.** Every failure path — unset key, network error, timeout, non-2xx —
 * reports and returns. SEO-15 is a `[SHOULD]`: a failure alerts nobody and blocks nothing, and
 * a failed ping must never fail the sitemap revalidation that triggered it (§4 constraint 3).
 */

/** The one endpoint. Submitting here notifies every participating engine at once. */
const ENDPOINT = 'https://api.indexnow.org/indexnow';

/** IndexNow's documented ceiling: at most 10,000 URLs in one submission. */
export const MAX_URLS_PER_SUBMISSION = 10_000;

/** A ping is a courtesy and must never hold a request open — the same 5 s as an email send. */
const SUBMIT_TIMEOUT_MS = 5000;

/** The key, or `undefined` when it is unset — which is the supported default (§2.2). */
const KEY = env.INDEXNOW_KEY;

/** False on a fresh clone: no key is provisioned, every submission no-ops honestly. */
export const isConfigured = KEY !== undefined;

/**
 * Submit changed URLs to IndexNow, in batches of at most 10,000.
 *
 * `urls` are absolute URLs on our own origin — the endpoint rejects a submission whose URLs do
 * not match `host`, which is exactly the ownership check the `{key}.txt` file completes.
 *
 * With no key: **zero fetches and one breadcrumb.** With an empty list: nothing at all — an
 * idempotent re-run that found no changes must not send an empty POST (§4 constraint 1).
 */
export async function submitUrls(urls: readonly string[]): Promise<void> {
  if (urls.length === 0) return;

  if (KEY === undefined) {
    reportIndexNowSkipped(urls.length);
    return;
  }

  const origin = env.NEXT_PUBLIC_SITE_URL.replace(/\/+$/, '');
  const host = hostOf(origin);
  const keyLocation = `${origin}/${KEY}.txt`;

  for (let start = 0; start < urls.length; start += MAX_URLS_PER_SUBMISSION) {
    const batch = urls.slice(start, start + MAX_URLS_PER_SUBMISSION);
    await submitBatch({ host, key: KEY, keyLocation, urlList: [...batch] });
  }
}

/** One POST. Catches everything: this function is why `submitUrls` cannot throw. */
async function submitBatch(body: {
  host: string;
  key: string;
  keyLocation: string;
  urlList: string[];
}): Promise<void> {
  try {
    const response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
    });
    // 200 and 202 are both success; 403 means the key file did not verify, 422 that a URL did
    // not match `host`. All of them are ours to fix, none of them is the caller's to fail on.
    if (!response.ok) reportIndexNowFailure(`HTTP ${response.status}`, body.urlList.length);
  } catch (error) {
    reportIndexNowFailure(
      error instanceof Error ? error.message : 'fetch failed',
      body.urlList.length,
    );
  }
}

/** The bare host of an absolute origin. `URL` exists here — this is an adapter, not `core/`. */
function hostOf(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    // NEXT_PUBLIC_SITE_URL is `z.url()`-validated at boot, so this is unreachable; returning
    // the raw value keeps the failure a rejected submission rather than a thrown request.
    return origin;
  }
}
