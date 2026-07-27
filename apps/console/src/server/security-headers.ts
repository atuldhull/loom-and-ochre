import { buildSecurityHeaders, type CspHosts } from '@repo/core/security';

import { env } from '../env';

/**
 * ONE header set for the whole admin origin (`SEC-205`, `SEC-223`, `SEC-262`, `SEC-265`).
 *
 * **Phase 49A: the policy itself now lives in `@repo/core/security` (`buildCsp` /
 * `buildSecurityHeaders`), the ONE builder both origins share.** This file no longer hand-rolls a
 * CSP; it calls the core builder with the admin context and adds the single origin-specific touch
 * the generic §19.8.3 table does not carry — `no-referrer` on the sign-in-ceremony paths (`SEC-265`).
 * It stays edge-safe: it imports no `env` (the admin origin has no PostHog ever, and Sentry is
 * unconfigured in M1), so the proxy bundle pulls no `node:fs`.
 *
 * The two places that emit headers — `src/proxy.ts`, which decorates every response, and
 * `genericAdminNotFound()`, which builds a frozen `Response` of its own — both call
 * `adminSecurityHeaders`, so they cannot drift. If they drifted, the generic 404 would stop being
 * indistinguishable from every other 404 and `SEC-204`/`SEC-236` would fail silently.
 *
 * THE NONCE RULE (phase 30a §2.1, unchanged). A fresh per-response nonce and a byte-identical
 * response cannot both be true, because the nonce is a random string in the CSP header. So there are
 * exactly two shapes and no third:
 *
 *   - the React-rendering responses (the ceremony pages and the Console shell) get a fresh nonce and
 *     `script-src 'nonce-…' 'strict-dynamic'`.
 *   - EVERY other response, above all every generic 404, gets a fixed, nonce-free `script-src 'none'`
 *     (`nonce: null`). Its header bytes and its body bytes are constant across requests (`SEC-213`).
 */

/**
 * The two paths in this app that render React. Exact match — `/signin/anything` is a 404.
 *
 * **Phase 31c added `/setup`, and it had to be the SAME shape as `/signin`, not a third one.**
 * A passkey ceremony is `navigator.credentials.create()`, which is script, so `/setup` needs a
 * nonce; and any path-dependent header would make a 404 served AT that path distinguishable from
 * every other 404 on the origin (`SEC-204`, `SEC-236`). Hence the rule 31c adopted and the
 * report flags: **`/setup` never 404s.** Without a valid session it redirects to `/signin`, which
 * is a public 200 anyway, so a stranger learns nothing he could not learn from the front door.
 * `PAGE-ADM-02` follows `PAGE-ADM-01` inside one flow (`FLOW-ADM-01`); they are one ceremony and
 * they carry one header set, `no-referrer` included.
 */
export const SIGNIN_PATH = '/signin';
export const SETUP_PATH = '/setup';
/**
 * **Phase 31d added `/settings/security`, and it took the SAME shape rather than a third one**
 * (`SEC-236` forbids a third). §25.9's surface runs two passkey ceremonies — a `CREDENTIAL`
 * step-up before `Generate new recovery codes` and before `Revoke` — so it is script and it needs
 * a nonce. Taking the nonce means taking the whole shape, `no-referrer` included, and taking the
 * shape means **it must never 404**: without a valid session it redirects to `/signin`, exactly as
 * `/setup` does, so a 404 served at this path can never be distinguishable from any other.
 */
export const SETTINGS_SECURITY_PATH = '/settings/security';

const REACT_PATHS: readonly string[] = [SIGNIN_PATH, SETUP_PATH, SETTINGS_SECURITY_PATH];

/**
 * `true` for exactly the sign-in ceremony pages. These get `no-referrer` (a click leaving them
 * cannot name the origin) as well as a nonce. The Console SHELL (below) gets a nonce but the
 * ordinary referrer policy — it is not a credential ceremony.
 */
export function isReactPath(pathname: string): boolean {
  return REACT_PATHS.includes(pathname);
}

/**
 * Phase 34a — THE CONSOLE SHELL is a client-interactive React app (the More sheet's modal
 * `<dialog>`, the offline banner), so its routes need `script-src 'nonce-…' 'strict-dynamic'` —
 * `script-src 'none'` would leave the shell un-hydrated and every control dead.
 *
 * **The allowlist is the TOP-LEVEL SEGMENT set of the `(console)` route group** (the §5.2.0.4 route
 * map, plus the PAGE-ADM-30 system pages). It is a positive allowlist so that a genuinely UNKNOWN
 * top-level path — `/zzz` — does NOT match, keeps `script-src 'none'`, and is answered by the
 * catch-all's frozen, byte-identical opaque 404 (SEC-236 holds for unknown paths).
 *
 * **The residual SEC-236 nuance (flagged):** a stranger hitting a KNOWN console segment with no
 * session gets a nonce-bearing, script-carrying rendered not-found — distinguishable at the header
 * level from the frozen opaque 404 an unknown path gets. The BODY is still generic (no brand, no
 * route confirmation), so it confirms only which top-level segments exist — a set the PRD route map
 * already documents — never a fine-grained route. This is the accepted cost of a real React shell
 * (a React layout cannot return the byte-identical frozen `Response`).
 */
