/**
 * adapters/indexnow/report — the reporting seam for IndexNow (phase 15c §2.1).
 *
 * Sentry is phase 49's (no `@sentry/*` package exists in this repo yet), so — exactly as in
 * `apps/storefront/src/lib/observability.ts` and `adapters/sanity/report.ts` — an event is one
 * structured line in the server log today, and phase 49 re-points THESE functions at
 * `Sentry.captureMessage` / `Sentry.addBreadcrumb` without touching a call site.
 *
 * SEO-15 is a `[SHOULD]`: **a failure here alerts nobody and blocks nothing.** That is why
 * every function returns `void`, none throws, and none of them is ever awaited by a caller
 * that could fail because of it.
 *
 * NOTHING IN THIS FILE EVER PRINTS THE KEY. The IndexNow key is public by design, but a log
 * line is not the place to prove it: we log counts and reasons, never the credential-shaped
 * value and never the endpoint's response body.
 */

/**
 * `INDEXNOW_KEY` is unset — the supported default (§2.2). Not an error and not a warning: the
 * app is configured exactly as a fresh clone is, and the submission simply did not happen.
 * ONE breadcrumb per submission, so the reason a publish told nobody is discoverable.
 */
export function reportIndexNowSkipped(urlCount: number): void {
  console.info(`INDEXNOW_SKIPPED reason=no-key urls=${urlCount}`);
}

/**
 * The submission failed — a network error, a timeout, or a non-2xx from the endpoint. The
 * sitemap has already been rebuilt and the caller returns 200 regardless (§4 constraint 3):
 * search engines re-read the sitemap on their own schedule, so a missed ping costs latency,
 * never correctness.
 */
export function reportIndexNowFailure(detail: string, urlCount: number): void {
  console.error(`INDEXNOW_FAILED urls=${urlCount} detail=${detail}`);
}
