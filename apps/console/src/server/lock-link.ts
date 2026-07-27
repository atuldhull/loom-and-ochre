import 'server-only';

import { createLockLinkTokenService, type LockLinkVerifyResult } from '@repo/core/authz';

import { env } from '../env';
import { generateNonce, signIntent, timingSafeEqualHex } from './crypto';

/**
 * apps/console/src/server/lock-link — the CONSOLE wiring for the lock-link token (phase 33g §2.1;
 * SEC-241). The pure mint/verify is `core/authz/lock-link-token`; this binds it to the real signer
 * (`signIntent`, HMAC over `AUTH_SECRET` — the SAME one the price token uses) and to `ADMIN_ORIGIN`,
 * and reads `ADMIN_LOCK_LINK_TTL_HOURS`. The secret never reaches the client; the token is the only
 * credential a `NEXT_PUBLIC_*` could never carry, and it never appears in one.
 */

const lockLinkTokens = createLockLinkTokenService({
  sign: signIntent,
  timingSafeEqual: timingSafeEqualHex,
});

const TTL_SECONDS = env.ADMIN_LOCK_LINK_TTL_HOURS * 3600;

/** The route the link points at. GET renders a safe page; POST is the only writer (§2.2). */
export const LOCK_LINK_PATH = '/api/lock';

/**
 * Mint the "Lock the studio" URL for one `AlertEvent`, bound to its id. Called at DELIVERY (the
 * email adapter), NOT stored in `payloadJson` — the alert queue holds no credential (the emitter's
 * own ids-only doctrine; canon-correct over the prompt's `payloadJson.lockUrl` wording, flagged).
 */
export function mintLockUrl(alertEventId: string, now: Date = new Date()): string {
  const token = lockLinkTokens.mint(alertEventId, generateNonce(), now, TTL_SECONDS);
  return `${env.ADMIN_ORIGIN}${LOCK_LINK_PATH}?token=${encodeURIComponent(token)}`;
}

/** Verify a presented token (signature + action + clock). No burn — the route burns in Postgres. */
export function verifyLockLinkToken(token: string, now: Date = new Date()): LockLinkVerifyResult {
  return lockLinkTokens.verify(token, now);
}
