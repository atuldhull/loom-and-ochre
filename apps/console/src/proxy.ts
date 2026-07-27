import { NextResponse, type NextRequest } from 'next/server';

import { adminSecurityHeaders, needsScriptNonce } from './server/security-headers';

/**
 * NOTE ON THE FILE NAME: the phase file says `apps/console/middleware.ts`, but Next 16 renamed
 * the convention to `proxy.ts` and warns on every build that `middleware.ts` is deprecated
 * (nextjs.org/docs/messages/middleware-to-proxy). The storefront already made this move in
 * phase 15a. Same contract, same code — the tree wins.
 *
 * **SEC-226: middleware is never the gate.** Nothing below reads a session, a cookie, a role or
 * an allowlist, and nothing below is permitted to. Authorisation happens inside the route
 * handler, on every call, default deny (CVE-2025-29927, `_context.md` §6 rule 3). This file
 * does exactly two things: it deletes a header an attacker controls, and it decorates every
 * response with the one header set. There is nothing to authorise in phase 30a, and when there
 * is, it still will not be authorised here.
 */

/**
 * The header behind CVE-2025-29927. A request carrying it could persuade an older Next to treat
 * itself as an internal subrequest and skip middleware entirely. It is deleted from EVERY
 * incoming request before anything else happens, and the app never sees it — belt and braces
 * next to `SEC-226`, which is the brace that actually holds.
 */
export const MIDDLEWARE_BYPASS_HEADER = 'x-middleware-subrequest';

/**
 * The request header the `/signin` render reads its nonce from. Next also reads the
 * `content-security-policy` request header set below and applies the nonce to its own scripts,
 * which is why both are set together and never one without the other.
 */
export const NONCE_HEADER = 'x-nonce';

/**
 * Next generates a real, externally reachable route from `app/not-found.tsx` and serves the
 * RENDERED React 404 there — a 4.5 KB document carrying a build id, chunk hashes and
 * `<script src>` tags, on a path every scanner already knows. That is a second 404 shape on this
 * origin, which is exactly what `SEC-204`/`SEC-236` forbid, and phase 30a §2.2 says so in as many
 * words: *"if you find a route reaching it, that route is a bug — route it through the catch-all
 * instead."* This is that route; the rewrite below is that routing.
 */
export const RENDERED_NOT_FOUND_PATH = '/_not-found';

/**
 * A path no static segment defines, so it always lands on `app/[...unmatched]/route.ts` and gets
 * the one frozen 404. It is never visible: a rewrite does not change the URL the client asked
 * for, and the response it produces is byte-identical to every other 404 on this origin.
 */
export const CATCH_ALL_SINK = '/_unmatched';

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

export function proxy(request: NextRequest): NextResponse {
  // CVE-2025-29927, first thing, before anything reads the request.
  const requestHeaders = stripDangerousRequestHeaders(request.headers);

  const { pathname } = request.nextUrl;
  // The sign-in ceremony pages AND (phase 34a) the client-interactive Console SHELL get a fresh
  // per-response nonce + `strict-dynamic`, so their React actually hydrates. Every OTHER path —
  // API handlers, `robots.txt`, and above all every UNKNOWN top-level path (which the catch-all
  // answers with the frozen, byte-identical opaque 404) — carries no nonce, so SEC-236 holds for
  // the paths that must stay indistinguishable. See `needsScriptNonce`.
  const nonce = needsScriptNonce(pathname) ? createNonce() : null;
  const headers = adminSecurityHeaders({ pathname, nonce });

  if (nonce !== null) {
    requestHeaders.set(NONCE_HEADER, nonce);
    // Next reads this request header and stamps the nonce onto its own <script> tags.
    requestHeaders.set('content-security-policy', headers['content-security-policy'] ?? '');
  }

  const response =
    pathname === RENDERED_NOT_FOUND_PATH
      ? NextResponse.rewrite(new URL(CATCH_ALL_SINK, request.url), {
          request: { headers: requestHeaders },
        })
      : NextResponse.next({ request: { headers: requestHeaders } });
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  // SEC-223: the admin origin sets `Access-Control-Allow-Origin` for nothing. Deleting a header
  // we never set is cheap, and it means a future `next.config.ts` header block cannot add one
  // by accident.
  response.headers.delete('access-control-allow-origin');

  return response;
}

// Every response, including 404s and route handlers (§2.1). No exclusions: a static asset on
// the admin origin must carry `no-store` and `noindex` too.
export const config = {
  matcher: '/:path*',
};
