import {
  createIntentTokenService,
  INTENT_TOKEN_ACTION,
  INTENT_TOKEN_TTL_SECONDS,
  type IntentBindings,
  type NoncePort,
} from '@repo/core/authz';
import { describe, expect, it } from 'vitest';

/**
 * Phase 33b — the pure price-intent token (§24.4.4/5). Injected signer, injected clock, fake nonce
 * port: expiry crosses a boundary without `sleep`, "Redis down" is an ordinary case, and no secret
 * or store is anywhere near the test. ≥95% branch coverage is the auth-module bar (standing §8).
 */

/** A deterministic, DOT-FREE fake signature (FNV-1a → hex), sensitive to the whole body. */
function fnvSign(seed: number) {
  return (payload: string): string => {
    let h = seed >>> 0;
    for (let i = 0; i < payload.length; i += 1) {
      h ^= payload.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  };
}

const sign = fnvSign(0x811c9dc5);
const timingSafeEqual = (a: string, b: string) => a === b;

/** A nonce port that burns once and reports ALREADY_USED thereafter (the real single-use shape). */
function singleUsePort(): NoncePort {
  const burned = new Set<string>();
  return {
    burn(nonce) {
      if (burned.has(nonce)) return Promise.resolve('ALREADY_USED');
      burned.add(nonce);
      return Promise.resolve('BURNED');
    },
  };
}

const ALWAYS_USED: NoncePort = { burn: () => Promise.resolve('ALREADY_USED') };
const THROWING: NoncePort = { burn: () => Promise.reject(new Error('redis down')) };

const T0 = new Date('2026-07-24T10:00:00.000Z');
const at = (secondsAfterT0: number) => new Date(T0.getTime() + secondsAfterT0 * 1000);

const BINDINGS: IntentBindings = {
  actorId: 'admin-1',
  variantId: 'variant-1',
  currency: 'INR',
  oldPriceMinor: '8400000',
  newPriceMinor: '840000',
};

function service(noncePort: NoncePort, signer = sign) {
  return createIntentTokenService({ sign: signer, timingSafeEqual, noncePort });
}

/** Craft an arbitrarily-shaped, VALIDLY-signed token — for the reject paths `mint` cannot produce. */
function craft(bodyObject: unknown, signer = sign): string {
  const body = JSON.stringify(bodyObject);
  return `${body}.${signer(body)}`;
}

describe('intent token — mint and verify (happy path)', () => {
  it('a freshly minted token verifies once, returns the nonce and the bindings', async () => {
    const svc = service(singleUsePort());
    const token = svc.mint(BINDINGS, 'nonce-abc', T0);

    const result = await svc.verify(token, BINDINGS, at(10));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.nonce).toBe('nonce-abc');
      expect(result.bindings).toEqual(BINDINGS);
    }
  });

  it('money in the payload is a decimal string, never a JS number', () => {
    const token = service(singleUsePort()).mint(BINDINGS, 'n', T0);
    const body = token.slice(0, token.lastIndexOf('.'));
    expect(body).toContain('"840000"');
    const parsed = JSON.parse(body) as Record<string, unknown>;
    expect(typeof parsed.oldPriceMinor).toBe('string');
    expect(typeof parsed.newPriceMinor).toBe('string');
    expect(parsed.action).toBe(INTENT_TOKEN_ACTION);
  });
});

describe('intent token — single use', () => {
  it('the same token verifies once; a second presentation is ALREADY_USED', async () => {
    const svc = service(singleUsePort());
    const token = svc.mint(BINDINGS, 'nonce-once', T0);

    expect((await svc.verify(token, BINDINGS, at(1))).ok).toBe(true);
    const second = await svc.verify(token, BINDINGS, at(2));
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.reason).toBe('ALREADY_USED');
  });

  it('a burn store that is already sure it was used refuses', async () => {
    const svc = service(ALWAYS_USED);
    const token = svc.mint(BINDINGS, 'n', T0);
    const result = await svc.verify(token, BINDINGS, at(1));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('ALREADY_USED');
  });

  it('an unreachable burn store DENIES (fail closed) — STORE_UNAVAILABLE, never allow', async () => {
    const svc = service(THROWING);
    const token = svc.mint(BINDINGS, 'n', T0);
    const result = await svc.verify(token, BINDINGS, at(1));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('STORE_UNAVAILABLE');
  });
});

