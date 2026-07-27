/**
 * core/authz/lock-link-token — the ONE credential-bearing alert link (phase 33g; PRD §24.5.7
 * `SEC-241`/`SEC-243`, X-24-01). PURE, like `intent-token.ts` beside it.
 *
 * *Aarti reads an alert at midnight and taps "Lock the studio" — no session, no laptop, no CLI.*
 * SEC-241: this is the **only** alert link that carries a credential, so it IS its own session. The
 * token authorises **exactly one thing** — setting the lockdown flag — and can only ever make the
 * system SAFER (`SEC-243`, deny-direction), so a leaked one is a nuisance, never a breach.
 *
 * **Why not `intent-token.ts`?** Same signer, different token. The price token binds price fields
 * (`variantId`/`oldPriceMinor`/…), lives 5 minutes, and burns its nonce in Redis FAIL-CLOSED
 * (refusing a price change is safe). This one binds an `alertEventId`, lives ~24h, and is burned in
 * **Postgres** (`AlertEvent.lockTokenUsedAt`) FAIL-OPEN — refusing the emergency brake is not safe.
 * Reusing `IntentBindings`/`NoncePort` would be a lie about both. It shares the SIGNER (HMAC over
 * `AUTH_SECRET`, `apps/console/src/server/crypto.ts`) and the constant-time verify, and nothing else.
 * **There is no second signer and no second crypto — only a second payload shape.** (Flagged.)
 *
 * Framework-free: no `node:crypto`, no clock, no Redis, no `any`. A FACTORY over injected `sign` /
 * `timingSafeEqual`, exactly as `intent-token.ts`. **The single-use burn is NOT here** — it is a
 * Postgres row update the route does in the same transaction as the lock (33g §2.3), because the
 * store that spends this token must be the system of record, never a cache that can be unreachable.
 */

/** The one action a lock-link token authorises. Bound into the payload and checked on verify. */
export const LOCK_LINK_ACTION = 'admin.lockStudio';

type LockLinkPayload = {
  readonly action: typeof LOCK_LINK_ACTION;
  /** The `AlertEvent` this token was minted for. A token from alert A cannot lock via alert B. */
  readonly alertEventId: string;
  readonly nonce: string;
  /** Issued-at and expiry, whole SECONDS (a token is machine-written; ms precision is noise). */
  readonly iat: number;
  readonly exp: number;
};

export type LockLinkFailure = 'MALFORMED' | 'BAD_SIGNATURE' | 'NOT_YET_VALID' | 'EXPIRED' | 'WRONG_ACTION';

export type LockLinkVerifyResult =
  | { readonly ok: true; readonly alertEventId: string; readonly nonce: string }
  | { readonly ok: false; readonly reason: LockLinkFailure };

export type LockLinkTokenDeps = {
  /** HMAC over `AUTH_SECRET`, fixed-length hex — the SAME signer the price token uses. */
  readonly sign: (payload: string) => string;
  /** A length- and value-independent compare for the signature (canon §10). */
  readonly timingSafeEqual: (a: string, b: string) => boolean;
};

export type LockLinkTokenService = {
  /** Mint at emit/delivery time. `nonce` and `ttlSeconds` are injected (`core/` has neither). */
  mint(alertEventId: string, nonce: string, now: Date, ttlSeconds: number): string;
  /**
   * Verify the signature, the action and the clock — NO burn (that is the route's Postgres update).
   * Returns the `alertEventId` the token is bound to, so the route can find the alert and single-use
   * it against `lockTokenUsedAt`.
   */
  verify(token: string, now: Date): LockLinkVerifyResult;
};

/** Fixed key order so the signed bytes are reproducible; `JSON.stringify` preserves insertion order. */
function serialize(payload: LockLinkPayload): string {
  return JSON.stringify({
    action: payload.action,
    alertEventId: payload.alertEventId,
    nonce: payload.nonce,
    iat: payload.iat,
    exp: payload.exp,
  });
}

function isPayload(value: unknown): value is LockLinkPayload {
  if (value === null || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  if (typeof p.action !== 'string' || typeof p.alertEventId !== 'string' || typeof p.nonce !== 'string') {
    return false;
  }
  if (typeof p.iat !== 'number' || typeof p.exp !== 'number') return false;
  return Number.isSafeInteger(p.iat) && Number.isSafeInteger(p.exp);
}

function nowSeconds(now: Date): number {
  return Math.floor(now.getTime() / 1000);
}

export function createLockLinkTokenService(deps: LockLinkTokenDeps): LockLinkTokenService {
  return {
    mint(alertEventId, nonce, now, ttlSeconds) {
      const iat = nowSeconds(now);
      const payload: LockLinkPayload = {
        action: LOCK_LINK_ACTION,
        alertEventId,
        nonce,
        iat,
        exp: iat + ttlSeconds,
      };
      const body = serialize(payload);
      // `sign` returns fixed-length hex (no dots), so the LAST dot always splits body from signature.
      return `${body}.${deps.sign(body)}`;
    },

    verify(token, now) {
      const cut = token.lastIndexOf('.');
      if (cut <= 0 || cut === token.length - 1) return { ok: false, reason: 'MALFORMED' };
      const body = token.slice(0, cut);
      const signature = token.slice(cut + 1);

      // Signature FIRST, constant-time, before a single byte of the body is trusted (canon §10).
      if (!deps.timingSafeEqual(signature, deps.sign(body))) {
        return { ok: false, reason: 'BAD_SIGNATURE' };
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        return { ok: false, reason: 'MALFORMED' };
      }
      if (!isPayload(parsed)) return { ok: false, reason: 'MALFORMED' };
      const payload = parsed;

      if (payload.action !== LOCK_LINK_ACTION) return { ok: false, reason: 'WRONG_ACTION' };

      const secondsNow = nowSeconds(now);
      if (secondsNow < payload.iat) return { ok: false, reason: 'NOT_YET_VALID' };
      if (secondsNow >= payload.exp) return { ok: false, reason: 'EXPIRED' };

      return { ok: true, alertEventId: payload.alertEventId, nonce: payload.nonce };
    },
  };
}
