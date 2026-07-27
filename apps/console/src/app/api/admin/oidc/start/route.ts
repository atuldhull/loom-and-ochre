import { genericAdminNotFound } from '../../../../../server/not-found-response';
import {
  ADMIN_OIDC_START_PATH,
  buildAuthorizationUrl,
  isGoogleConfigured,
  oidcFlowSetCookieHeader,
  pkceChallengeS256,
  randomFlowValue,
  sealFlow,
} from '../../../../../server/oidc';
import { checkAdminSignInLimit } from '../../../../../server/rate-limit';
import { requestIdentity } from '../../../../../server/request-identity';
import { adminSecurityHeaders } from '../../../../../server/security-headers';

/**
 * `POST /api/admin/oidc/start` (phase 30e §2.1) — the door's handle. `/signin`'s one button has
 * posted here since phase 30a; this is the route behind it, and **nothing on that page changed**.
 *
 * A ROUTE HANDLER, NOT A SERVER ACTION. A server action is a POST to the page's own URL that
 * comes back with an RSC payload; this has to answer with a **303 to Google** and a `Set-Cookie`,
 * and its sibling — the callback — has to be able to answer with **no `Set-Cookie` at all**
 * (`SEC-213`). Neither is a server action's shape.
 *
 * `SEC-226` / CVE-2025-29927: the limiter is called HERE, in the handler, on every request, and
 * never in `proxy.ts`. `startedAt` is the first line, so `SEC-237`'s floor covers the whole
 * request — including the limiter's round trip to Redis and Postgres.
 *
 * **It sets no session cookie and reads none.** The only thing it writes to the browser is the
 * short-lived flow cookie, which carries no identity: `state`, `nonce` and the PKCE verifier.
 */
export const dynamic = 'force-dynamic';

/** POST → a redirect the browser must follow with GET. */
const SEE_OTHER = 303;

export async function POST(request: Request): Promise<Response> {
  const startedAt = Date.now();

  const { ip } = requestIdentity(request);
  // `SEC-235`: 5 starts / 15 min / IP, and it FAILS CLOSED (phase 30b). A breach is the generic
  // 404 — never a 429, never a `Retry-After`, never a different body (`SEC-236`, AC 8).
  if ((await checkAdminSignInLimit('START_PER_IP', ip)) === 'DENY') {
    return genericAdminNotFound(startedAt);
  }

  // The honest UNCONFIGURED default (`apps/console/src/env.ts`): with no Google project there is
  // no flow to start, and this origin REFUSES rather than pretends. A refusal is still the 404.
  if (!isGoogleConfigured()) return genericAdminNotFound(startedAt);

  const state = randomFlowValue();
  const nonce = randomFlowValue();
  const codeVerifier = randomFlowValue();
  const flowCookie = await sealFlow({ state, nonce, codeVerifier });

  const location = buildAuthorizationUrl({
    state,
    nonce,
    codeChallenge: await pkceChallengeS256(codeVerifier),
  });

  return new Response(null, {
    status: SEE_OTHER,
    headers: {
      // AC 11: every console response carries the full 30a header set, this one included.
      ...adminSecurityHeaders({ pathname: ADMIN_OIDC_START_PATH, nonce: null }),
      location,
      'set-cookie': oidcFlowSetCookieHeader(flowCookie),
    },
  });
}

/**
 * Every other method is the generic 404 — including `GET`, which is what a browser sends when
 * somebody pastes this URL into the address bar (AC: `GET` ⇒ the generic 404).
 */
export async function GET(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}

export async function HEAD(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}

export async function PUT(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}

export async function PATCH(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}

export async function DELETE(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}