describe('intent token — the clock', () => {
  it('past its 5-minute TTL it is EXPIRED (boundary: exp is exclusive)', async () => {
    const svc = service(singleUsePort());
    const token = svc.mint(BINDINGS, 'n', T0);
    // At exactly exp (iat + 300) it is expired; one second before, still valid.
    expect((await svc.verify(token, BINDINGS, at(INTENT_TOKEN_TTL_SECONDS - 1))).ok).toBe(true);

    const svc2 = service(singleUsePort());
    const token2 = svc2.mint(BINDINGS, 'n', T0);
    const expired = await svc2.verify(token2, BINDINGS, at(INTENT_TOKEN_TTL_SECONDS));
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.reason).toBe('EXPIRED');
  });

  it('a token from the future is NOT_YET_VALID', async () => {
    const svc = service(singleUsePort());
    const token = svc.mint(BINDINGS, 'n', T0);
    const result = await svc.verify(token, BINDINGS, at(-5));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('NOT_YET_VALID');
  });
});

describe('intent token — integrity', () => {
  it('a tampered body is BAD_SIGNATURE (any flipped byte changes the signature)', async () => {
    const svc = service(singleUsePort());
    const token = svc.mint(BINDINGS, 'n', T0);
    const cut = token.lastIndexOf('.');
    const tamperedBody = token.slice(0, cut).replace('840000', '999999');
    const tampered = `${tamperedBody}.${token.slice(cut + 1)}`;
    const result = await svc.verify(tampered, BINDINGS, at(1));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('BAD_SIGNATURE');
  });

  it('a token signed with a different secret is BAD_SIGNATURE', async () => {
    const minted = service(singleUsePort(), fnvSign(0xdeadbeef)).mint(BINDINGS, 'n', T0);
    const verifier = service(singleUsePort(), sign); // different signer
    const result = await verifier.verify(minted, BINDINGS, at(1));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('BAD_SIGNATURE');
  });

  it('a token with no dot, or a trailing dot, is MALFORMED', async () => {
    const svc = service(singleUsePort());
    expect((await svc.verify('no-dot-here', BINDINGS, T0)).ok).toBe(false);
    const trailing = await svc.verify('body.', BINDINGS, T0);
    expect(trailing.ok).toBe(false);
    if (!trailing.ok) expect(trailing.reason).toBe('MALFORMED');
  });

  it('a validly-signed body that is not JSON is MALFORMED', async () => {
    const svc = service(singleUsePort());
    const result = await svc.verify(craft('not json at all') /* string, not object */, BINDINGS, T0);
    // craft() JSON.stringifies a string → '"not json at all"', which parses to a string, not a payload.
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('MALFORMED');
  });

  it('a validly-signed payload of the wrong shape is MALFORMED (missing fields, non-decimal money)', async () => {
    const svc = service(singleUsePort());
    const base = { ...BINDINGS, action: INTENT_TOKEN_ACTION, nonce: 'n', iat: 0, exp: 999999999 };

    expect((await svc.verify(craft(null), BINDINGS, T0)).ok).toBe(false); // not an object
    expect((await svc.verify(craft({ ...base, actorId: 42 }), BINDINGS, T0)).ok).toBe(false); // wrong type
    expect((await svc.verify(craft({ ...base, iat: 'x' }), BINDINGS, T0)).ok).toBe(false); // iat not a number
    expect((await svc.verify(craft({ ...base, oldPriceMinor: '84.00' }), BINDINGS, T0)).ok).toBe(false); // money not decimal
  });
});

describe('intent token — the bindings (a token is for exactly one change)', () => {
  it('a token whose action is not product.updatePrice is WRONG_ACTION', async () => {
    const svc = service(singleUsePort());
    const token = craft({
      ...BINDINGS,
      action: 'admin.doSomethingElse',
      nonce: 'n',
      iat: 0,
      exp: 9_999_999_999,
    });
    const result = await svc.verify(token, BINDINGS, T0);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('WRONG_ACTION');
  });

  it('each binding is enforced — a mismatch on any field is BINDING_MISMATCH', async () => {
    const svc = service(singleUsePort());
    const token = svc.mint(BINDINGS, 'n', T0);

    const mutations: Array<Partial<IntentBindings>> = [
      { actorId: 'someone-else' },
      { variantId: 'another-variant' },
      { currency: 'USD' },
      { oldPriceMinor: '8399999' },
      { newPriceMinor: '840001' },
    ];
    for (const mutation of mutations) {
      const fresh = service(singleUsePort());
      const freshToken = fresh.mint(BINDINGS, 'n', T0);
      const result = await fresh.verify(freshToken, { ...BINDINGS, ...mutation }, at(1));
      expect(result.ok, JSON.stringify(mutation)).toBe(false);
      if (!result.ok) expect(result.reason).toBe('BINDING_MISMATCH');
    }
    // sanity: the unmutated token still verifies
    expect((await svc.verify(token, BINDINGS, at(1))).ok).toBe(true);
  });
});
