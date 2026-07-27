import 'server-only';

import { createRemoteJWKSet, jwtVerify } from 'jose';
import { z } from 'zod';

import { env } from '../env';

/**
 * THE OIDC MECHANICS (phase 30e §2.1) — PKCE, the flow cookie, the token exchange and the JWKS
 * verification. It lives here so that `app/api/admin/oidc/callback/route.ts` reads as §2.2's
 * ordered list and nothing else.
 *
 * **WHY THIS IS HAND-ROLLED AND NOT BETTER AUTH (phase 30e §1.1 B — a decided deviation, not a
 * discovery).** `_context.md` §3 says "Auth — Owner: Better Auth + Google OAuth". Better Auth's
 * OAuth callback mints and sets its own session cookie BEFORE our allowlist gate could possibly
 * run, and `SEC-213` forbids **any** `Set-Cookie` on the rejection path — the rejection must be
 * byte-identical to a page that does not exist. So the admin door is two route handlers and this
 * module. **Better Auth is untouched and stays exactly where it is: customer auth on the
 * storefront.**
 *
 * NOTHING IN HERE DECIDES ANYTHING. It answers two questions — "did Google sign this?" and "what
 * is the `sub`?" — and returns `null` for every failure. The admission decision is
 * `evaluateAdminGate` in `@repo/core/admin-auth`, and the response shape is
 * `genericAdminNotFound`. A failure here is a value, never an exception and never a log line:
 * nothing in this file logs, because everything it holds — the code, the `state`, the ID token —
 * is exactly what phase 30e constraint 7 says must never be written down.
 */

/** Google's OIDC endpoints. Constants, not discovery: one fewer network call on the door. */
export const GOOGLE_ISSUER = 'https://accounts.google.com';
export const GOOGLE_AUTHORIZATION_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const GOOGLE_JWKS_URI = 'https://www.googleapis.com/oauth2/v3/certs';

/**
 * Google has issued both spellings of `iss` over the years and both are legitimate for the same
 * keys. Accepting the pair is Google's own documented guidance, not a loosened check.
 */
export const GOOGLE_ISSUERS: readonly string[] = Object.freeze([
  GOOGLE_ISSUER,
  'accounts.google.com',
]);

/** `SEC-ADM-01`: the minimum. `email` and `profile` name the owner in the Console, nothing more. */
export const OIDC_SCOPE = 'openid email profile';

/** The two paths of the door. `/signin`'s button already posts to the first (phase 30a). */
export const ADMIN_OIDC_START_PATH = '/api/admin/oidc/start';
export const ADMIN_OIDC_CALLBACK_PATH = '/api/admin/oidc/callback';

/**
 * The flow cookie. It is **NOT a session**: it carries no identity, no `sub`, no email and no
 * `adminUserId` — only the three random strings that tie one browser's redirect to one callback.
 * `__Host-` so nothing but this exact origin can set it, `SameSite=Lax` because the browser
 * arrives back from Google on a cross-site GET and `Strict` would drop it, and **10 minutes**,
 * because a sign-in that has been open longer than that is not a sign-in any more.
 */
export const OIDC_FLOW_COOKIE = '__Host-admin_oidc_flow';
export const OIDC_FLOW_TTL_SECONDS = 600;

/** `unconfigured` is `env.ts`'s honest default: no Google project exists yet. */
const UNCONFIGURED = 'unconfigured';

/**
 * The door REFUSES rather than pretends when there is no OAuth client (`apps/console/src/env.ts`
 * says so in as many words). A refusal on this origin is, per `SEC-204`, still the generic 404.
 */
export function isGoogleConfigured(): boolean {
  return env.GOOGLE_CLIENT_ID !== UNCONFIGURED && env.GOOGLE_CLIENT_SECRET !== UNCONFIGURED;
}

/**
 * `SEC-214`: the `redirect_uri` is built from `ADMIN_ORIGIN` and is EXACT. No wildcard, no path
 * suffix, no `?next=`, nothing derived from the request — a redirect_uri a caller can influence
 * is an open redirect with an OAuth code attached to it.
 */
