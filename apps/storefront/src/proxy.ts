import { buildCsp, buildSecurityHeaders, type CspContext } from '@repo/core/security';
import { normaliseUrl } from '@repo/core';
import { NextResponse, type NextRequest } from 'next/server';

import { env } from './env';
import { reportRedirectLookupFailed } from './lib/observability';
import {
  GONE_PATH,
  REDIRECT_LOOKUP_FRESH,
  REDIRECT_LOOKUP_HEADER,
  REQUESTED_PATH_HEADER,
} from './lib/seo/redirect-contract';
import { PDP_PATH_PATTERN, redirectResolver } from './lib/seo/redirect-lookup';

/**
 * The storefront proxy: canonicalisation + the `Redirect`/`Gone` layer (phase 15) AND — since phase
 * 49A — the public origin's whole security-header set, from the ONE shared `@repo/core/security`
 * builder that the console proxy also calls.
 *
 * NOTE ON THE FILE NAME: the phase files say `middleware.ts`, but Next 16 renamed the convention to
 * `proxy.ts` and warns on every build that `middleware.ts` is deprecated. Same contract, same code.
 *
 * **SEC / CVE-2025-29927: this file is NEVER the gate.** Nothing below reads a session, a cookie or
 * a role, and nothing below may become the only thing between a visitor and data. It does exactly
 * three things: strip the header an attacker controls, decorate every response with the security
 * headers, and — for the crawlable GET surface only — canonicalise and resolve redirects. No
 * authorisation decision is made here, ever (`_context.md` §6 rule 3).
 */

/** The header behind CVE-2025-29927; deleted from EVERY incoming request before anything reads it. */
export const MIDDLEWARE_BYPASS_HEADER = 'x-middleware-subrequest';

/** The request header the render reads its per-response nonce from (Next also stamps its scripts). */
export const NONCE_HEADER = 'x-nonce';

/**
 * The public origin's CSP hosts (`buildCsp` inputs). PostHog and Sentry are `null` in M1 (no account
 * yet) — `connect-src` then collapses to `'self'`. `res.cloudinary.com` is a fixed Cloudinary
 * delivery host (the cloud name is in the path, D3), passed as a constant so `core/` names no vendor.
 * There is no customer upload on the public origin, so `cloudinaryUpload` is `null`.
 */
const PUBLIC_CSP_HOSTS = {
  posthog: env.NEXT_PUBLIC_POSTHOG_HOST ?? null,
  sentryIngest: env.SENTRY_INGEST_HOST ?? null,
  cloudinaryDelivery: 'https://res.cloudinary.com',
  cloudinaryUpload: null,
} as const;

/** Deletes every header the client must not be able to assert. Pure, so it is testable alone. */
export function stripDangerousRequestHeaders(headers: Headers): Headers {
  const cleaned = new Headers(headers);
  cleaned.delete(MIDDLEWARE_BYPASS_HEADER);
  return cleaned;
}

/** A fresh 128-bit nonce per response (`SEC-262`), from the platform CSPRNG. */
function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

/**
 * The crawlable HTML surface — the paths the canonicalisation and `Redirect` logic runs on, and the
 * paths that render React and therefore get a nonce. Mirrors phase 15's matcher intent in code:
 * NOT `/_next/*`, NOT `/api/*`, and NOT a path whose last segment carries a file extension (a static
 * asset or an `.xml` sitemap) — with `.txt` the one admitted extension (the IndexNow key file).
 */
function isCrawlableHtml(pathname: string): boolean {
  if (pathname.startsWith('/_next/') || pathname.startsWith('/api/')) return false;
  // A last segment carrying a file extension is a static asset (`.txt`, `.xml`, `.ico`, …), not an
  // HTML page that renders React — so it gets no nonce. Extension-free paths are the HTML surface.
  const lastSegment = pathname.split('/').pop() ?? '';
  return !lastSegment.includes('.');
}

