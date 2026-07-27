import 'server-only';

import {
  ADMIN_SESSION_COOKIE_NAME,
  adminSessionClearedCookieValue,
  adminSessionCookieValue,
  isNewDevice,
  type AdminFactors,
} from '@repo/core/authz';
import {
  createAdminSessionStore,
  type AdminSessionRecord,
  type Executor as AdminSessionExecutor,
} from '@repo/db/repositories/admin-session';

import { env } from '../env';

import { createAdminAlertWriter } from './alerts';
import { consoleDatabase } from './database';

/**
 * THE ADMIN SESSION (phase 30d §2.1) — minted, stored as a hash, carried in one `__Host-` cookie,
 * absolutely expiring, idle-expiring, revocable.
 *
 * **Nothing signs in yet.** There is no Google, no OIDC and no allowlist call in this module or
 * anywhere near it; phase 30e builds the door that calls `mintAdminSession`. Until then the only
 * caller is `tests/console/session.test.ts`, and **that is deliberate** — this is a module built
 * and tested before its caller, which is how the auth path is built here. There is NO dev-only
 * "sign me in" route, query param, header, env flag or seed script, and there must never be one.
 *
 * THE THREE RULES THIS FILE EXISTS TO KEEP:
 *
 * 1. **The cookie is a bearer credential, not a statement.** Its value is an opaque token and
 *    nothing else — no claims, no role, no mode, no email, no `adminUserId`, no JWT. Everything
 *    we know about a session we know from the row (`_context.md` §6 rule 3: never a
 *    client-supplied flag).
 * 2. **The raw token exists in exactly two places: the cookie, and `mintAdminSession`'s return
 *    value.** Its SHA-256 is what the database sees. It never reaches a log line, Sentry or an
 *    `AuditLog` payload — which is why nothing below writes one and nothing below logs.
 * 3. **DEFAULT DENY.** `undefined`, an empty string, a garbage cookie, an unknown digest, a
 *    revoked row, an absolutely expired row and an idle row all resolve to `null`, quietly.
 */

const store = createAdminSessionStore(consoleDatabase.db);

/**
 * The one cookie name on this origin. `__Host-` ⇒ host-only, `Path=/`, `Secure`, no `Domain`.
 *
 * Phase 31b moved the literal — and the attribute string — into `core/authz/session.ts` so that
 * cookie shape lives in exactly ONE place (§2.1). **Phase 30d's name is kept**, as trap 2
 * instructs, so that every existing caller and spec is untouched.
 */
export const ADMIN_SESSION_COOKIE = ADMIN_SESSION_COOKIE_NAME;

/**
 * Canon §13's mode name for the Owner Console. `Session.mode` is deliberately plain `text` at the
 * database (PRD §20.4.6 #25); the value is pinned here so there is one spelling of it.
 */
export const ADMIN_SESSION_MODE = 'OWNER_CONSOLE';

/**
 * `Session.ip` and `Session.userAgent` are `NOT NULL`. A request that carried neither is recorded
 * as exactly that — an honest sentinel beats an empty string that reads like a bug in six months.
 */
const UNKNOWN_CLIENT = 'unknown';

const MINUTE_MS = 60_000;

/**
 * `FLOW-ADM-01`, verbatim: Google has passed, the passkey has not.
 *
 * **`stepUpAt` is `{}`, not `null`, as of phase 31b (SEC-231).** It is `core/authz`'s
 * `AdminFactors` shape — a PER-CLASS map — because that is what `evaluateAdminAction` reads, and
 * because the sign-in assertion must write NO step-up entry at all. Phase 30d wrote `null` for
 * the same meaning; `parseAdminFactors` still accepts it, so rows minted before this phase keep
 * working and mean exactly what they meant.
 */
export type AdminSessionFactors = AdminFactors & {
  readonly google: true;
  readonly passkey: false;
};

export type ResolvedAdminSession = {
  readonly sessionId: string;
  readonly adminUserId: string;
};

/**
 * 32 bytes from the platform CSPRNG, base64url — never a pseudo-random helper, never a UUID
 * (phase 30d AC 9, which greps this file for exactly that). A v7 UUID leaks its mint time and
 * carries ~74 bits of entropy; this is a bearer credential and needs all 256.
 */
function createRawToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/**
 * SHA-256, hex. Web Crypto rather than `node:crypto` so this module runs in any runtime, exactly
 * as `not-found-response.ts` does for its jitter.
 *
 * A plain digest and not a KDF, deliberately: this is a 256-bit random bearer token, not a
 * human-chosen secret. There is no dictionary to attack and nothing for a slow hash to buy; the
 * hash exists so that a leaked database backup is not a set of live cookies.
 */
