/**
 * core/authz/intent-token — the price-confirmation intent token, PURE (phase 33b; PRD §24.4.4/5,
 * canon §14.6).
 *
 * A price change is the one Console act where a forged or replayed request is expensive, so the
 * confirm-by-typing flow (33c) will only proceed against a token that THIS server minted, moments
 * ago, bound to THESE exact values, and that has never been spent. This module is the only place a
 * token comes into existence and the only place one is judged.
 *
 * PURE like the rest of `core/`: no `node:crypto`, no Redis, no vendor SDK, no clock, no `any`. It
 * is a FACTORY over injected ports — `sign` (an HMAC hex string; the concrete signer over
 * `AUTH_SECRET` is `apps/console/src/server/crypto.ts`), a constant-time `timingSafeEqual`, and a
 * `NoncePort` whose real implementation is Upstash (33b's adapter). The same shape as
 * `createFormTokenService` (14e): the secret and the store stay outside `core/`.
 *
 * **Single-use, and fail-closed.** The nonce is burned on verify; an unreachable burn store DENIES
 * (`STORE_UNAVAILABLE`) — refusing a price change is the safe direction. (Contrast 33f's lockdown
 * READ, which must NOT fail closed: a different question with the opposite safe answer.)
 *
 * **Never leak which check failed to the client.** `verify` returns a specific `reason` so the
 * ledger can record it, but 33c maps EVERY failure to the single client code
 * `PRICE_CONFIRMATION_INVALID` (33a) — a caller learns only "that confirmation is no good".
 */

/** The token lives five minutes (§24.4.4): long enough to re-type, short enough that a leak rots. */
export const INTENT_TOKEN_TTL_SECONDS = 300;

/** The one action a price-intent token authorises. Bound into the payload and checked on verify. */
export const INTENT_TOKEN_ACTION = 'product.updatePrice';

/**
 * What the token BINDS. The server fills every one of these from what it read/derived — never from
 * a value the client will later send alongside the token — so a token for variant A at ₹8,400
 * cannot be presented to change variant B, or A at a different price. Money is a DECIMAL STRING of
 * minor units (`"840000"`), never a JS `number`: a number loses precision above 2^53 (DM-01).
 */
export type IntentBindings = {
  readonly actorId: string;
  readonly variantId: string;
  readonly currency: string;
  readonly oldPriceMinor: string;
  readonly newPriceMinor: string;
};

type IntentPayload = IntentBindings & {
  readonly action: typeof INTENT_TOKEN_ACTION;
  readonly nonce: string;
  /** Issued-at and expiry, in whole SECONDS (a token is machine-written; ms precision is noise). */
  readonly iat: number;
  readonly exp: number;
};

/** Every way a token can be refused. The client sees none of these names (see the header). */
export type IntentTokenFailure =
  | 'MALFORMED'
  | 'BAD_SIGNATURE'
  | 'NOT_YET_VALID'
  | 'EXPIRED'
  | 'WRONG_ACTION'
  | 'BINDING_MISMATCH'
  | 'ALREADY_USED'
  | 'STORE_UNAVAILABLE';

export type IntentVerifyResult =
  | {
      readonly ok: true;
      readonly nonce: string;
      readonly bindings: IntentBindings;
      /**
       * The token's issued-at, in whole seconds. Phase 33c's `product.updatePrice` needs it to
       * enforce that the passkey step-up came AFTER this preview (`stepUpAt > iat`) — a step-up from
       * before the token was minted cannot authorise the change it precedes (§24.4.4 step 5).
       */
      readonly iat: number;
    }
  | { readonly ok: false; readonly reason: IntentTokenFailure };

/**
 * The single-use store, injected. `burn` records the nonce and reports whether it was already
 * there. Its real implementation is Upstash with the token's own TTL (33b adapter); a `throw` is a
 * store outage and the caller treats it as `STORE_UNAVAILABLE` — DENY.
 */
export type NoncePort = {
  burn(nonce: string, ttlSeconds: number): Promise<'BURNED' | 'ALREADY_USED'>;
};

export type IntentTokenDeps = {
  /** HMAC over `AUTH_SECRET`, returning a fixed-length hex string. Never reaches the client. */
  readonly sign: (payload: string) => string;
  /** A length- and value-independent compare, for the signature. `apps/console/src/server/crypto`. */
  readonly timingSafeEqual: (a: string, b: string) => boolean;
  readonly noncePort: NoncePort;
};