/** Build the CspContext for this request. */
function cspContext(pathname: string, nonce: string | null): CspContext {
  return {
    origin: 'PUBLIC',
    nonce,
    path: pathname,
    // M1 is enquiry-only (RELEASE-PLAN D1): no gateway adapter exists, so nothing contributes to
    // `form-action` and it collapses to `'self'`. M2 wires a real contribution here.
    activeGateway: null,
    hosts: PUBLIC_CSP_HOSTS,
    reportOnly: false,
    // `next build` inlines NODE_ENV to 'production', so this is true ONLY under `next dev` — where
    // HMR/React-refresh need 'unsafe-eval' and Trusted Types can't enforce. Strict in `next start`.
    dev: env.NODE_ENV === 'development',
  };
}

/** Set the whole §19.8.3 header set on a response. Called on EVERY response the proxy returns. */
function decorate(response: NextResponse, pathname: string, nonce: string | null): NextResponse {
  const headers = buildSecurityHeaders(cspContext(pathname, nonce));
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  // SEC-223 / §19.6.7: never an `Access-Control-Allow-Origin` we did not intend. Deleting one we
  // never set is cheap and stops a future `next.config` header block adding it by accident.
  response.headers.delete('access-control-allow-origin');
  return response;
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const url = request.nextUrl;
  const pathname = url.pathname;

  // CVE-2025-29927, first, before anything reads the request.
  const requestHeaders = stripDangerousRequestHeaders(request.headers);

  // A fresh nonce only for the crawlable HTML that actually renders React on a GET/HEAD. Assets,
  // API handlers, sitemaps and redirects carry a nonce-free `script-src 'none'` policy instead.
  const rendersReact =
    (request.method === 'GET' || request.method === 'HEAD') && isCrawlableHtml(pathname);
  const nonce = rendersReact ? createNonce() : null;
  if (nonce !== null) {
    requestHeaders.set(NONCE_HEADER, nonce);
    // Next reads this request header and stamps the nonce onto its own <script> tags.
    requestHeaders.set('content-security-policy', buildCsp(cspContext(pathname, nonce)));
  }

  const response = await route(request, url, requestHeaders, pathname);
  return decorate(response, pathname, nonce);
}

/**
 * The canonicalisation + `Redirect`/`Gone` layer (phase 15), unchanged in behaviour. Everything it
 * returns is decorated by the caller; everything it forwards carries the CVE-stripped, nonce-bearing
 * `requestHeaders`.
 */
async function route(
  request: NextRequest,
  url: NextRequest['nextUrl'],
  requestHeaders: Headers,
  pathname: string,
): Promise<NextResponse> {
  // Canonicalisation applies to the crawlable GET/HEAD surface only. Everything else — API POSTs,
  // assets — is passed straight through (and then decorated with headers by the caller).
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  // The one exact-path match (§2.4). Anything else ending in `.txt` falls straight through.
  const keyFile = indexNowKeyFile(pathname);
  if (keyFile !== null) return keyFile;
  if (pathname.endsWith('.txt')) return NextResponse.next({ request: { headers: requestHeaders } });

  const result = normaliseUrl(url.pathname, url.searchParams, {
    host: url.host,
    protocol: url.protocol === 'https:' ? 'https' : 'http',
    siteUrl: env.NEXT_PUBLIC_SITE_URL,
  });

  if (result.kind !== 'OK') return NextResponse.redirect(new URL(result.location, url.origin), 301);

  return resolveRedirectAndGone(url, requestHeaders);
}

/**
 * The IndexNow proof-of-ownership file (phase 15c §2.4; PRD §17.6). With the key unset this returns
 * `null` and the request falls through to a 404 — the supported default.
 */