export function adminRedirectUri(): string {
  return new URL(ADMIN_OIDC_CALLBACK_PATH, env.ADMIN_ORIGIN).toString();
}

// ---------------------------------------------------------------------------------------------
// Random values and PKCE
// ---------------------------------------------------------------------------------------------

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/** 32 bytes from the platform CSPRNG — the same standard `session.ts` holds itself to. */
export function randomFlowValue(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64Url(bytes);
}

/** RFC 7636 S256. The verifier never leaves the flow cookie; only its hash goes to Google. */
export async function pkceChallengeS256(codeVerifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
  return base64Url(new Uint8Array(digest));
}

/**
 * Equal or not, without short-circuiting — the twin of
 * `packages/core/src/admin-auth/allowlist.ts#equalsWithoutShortCircuit`, duplicated rather than
 * imported for the same reason it gives: canon §10 prefers duplication to the wrong abstraction
 * on the auth path, and `core/` must not grow a console dependency.
 */
export function constantTimeEquals(a: string, b: string): boolean {
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (a.charCodeAt(index) || 0) ^ (b.charCodeAt(index) || 0);
  }
  return difference === 0;
}

// ---------------------------------------------------------------------------------------------
// The flow cookie
// ---------------------------------------------------------------------------------------------

export type OidcFlow = {
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
};

const FlowSchema = z.object({
  state: z.string().min(1),
  nonce: z.string().min(1),
  codeVerifier: z.string().min(1),
});

let signingKey: Promise<CryptoKey> | null = null;

/**
 * `AUTH_SECRET`, imported once. The cookie is signed even though `__Host-` already means only
 * this origin can set it: a signature costs one HMAC and removes the entire class of argument
 * about whether some future same-origin surface could plant a `state`/`nonce` pair of an
 * attacker's choosing in a victim's browser (login CSRF).
 */
function hmacKey(): Promise<CryptoKey> {
  signingKey ??= crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env.AUTH_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return signingKey;
}

async function sign(payload: string): Promise<string> {
  const signature = await crypto.subtle.sign(
    'HMAC',
    await hmacKey(),
    new TextEncoder().encode(payload),
  );
  return base64Url(new Uint8Array(signature));
}

/** `<base64url(json)>.<base64url(hmac)>`. Boring, readable, and no dependency. */
export async function sealFlow(flow: OidcFlow): Promise<string> {
  const payload = base64Url(new TextEncoder().encode(JSON.stringify(flow)));
  return `${payload}.${await sign(payload)}`;
}

