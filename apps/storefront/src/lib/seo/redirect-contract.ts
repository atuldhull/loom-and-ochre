/**
 * The two names the proxy, the `/gone` page and the `not-found` backstop must agree on
 * (phase 15d §2.3/§2.4). They live in their own module because `not-found.tsx` must NOT import
 * `proxy.ts` — that would pull the whole redirect resolver, and with it a database client, into
 * the 404 page's module graph for the sake of one string.
 */

/**
 * The route that renders the 410's body. The proxy rewrites a soft-deleted PDP here and sets
 * the status; the page itself carries the words (SEO-24: a 410 is never empty).
 *
 * A direct `GET /gone` is ALSO a 410 — see `proxy.ts`. A page that says "this is gone" while
 * answering 200 is a soft-404, which is the thing SEO-24 exists to prevent.
 */
export const GONE_PATH = '/gone';

/**
 * The requested path, set by the proxy on the forwarded request so `not-found.tsx` can run the
 * canon §13.9 backstop against Postgres. Always SET, never appended: an inbound value is
 * overwritten before anything reads it.
 */
export const REQUESTED_PATH_HEADER = 'x-requested-path';

/**
 * "The proxy read Postgres for THIS path on THIS request, and no live `Redirect` answers it."
 *
 * WHY IT EXISTS. The backstop in `not-found.tsx` deliberately does not share the proxy's cache
 * (canon §13.9) — which means that without this header EVERY 404 costs an uncached Postgres
 * query, and `GET /random-string-{n}` is a free denial of service again through the back door,
 * with the negative cache in front of it doing nothing. Measured on the wire: 2 queries per
 * repeated unknown path, where §5 AC 10 requires zero.
 *
 * The backstop exists for a COLD, STALE or DEAD cache. A cold cache is not one of those in
 * practice: a cold entry makes the proxy read Postgres, and that read is authoritative — no
 * useful second opinion exists microseconds later. So the proxy says when its answer came
 * straight from the database, and only then may the backstop stand down. Anything else — a
 * cached (possibly stale) miss, a lookup that threw, a request the proxy never saw — leaves the
 * header ABSENT and the backstop runs. Fail-safe by construction: doubt means "look it up".
 *
 * It is NOT an authorisation signal and can never become one (CVE-2025-29927). Like
 * `REQUESTED_PATH_HEADER` it is always SET, never appended, so a forged inbound value is
 * discarded; and the worst a forged value could ever buy is a redirect the visitor does NOT get.
 */
export const REDIRECT_LOOKUP_HEADER = 'x-redirect-lookup';

/** The only value `REDIRECT_LOOKUP_HEADER` ever carries. Its absence is the other state. */
export const REDIRECT_LOOKUP_FRESH = 'fresh';