function indexNowKeyFile(pathname: string): NextResponse | null {
  const key = env.INDEXNOW_KEY;
  if (key === undefined) return null;
  if (pathname !== `/${key}.txt`) return null;
  return new NextResponse(key, {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

/**
 * Phase 15d §2.3 items 4 and 5 — the `Redirect` lookup and the soft-deleted PDP's 410. The order is
 * load-bearing (see the phase-15d notes preserved inline).
 */
async function resolveRedirectAndGone(
  url: NextRequest['nextUrl'],
  requestHeaders: Headers,
): Promise<NextResponse> {
  const pathname = url.pathname;

  if (pathname === GONE_PATH) return gone(url, requestHeaders);

  /**
   * A DEAD DATABASE MUST NOT TURN THE WHOLE SITE INTO AN ERROR PAGE (canon §13.9). A lookup failure
   * degrades to "no redirect known", loudly, and the request carries on. The `fresh` signal is
   * deliberately NOT set on this path, so `not-found.tsx` still gets its turn.
   */
  try {
    const slug = PDP_PATH_PATTERN.exec(pathname)?.[1];
    let pdp = null;
    if (slug !== undefined) {
      pdp = await redirectResolver.pdpRouteState(safeDecode(slug));
      if (pdp?.soldArchived === true) return passThrough(url, requestHeaders);
    }

    const wasCached = redirectResolver.isCached(pathname);
    const hit = await redirectResolver.resolve(pathname);
    if (hit !== null) {
      const location = new URL(hit.toPath, env.NEXT_PUBLIC_SITE_URL);
      if (url.search !== '') location.search = url.search;
      return NextResponse.redirect(location, hit.statusCode);
    }

    if (pdp?.softDeleted === true) return gone(url, requestHeaders);

    return passThrough(url, requestHeaders, !wasCached);
  } catch (error) {
    reportRedirectLookupFailed(pathname, error);
    return passThrough(url, requestHeaders, false);
  }
}

/**
 * A 410 with a REAL body (SEO-24 forbids the empty one). The status comes from the proxy and the
 * body from the `/gone` App Router page; the render carries the nonce-bearing request headers.
 */
function gone(url: NextRequest['nextUrl'], requestHeaders: Headers): NextResponse {
  return NextResponse.rewrite(new URL(GONE_PATH, url.origin), {
    status: 410,
    request: { headers: requestHeaders },
  });
}

/**
 * Fall through, carrying the requested path to `not-found.tsx` for the canon §13.9 backstop. THE
 * HEADER IS ALWAYS SET, NEVER APPENDED — a forged value is discarded before anything reads it. The
 * base headers are the CVE-stripped, nonce-bearing `requestHeaders`, so the render sees the nonce.
 */
function passThrough(
  url: NextRequest['nextUrl'],
  requestHeaders: Headers,
  freshlyLookedUp = false,
): NextResponse {
  const headers = new Headers(requestHeaders);
  headers.set(REQUESTED_PATH_HEADER, url.pathname);
  headers.delete(REDIRECT_LOOKUP_HEADER);
  if (freshlyLookedUp) headers.set(REDIRECT_LOOKUP_HEADER, REDIRECT_LOOKUP_FRESH);
  return NextResponse.next({ request: { headers } });
}

/** A `%`-mangled slug is a 404, not a 500 (`decodeURIComponent` throws on a lone `%`). */
function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export const config = {
  /**
   * Phase 15's matcher, UNCHANGED (AC 9: keep the `Redirect` DB lookup off the static-asset path —
   * `tests/lib/seo/redirect-lookup.test.ts` asserts this over the shipped config). The proxy runs on
   * the crawlable HTML surface + the root `.txt` (IndexNow), and the §19.8.3 security headers +
   * nonce CSP land on every one of those HTML responses — the security-critical surface. `/_next/*`,
   * `/api/*` and extensioned static assets are excluded here (they carry no inline script and need no
   * per-request nonce; their platform-level headers are a CDN/`next.config` concern, not the proxy's).
   */
  matcher: [
    '/((?!_next/|api/|.*\\.[^/]+$).*)',
    '/((?!_next/|api/)[^/]+\\.txt)',
  ],
};
