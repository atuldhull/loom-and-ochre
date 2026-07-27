import { revalidateSitemap } from '../../../../lib/sitemap/revalidate';

/**
 * `POST /api/internal/revalidate-sitemap` — the `JOB-08` seam (phase 15c §2.3; PRD §20.7,
 * §17.5.1 SM-8, §17.6 SEO-15).
 *
 * **A THIN WRAPPER AND NOTHING MORE.** All of the work — the constant-time authentication, the
 * `date + contentHash` idempotency, the `revalidateTag('sitemap')` and the IndexNow submission
 * — lives in `lib/sitemap/revalidate.ts` in one function with no Next.js type in its signature,
 * because **phase 27 lifts that function into `jobs/job-08-sitemap.ts` unchanged** (BO-1).
 * Everything Next-shaped is here, in fourteen lines, and none of it is worth lifting.
 *
 * **BO-3: this route IS the trigger.** There is no publish action until phase 35 and no Console
 * until phase 33, so today the caller is `curl` (or the nightly cron in `vercel.json`):
 *
 *   curl -X POST http://localhost:3000/api/internal/revalidate-sitemap \
 *        -H "x-revalidate-secret: $REVALIDATE_SECRET"
 *
 * **Phase 35's `product.publish` calls this.**
 *
 * IT IS A ROUTE HANDLER WITH A SHARED-SECRET HEADER, NOT A SERVER ACTION. There is no
 * `mutation()` wrapper, no capability matrix and no session here — those are phase 32's, and
 * this endpoint carries no actor and mutates no row. It writes exactly one thing: a cache tag.
 *
 * A POST, never a GET: it is not safe, not idempotent in the HTTP sense, and must never be
 * reachable by a prefetch, a link or an image tag.
 *
 * **THE NIGHTLY CRON IS REGISTERED AND IS NOT YET WIRED, AND THAT IS FLAGGED, NOT HIDDEN.**
 * `vercel.json` carries the §20.7 daily entry at `30 21 * * *` UTC — 03:00 IST — pointing at
 * this path. But **Vercel invokes a cron with a GET and an `Authorization: Bearer $CRON_SECRET`
 * header**, and this route is a POST with an `x-revalidate-secret` header, exactly as §2.3
 * specifies. Nothing is deployed yet, so nothing is broken today, and the 24-hour `revalidate`
 * backstop in `lib/sitemap/documents.ts` covers the same ground unaided. **At the first deploy
 * the platform trigger must be reconciled** — either a GET arm authenticated by `CRON_SECRET`,
 * or an external scheduler that can POST. Inventing a second authentication path here, for a
 * platform this repo has never run on, would be improvising ahead of the evidence.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  // The secret is compared in CONSTANT TIME inside `revalidateSitemap`, before any side effect.
  // A wrong or missing header returns 401 and does nothing at all: no revalidation, no IndexNow
  // call, no DB read (§5 AC 2).
  const result = await revalidateSitemap({ secret: request.headers.get('x-revalidate-secret') });

  if (!result.authorised) {
    // A security event, logged without the secret and without the attempted value (§4 rule 3).
    console.warn('[revalidate-sitemap] rejected: bad or missing x-revalidate-secret');
    return new Response(null, { status: 401 });
  }

  // SM-8: it never 500s. `revalidateSitemap` catches its own failures and reports them, so the
  // only status this arm can return is 200 — a failed sitemap rebuild is a P3, never an
  // incident, and it must never block the write that triggered it.
  //
  // The body is exactly `{ skipped }` — the shape §2.3 specifies and the one the cron, the
  // phase-35 publish action and a `curl` all read. The list of submitted URLs is deliberately
  // NOT echoed: the caller is a job, not a human, and a response body is not a report.
  return Response.json({ skipped: result.skipped }, { status: 200 });
}