export type IntentTokenService = {
  /** Mint at PREVIEW (33b). `nonce` is injected (server randomness — `core/` has none). */
  mint(bindings: IntentBindings, nonce: string, now: Date): string;
  /** Verify + BURN at the price change (33c). Async because the burn store is. */
  verify(token: string, expected: IntentBindings, now: Date): Promise<IntentVerifyResult>;
};

const DECIMAL_MINOR = /^\d+$/;

/**
 * Canonical serialisation: a fixed key order so the signed bytes are reproducible, and money as the
 * decimal strings it already is. `JSON.stringify` preserves insertion order, so the order here IS
 * the wire order.
 */
function serialize(payload: IntentPayload): string {
  return JSON.stringify({
    action: payload.action,
    actorId: payload.actorId,
    variantId: payload.variantId,
    currency: payload.currency,
    oldPriceMinor: payload.oldPriceMinor,
    newPriceMinor: payload.newPriceMinor,
    nonce: payload.nonce,
    iat: payload.iat,
    exp: payload.exp,
  });
}

function isPayload(value: unknown): value is IntentPayload {
  if (value === null || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  const strings = ['action', 'actorId', 'variantId', 'currency', 'oldPriceMinor', 'newPriceMinor', 'nonce'];
  if (!strings.every((k) => typeof p[k] === 'string')) return false;
  if (typeof p.iat !== 'number' || typeof p.exp !== 'number') return false;
  if (!Number.isSafeInteger(p.iat) || !Number.isSafeInteger(p.exp)) return false;
  // Money is decimal-string minor units on the wire, always — a `*Minor` that is not is a forgery.
  return DECIMAL_MINOR.test(p.oldPriceMinor as string) && DECIMAL_MINOR.test(p.newPriceMinor as string);
}

/** Whole seconds. A token measured in seconds cannot be off-by-a-millisecond at the boundary. */
function nowSeconds(now: Date): number {
  return Math.floor(now.getTime() / 1000);
}

export function createIntentTokenService(deps: IntentTokenDeps): IntentTokenService {
  return {
    mint(bindings, nonce, now) {
      const iat = nowSeconds(now);
      const payload: IntentPayload = {
        action: INTENT_TOKEN_ACTION,
        ...bindings,
        nonce,
        iat,
        exp: iat + INTENT_TOKEN_TTL_SECONDS,
      };
      const body = serialize(payload);
      // `sign` returns fixed-length hex (no dots), so the LAST dot always separates body from sig.
      return `${body}.${deps.sign(body)}`;
    },

    async verify(token, expected, now) {
      const cut = token.lastIndexOf('.');
      if (cut <= 0 || cut === token.length - 1) return { ok: false, reason: 'MALFORMED' };
      const body = token.slice(0, cut);
      const signature = token.slice(cut + 1);

      // Signature FIRST, constant-time, before we trust a single byte of the body (canon §10).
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

      if (payload.action !== INTENT_TOKEN_ACTION) return { ok: false, reason: 'WRONG_ACTION' };

      const secondsNow = nowSeconds(now);
      // A token from the future is a forgery or a broken clock — do not trust it.
      if (secondsNow < payload.iat) return { ok: false, reason: 'NOT_YET_VALID' };
      if (secondsNow >= payload.exp) return { ok: false, reason: 'EXPIRED' };

      // Bindings are not secret, so a plain compare is fine; the signature already proved integrity.
      const mismatch =
        payload.actorId !== expected.actorId ||
        payload.variantId !== expected.variantId ||
        payload.currency !== expected.currency ||
        payload.oldPriceMinor !== expected.oldPriceMinor ||
        payload.newPriceMinor !== expected.newPriceMinor;
      if (mismatch) return { ok: false, reason: 'BINDING_MISMATCH' };

      // Every STATIC check passed; spend the nonce. This is the single-use gate, and it FAILS
      // CLOSED: a burn store that cannot answer denies the change.
      let burn: 'BURNED' | 'ALREADY_USED';
      try {
        burn = await deps.noncePort.burn(payload.nonce, INTENT_TOKEN_TTL_SECONDS);
      } catch {
        return { ok: false, reason: 'STORE_UNAVAILABLE' };
      }
      if (burn === 'ALREADY_USED') return { ok: false, reason: 'ALREADY_USED' };

      return {
        ok: true,
        nonce: payload.nonce,
        iat: payload.iat,
        bindings: {
          actorId: payload.actorId,
          variantId: payload.variantId,
          currency: payload.currency,
          oldPriceMinor: payload.oldPriceMinor,
          newPriceMinor: payload.newPriceMinor,
        },
      };
    },
  };
}
