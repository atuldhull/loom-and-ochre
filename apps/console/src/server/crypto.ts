import 'server-only';

import { createHmac, randomBytes, timingSafeEqual as nodeTimingSafeEqual } from 'node:crypto';

import { env } from '../env';

/**
 * apps/console/src/server/crypto — the concrete signer behind `core/authz`'s intent token
 * (phase 33b §2.1).
 *
 * INFRASTRUCTURE, not domain — that is why it is here and not in `core/`: it reads a secret
 * (`AUTH_SECRET`) and calls `node:crypto`, and `core/` may do neither (it is compiled with
 * `types: []`, so it has no `node:crypto`, and it never reads env). The pure mint/verify logic
 * lives in `core/authz/intent-token.ts` and takes `sign` / `timingSafeEqual` as injected ports;
 * this is what those ports are bound to at the Console. The secret never reaches the client.
 */

/**
 * HMAC-SHA256 over `AUTH_SECRET`, hex. Fixed length (64 chars), which is what lets the token format
 * split body from signature on the last dot. Synchronous — a 32-byte digest is not worth an await.
 */
export function signIntent(payload: string): string {
  return createHmac('sha256', env.AUTH_SECRET).update(payload, 'utf8').digest('hex');
}

/**
 * A constant-time hex compare for the signature (canon §10: no early-out on the auth path). Length
 * is public (both are 64-char HMAC hex), so guarding it first is not a leak — and `node:crypto`'s
 * `timingSafeEqual` THROWS on unequal-length buffers, so the guard is also required for correctness.
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return nodeTimingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/**
 * A fresh 128-bit nonce for a new intent token — the single-use handle the burn store spends
 * (`core/authz`'s `NoncePort`). `core/` has no randomness, so it is minted here and injected.
 */
export function generateNonce(): string {
  return randomBytes(16).toString('hex');
}