export async function hashAdminSessionToken(rawToken: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawToken));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Reads the one cookie out of a raw `Cookie` header. Written by hand rather than taken from
 * `next/headers` so that the route handlers stay callable from a plain `Request` in a test, and
 * so that nothing on this path depends on Next's request scope.
 */
export function readAdminSessionCookie(cookieHeader: string | null): string | undefined {
  if (cookieHeader === null) return undefined;
  for (const part of cookieHeader.split(';')) {
    const entry = part.trim();
    if (entry.startsWith(`${ADMIN_SESSION_COOKIE}=`))
      return entry.slice(ADMIN_SESSION_COOKIE.length + 1);
  }
  return undefined;
}

/**
 * `SEC-ADM-03` written as a header value. **No `Domain` attribute, ever** — the admin cookie is
 * host-only to `admin.{{BRAND}}.com`, so a `www.` XSS can neither read it nor send it (`SEC-220`).
 * `SameSite=Strict` is one of the three independent CSRF defences (§24.5.9 row 5).
 *
 * `Max-Age` is the ABSOLUTE TTL. It is a convenience for the browser and nothing more: the
 * authority on expiry is `Session.expiresAt`, checked server-side on every request, because a
 * cookie's lifetime is a client-side claim.
 *
 * Phase 30e's OIDC callback is the first caller. It is exported now because the cookie's exact
 * attributes are this phase's contract (AC 4) and belong beside the token that fills it.
 */
export function adminSessionSetCookieHeader(rawToken: string): string {
  const secondsPerMinute = 60;
  return adminSessionCookieValue(rawToken, env.ADMIN_SESSION_TTL_MINUTES * secondsPerMinute);
}

/** The same cookie, same attributes, already expired — the sign-out half of the pair. */
export function adminSessionClearCookieHeader(): string {
  return adminSessionClearedCookieValue();
}

/**
 * Inserts the `Session` row and returns the RAW token ONCE. It is never readable again from
 * anywhere: the row holds only its SHA-256.
 *
 * `factorsJson.passkey` is **false**, per `FLOW-ADM-01` and the phase file §1.1 A. "No passkey ⇒
 * no session" means no *MUTATING* session (`SEC-ADM-05` is a capability precondition, not a
 * mode), and phase 31 upgrades this exact row when the passkey asserts. There is nothing this
 * session can do in this build but read the locked room and sign out.
 */
export async function mintAdminSession(input: {
  adminUserId: string;
  ip: string | null;
  userAgent: string | null;
  /**
   * The platform's coarse geo header (`x-vercel-ip-city`), or `null` when the host supplied
   * none. **Never derived, never guessed, never finer than a city** (§2.1) — an unknown city is
   * honestly blank in the device list.
   */
  city?: string | null;
  /**
   * **Phase 31d, and the same seam `rotateSessionToken` grew in 31c**: a redemption revokes every
   * session and mints the replacement inside ONE transaction, because a burned code with no new
   * session — or a new session with an unburned code — is worse than either. The argument decides
   * which connection the INSERT runs on, never what it does. Omitted, it is the console's pool.
   */
  executor?: AdminSessionExecutor;
  /**
   * `SEC-ADM-04`'s new-device alert. **Phase 31d's recovery redemption passes `false`**, because
   * it writes its own, richer `RECOVERY_CODE_USED` rows naming the same device, IP and city — and
   * because it has just revoked every session, so `isNewDevice` would call every redemption new
   * by construction and put a second, weaker alert in Aarti's queue every time.
   */
  announceNewDevice?: boolean;
}): Promise<{ rawToken: string; sessionId: string }> {
  const rawToken = createRawToken();
  const now = new Date();
  const factors: AdminSessionFactors = { google: true, passkey: false, stepUpAt: {} };
  const ip = input.ip ?? UNKNOWN_CLIENT;
  const userAgent = input.userAgent ?? UNKNOWN_CLIENT;
  const sessions = createAdminSessionStore(input.executor ?? consoleDatabase.db);

  // §2.1: "new" is decided against the sessions that are live BEFORE this one is inserted —
  // otherwise every sign-in would match itself and no device would ever be new.
  const live = await sessions.listLive(input.adminUserId, now);
  const deviceIsNew = (input.announceNewDevice ?? true) && isNewDevice({ ip, userAgent }, live);

  const sessionId = await sessions.insert({
    adminUserId: input.adminUserId,
    tokenHash: await hashAdminSessionToken(rawToken),
    mode: ADMIN_SESSION_MODE,
    factorsJson: factors,
    ip,
    userAgent,
    // SEC-ADM-03 / ADM-S3: 8 hours ABSOLUTE. Nothing extends this — not a touch, not a passkey.
    expiresAt: new Date(now.getTime() + env.ADMIN_SESSION_TTL_MINUTES * MINUTE_MS),
    lastSeenAt: now,
    city: input.city ?? null,
  });

  if (deviceIsNew) {
    // The SAME executor the row was written on, so a caller inside a transaction cannot leave an
    // alert behind that claims a sign-in the transaction rolled back.
    await createAdminAlertWriter(input.executor ?? consoleDatabase.db).writeNewDeviceSignIn({
      adminUserId: input.adminUserId,
      sessionId,
      reason: 'SIGN_IN',
    });
  }

  return { rawToken, sessionId };
}