const CONSOLE_SHELL_SEGMENTS: ReadonlySet<string> = new Set([
  'orders',
  'products',
  'collections',
  'inventory',
  'commissions',
  'enquiries',
  'customers',
  'reviews',
  'marketing',
  'content',
  'media',
  'production',
  'returns',
  'taxonomy',
  'analytics',
  'reports',
  'settings',
  'audit',
  'deleted',
  '403',
  '500',
  'maintenance',
  // Phase 34d — the dev-only ConsoleForm harness. It is a client-interactive React shell (the form,
  // the conflict `<dialog>`), so it needs `script-src 'nonce-…' 'strict-dynamic'` to hydrate; with
  // `script-src 'none'` every control would be dead. In production the route `notFound()`s anyway
  // (`isConsoleFormHarnessEnabled`), so this only ever serves a nonce'd page in dev/test.
  '_dev',
]);

export function isConsoleShellPath(pathname: string): boolean {
  if (pathname === '/') return true;
  const firstSegment = pathname.split('/')[1] ?? '';
  return CONSOLE_SHELL_SEGMENTS.has(firstSegment);
}

/** `true` when the response renders React that must execute — the ceremony pages OR the shell. */
export function needsScriptNonce(pathname: string): boolean {
  return isReactPath(pathname) || isConsoleShellPath(pathname);
}

/**
 * Cloudinary's signed-upload REST endpoint (phase 35h §2.2). The resumable queue uploads bytes
 * BROWSER → CLOUDINARY DIRECTLY with our own `XMLHttpRequest` — never a widget, never a third-party
 * SCRIPT (there is none on this origin; CI asserts it), never through our server. That direct XHR is
 * a `connect-src` DATA connection, so the ONE upload host is allow-listed here and nowhere else. The
 * cloud NAME is in the request path, not the host, so this is not brand-specific (D3), which is why
 * it can be a constant the app hands to `core/` rather than something `core/` hard-codes itself.
 */
export const CLOUDINARY_UPLOAD_ORIGIN = 'https://api.cloudinary.com';

/**
 * The admin origin's CSP hosts (`buildCsp` inputs). `SEC-260`: NO PostHog ever, and no analytics of
 * any kind. `sentryIngest` is `null` in M1 — Sentry has no account yet — and joins `connect-src` in
 * whichever phase wires Sentry (it is read from that phase's node-runtime context, never the edge
 * proxy). `cloudinaryDelivery` is required by the type but appears in NO admin directive (admin
 * `img-src` is `'self' data:`); the ONE Cloudinary host the admin reaches is the signed-upload
 * endpoint above, in `connect-src`.
 */
const ADMIN_CSP_HOSTS: CspHosts = {
  posthog: null,
  sentryIngest: null,
  cloudinaryDelivery: 'https://res.cloudinary.com',
  cloudinaryUpload: CLOUDINARY_UPLOAD_ORIGIN,
};

/**
 * The complete header set for a console response, keyed lower-case so the map is comparable byte for
 * byte between two responses (`SEC-213`). Delegates to the shared `@repo/core/security` builder for
 * the CSP and the whole §19.8.3 table, then applies the one admin-specific touch: `no-referrer` on
 * the sign-in-ceremony paths (a click leaving them must not even name the origin, `SEC-265`).
 *
 * There is no `Access-Control-Allow-Origin` here, and there never is one (`SEC-223`) — the core
 * builder emits none.
 */
export function adminSecurityHeaders(input: {
  pathname: string;
  nonce: string | null;
}): Record<string, string> {
  const headers = buildSecurityHeaders({
    origin: 'ADMIN',
    nonce: input.nonce,
    path: input.pathname,
    activeGateway: null,
    hosts: ADMIN_CSP_HOSTS,
    reportOnly: false,
    // DEV ONLY, and only for React responses: `next dev` HMR needs 'unsafe-eval' + no TT enforcement.
    // The frozen generic-404 (nonce === null) is EXCLUDED, so it stays byte-identical (SEC-213) in
    // every environment; `next build` inlines NODE_ENV to 'production', so this is false under
    // `next start` and under `NODE_ENV=test` (the header/frozen-404 tests see the strict policy).
    dev: input.nonce !== null && env.NODE_ENV === 'development',
  });

  // SEC-265: `no-referrer` on the two sign-in-ceremony paths, so a click leaving them cannot even
  // name the origin it came from. Everywhere else the core builder's §19.8.3 value stands.
  if (isReactPath(input.pathname)) headers['referrer-policy'] = 'no-referrer';

  return headers;
}
