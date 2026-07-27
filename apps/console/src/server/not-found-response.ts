import { adminSecurityHeaders } from './security-headers';

/**
 * THE ONE 404 ON THE ADMIN ORIGIN.
 *
 * `SEC-204` / `SEC-213` / `SEC-236` / `SEC-237`: "not allowlisted", "your `AdminUser` row is
 * disabled", "you have no session" and "there is no such page" must be indistinguishable in
 * **body, status, headers AND timing**. So they are not four answers that happen to look alike
 * — they are ONE function, and every path that 404s calls it. There is no second 404 body
 * anywhere in this app.
 *
 * Phase 30a §2.2: do NOT try to make Next's rendered `not-found.tsx` byte-identical to this
 * `Response`. It never will be — React emits a build id and a flight payload, and two renders
 * of the same page are not byte-identical even to each other. Unknown paths are therefore
 * served from route handlers (`app/[...unmatched]/route.ts` and `app/route.ts`), never from a
 * rendered page.
 */

/**
 * One frozen, script-free HTML document. Constant bytes, forever.
 *
 * One line of copy. No brand, no wordmark, no link, no hint, no `<script>`, no stylesheet, no
 * request id, no timestamp — anything that varies is a side channel, and anything specific to
 * this shop tells a stranger they found the right host.
 */
export const ADMIN_NOT_FOUND_HTML =
  '<!doctype html>\n' +
  '<html lang="en">\n' +
  '<head>\n' +
  '<meta charset="utf-8">\n' +
  '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
  '<meta name="robots" content="noindex, nofollow">\n' +
  '<title>Not found</title>\n' +
  '</head>\n' +
  '<body>\n' +
  '<main><p>This page could not be found.</p></main>\n' +
  '</body>\n' +
  '</html>\n';

/**
 * `SEC-237`: a fixed timing floor on every admin authentication response, jittered, so that
 * response time cannot distinguish "we looked you up in Postgres and rejected you" from "there
 * is nothing here". 400 ms is the PRD's assumed figure; the jitter stops the floor itself from
 * being a fingerprint.
 */
export const ADMIN_TIMING_FLOOR_MS = 400;
export const ADMIN_TIMING_JITTER_MS = 50;

/**
 * The frozen header map. Built from the one shared header function with `nonce: null` and a
 * pathname that is deliberately NOT `/signin`, because these headers must be the same for every
 * 404 on every path — including a 404 under `/signin/`.
 */
const NOT_FOUND_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  ...adminSecurityHeaders({ pathname: '/', nonce: null }),
  'content-type': 'text/html; charset=utf-8',
});

/** The headers this function emits, exposed so a test can assert the whole map, not a subset. */
export function adminNotFoundHeaders(): Record<string, string> {
  return { ...NOT_FOUND_HEADERS };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 0…ADMIN_TIMING_JITTER_MS, from the platform CSPRNG. Web Crypto, so this runs in any runtime. */
function jitterMs(): number {
  const buffer = new Uint16Array(1);
  crypto.getRandomValues(buffer);
  return ((buffer[0] ?? 0) / 0x1_00_00) * ADMIN_TIMING_JITTER_MS;
}

/**
 * The generic 404. 404, the frozen body, the frozen headers, **no `Set-Cookie` — it sets none
 * and it clears none** — and it does not resolve before `startedAt + 400 ms + jitter`.
 *
 * `startedAt` is captured by the CALLER, on the first line of the route handler, so the floor
 * covers the whole request including whatever lookup phases 30b–30e put in front of it. A floor
 * measured from the end of the work would tell an attacker exactly how long the work took.
 */
export async function genericAdminNotFound(startedAt: number): Promise<Response> {
  const target = ADMIN_TIMING_FLOOR_MS + jitterMs();
  const elapsed = Date.now() - startedAt;
  if (elapsed < target) await sleep(target - elapsed);

  return new Response(ADMIN_NOT_FOUND_HTML, {
    status: 404,
    headers: NOT_FOUND_HEADERS,
  });
}