/**
 * `SEC-230`, Rotation: **the token rotates on every privilege change** — sign-in, passkey
 * assertion (31c), step-up (31c), recovery redemption (31d). Re-mint, re-hash, re-set the
 * cookie, and **keep the same row `id`**, so the device list is stable and a fixated token is
 * dead the instant privilege changes.
 *
 * It returns the raw token ONCE, exactly as the mint does. The caller sets the cookie.
 *
 * **Phase 31c added the optional `executor`.** Every privilege change in 31c — a registration, a
 * sign-in assertion, a step-up — writes its factors, its `AuditLog` row AND its new token in ONE
 * transaction, because a privilege that rose while the token did not is a session-fixation
 * window, and a rollback that left the token rotated would sign her out for nothing. It is still
 * the ONE rotate path: the argument decides which connection it runs on, never what it does.
 */
export async function rotateSessionToken(
  sessionId: string,
  executor: AdminSessionExecutor = consoleDatabase.db,
): Promise<{ rawToken: string }> {
  const rawToken = createRawToken();
  await createAdminSessionStore(executor).update(sessionId, {
    tokenHash: await hashAdminSessionToken(rawToken),
  });
  return { rawToken };
}

/**
 * The session row behind a cookie, WITHOUT touching it — `null` when the cookie names no live,
 * unrevoked, unexpired ADMIN session.
 *
 * This is `resolveAdminSession` split in half for `assertAdminAction` (§2.3), whose flow reads
 * the row, applies the drift rule and evaluates the gate BEFORE deciding whether the request
 * earned a touch. `resolveAdminSession` below keeps phase 30d's read-and-touch behaviour for
 * phase 30d's callers, and both go through the same three clocks.
 */
export async function loadAdminSession(
  rawToken: string | undefined,
  now: Date,
): Promise<AdminSessionRecord | null> {
  if (rawToken === undefined || rawToken === '') return null;

  const record = await store.findByTokenHash(await hashAdminSessionToken(rawToken));
  if (record === null) return null;

  const nowMs = now.getTime();
  if (record.revokedAt !== null) return null;
  if (nowMs >= record.expiresAt.getTime()) return null;
  if (nowMs >= record.lastSeenAt.getTime() + env.ADMIN_SESSION_IDLE_MINUTES * MINUTE_MS) {
    return null;
  }

  return record;
}

/** The session touch: `lastSeenAt` only. `expiresAt` is absolute and nothing extends it. */
export async function touchAdminSession(sessionId: string, seenAt: Date): Promise<void> {
  await store.touch(sessionId, seenAt);
}

/**
 * `null` = no valid session. **Never throws for a bad token**, and never logs one.
 *
 * A session is valid iff all three clocks agree (`SEC-ADM-03`):
 *
 *   revokedAt IS NULL
 *   AND now < expiresAt                                 -- absolute, ADMIN_SESSION_TTL_MINUTES
 *   AND now < lastSeenAt + ADMIN_SESSION_IDLE_MINUTES   -- idle
 *
 * The idle clock can never resurrect an absolutely expired row: the absolute check runs first and
 * the touch below runs last, so a row past `expiresAt` is refused before anything is written.
 *
 * The touch is the ONE place in this codebase where a read writes. It is a session touch, not a
 * domain mutation: it moves `lastSeenAt` only, leaves `expiresAt` alone, and writes **no
 * `AuditLog` row** (phase 30d §2.1).
 */
export async function resolveAdminSession(
  rawToken: string | undefined,
): Promise<ResolvedAdminSession | null> {
  const now = new Date();
  const record = await loadAdminSession(rawToken, now);
  if (record === null) return null;

  await store.touch(record.sessionId, now);
  return { sessionId: record.sessionId, adminUserId: record.adminUserId };
}

/*
 * `revokeAdminSession` used to live here. Phase 31b DELETED it, and that is the point: revocation
 * is now `session.revoke` / `session.revokeAll` / `session.signOut` in `actions/admin-session.ts`,
 * which go through `assertAdminAction` and write their `AuditLog` row in the SAME transaction as
 * the UPDATE (DM-05). A bare exported "revoke this session" that skipped both would be exactly
 * the second write path D4 forbids — and, being unused, it would also be dead code (canon §8).
 */