/** `null` for absent, malformed, unsigned, wrongly signed or incomplete. Never throws. */
export async function openFlow(cookieValue: string | undefined): Promise<OidcFlow | null> {
  if (cookieValue === undefined) return null;
  const separator = cookieValue.lastIndexOf('.');
  if (separator <= 0) return null;

  const payload = cookieValue.slice(0, separator);
  const signature = cookieValue.slice(separator + 1);
  if (!constantTimeEquals(signature, await sign(payload))) return null;

  try {
    const json: unknown = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
    const parsed = FlowSchema.safeParse(json);
    return parsed.success ? parsed.data : null;
  } catch {
    // Not base64, not UTF-8 or not JSON. A malformed cookie is simply no cookie.
    return null;
  }
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function oidcFlowSetCookieHeader(value: string): string {
  return `${OIDC_FLOW_COOKIE}=${value}; Max-Age=${String(OIDC_FLOW_TTL_SECONDS)}; HttpOnly; Secure; SameSite=Lax; Path=/`;
}

/** The same cookie, already expired — used on the ALLOW path only (see the callback's §2.3 note). */
export function oidcFlowClearCookieHeader(): string {
  return `${OIDC_FLOW_COOKIE}=; Max-Age=0; HttpOnly; Secure; SameSite=Lax; Path=/`;
}

/**
 * One named cookie out of a raw `Cookie` header. `session.ts` has a one-name twin of this; the
 * two are kept apart deliberately so that neither module can start reading the other's cookie.
 */
export function readCookie(cookieHeader: string | null, name: string): string | undefined {
  if (cookieHeader === null) return undefined;
  for (const part of cookieHeader.split(';')) {
    const entry = part.trim();
    if (entry.startsWith(`${name}=`)) return entry.slice(name.length + 1);
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// The redirect to Google
// ---------------------------------------------------------------------------------------------

/**
 * `prompt=select_account` (`FLOW-ADM-01`): Google must always ask which account, so a shared or
 * previously-signed-in browser cannot silently carry someone into the door.
 */
export function buildAuthorizationUrl(input: {
  state: string;
  nonce: string;
  codeChallenge: string;
}): string {
  const url = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
  url.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  url.searchParams.set('redirect_uri', adminRedirectUri());
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', OIDC_SCOPE);
  url.searchParams.set('state', input.state);
  url.searchParams.set('nonce', input.nonce);
  url.searchParams.set('code_challenge', input.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

// ---------------------------------------------------------------------------------------------
// The token exchange and the ID token
// ---------------------------------------------------------------------------------------------

/**
 * Zod at the trust boundary (`_context.md` §6 rule 12). Google's response is a payload from
 * another company's server: it is parsed, not read. Every other field — `access_token`,
 * `refresh_token`, `scope` — is DROPPED here and never reaches the rest of the app, because the
 * only thing this build needs from Google is a signed assertion of who is at the door.
 */
const TokenResponseSchema = z.object({ id_token: z.string().min(1) });

/**
 * Exchanges the code for an ID token. `null` for every failure — a replayed code, a mismatched
 * verifier, a 4xx, a network error, a body that is not the shape above.
 *
 * The client secret is sent in the body, over TLS, to Google's token endpoint and nowhere else.
 */
export async function exchangeCodeForIdToken(input: {
  code: string;
  codeVerifier: string;
}): Promise<string | null> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: input.code,
    code_verifier: input.codeVerifier,
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    redirect_uri: adminRedirectUri(),
  });

  try {
    const response = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: body.toString(),
    });
    if (!response.ok) return null;

    const parsed = TokenResponseSchema.safeParse(await response.json());
    return parsed.success ? parsed.data.id_token : null;
  } catch {
    // Google unreachable, TLS failure, malformed JSON. None of them is an admission.
    return null;
  }
}

/**
 * Google's public keys, fetched and cached by `jose`. Module-level so one process holds one
 * cache; `jose` handles the rotation, the cooldown and the `kid` selection.
 */
const googleJwks = createRemoteJWKSet(new URL(GOOGLE_JWKS_URI));

/**
 * The `sub`, or `null`. **This is the ONLY place a `sub` enters this application.** It is never
 * read from a query parameter, a cookie, a header or a request body (`SEC-211`, `_context.md`
 * §6 rule 12): it comes from a token whose signature, `iss`, `aud`, `exp` and `nonce` have all
 * been checked, or it does not come at all.
 *
 * `jose` enforces the signature, `iss`, `aud` and `exp` (with no clock tolerance — an expired
 * token is expired). The `nonce` is checked here against the flow cookie, which is what ties
 * this token to the browser that started the flow and defeats a replayed ID token.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  expected: { nonce: string },
): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(idToken, googleJwks, {
      issuer: [...GOOGLE_ISSUERS],
      audience: env.GOOGLE_CLIENT_ID,
    });

    const nonce = payload['nonce'];
    if (typeof nonce !== 'string' || !constantTimeEquals(nonce, expected.nonce)) return null;
    if (typeof payload.sub !== 'string' || payload.sub === '') return null;
    return payload.sub;
  } catch {
    // A bad signature, an unknown `kid`, a wrong `aud`, a wrong `iss`, an expired `exp`, a
    // JWKS Google would not serve. Every one of them is the same answer: no.
    return null;
  }
}
