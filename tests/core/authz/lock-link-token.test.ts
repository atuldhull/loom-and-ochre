import { createLockLinkTokenService, LOCK_LINK_ACTION } from '@repo/core/authz';
import { describe, expect, it } from 'vitest';

/**
 * Phase 33g §2.1 — the lock-link token (SEC-241), PURE. Injected signer + injected clock, so mint /
 * verify / expiry / tamper / wrong-secret / binding are all crossed without a real HMAC or a sleep.
 * The single-use burn is NOT here (it is the route's Postgres update) — this proves the SIGNED,
 * BOUND, TIME-LIMITED half.
 */

/** A fake signer: HMAC stand-in that is deterministic per (secret, body) and fixed-length hex-ish. */
function fakeSignerFor(secret: string) {
  return (body: string): string => {
    // A stable non-cryptographic digest, hex, dot-free (so the last-dot split holds). Deterministic.
    let h = 2166136261;
    for (const ch of `${secret}::${body}`) {
      h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0').repeat(8);
  };
}

const timingSafeEqual = (a: string, b: string): boolean => a.length === b.length && a === b;

const SECRET = 'test-secret-A';
const TTL = 24 * 3600;
const NOW = new Date('2026-07-25T09:00:00.000Z');

function serviceWith(secret: string) {
  return createLockLinkTokenService({ sign: fakeSignerFor(secret), timingSafeEqual });
}

const service = serviceWith(SECRET);

describe('lock-link token — mint & verify', () => {
  it('mints a token that verifies, bound to its alertEventId, carrying the action', () => {
    const token = service.mint('evt-1', 'nonce-1', NOW, TTL);
    const result = service.verify(token, new Date(NOW.getTime() + 60_000));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.alertEventId).toBe('evt-1');
      expect(result.nonce).toBe('nonce-1');
    }
  });

  it('binds to its alertEventId — a token minted for A does not "become" B (the id is in the payload)', () => {
    const token = service.mint('evt-A', 'n', NOW, TTL);
    const result = service.verify(token, NOW);
    expect(result.ok).toBe(true);
    // The route uses the returned id to find the alert; a token minted for A always resolves to A.
    if (result.ok) expect(result.alertEventId).toBe('evt-A');
  });

  it('the action is fixed to admin.lockStudio', () => {
    expect(LOCK_LINK_ACTION).toBe('admin.lockStudio');
  });
});

describe('lock-link token — refusals', () => {
  it('refuses a not-yet-valid token (clock before iat)', () => {
    const token = service.mint('evt-1', 'n', NOW, TTL);
    const result = service.verify(token, new Date(NOW.getTime() - 1000));
    expect(result).toEqual({ ok: false, reason: 'NOT_YET_VALID' });
  });

  it('refuses an expired token at exactly iat + ttl (injected clock, no sleep)', () => {
    const token = service.mint('evt-1', 'n', NOW, TTL);
    const atExpiry = new Date(NOW.getTime() + TTL * 1000);
    expect(service.verify(token, atExpiry)).toEqual({ ok: false, reason: 'EXPIRED' });
    // One second before expiry it is still valid.
    expect(service.verify(token, new Date(atExpiry.getTime() - 1000)).ok).toBe(true);
  });

  it('refuses a token signed with a DIFFERENT secret (BAD_SIGNATURE)', () => {
    const other = serviceWith('a-different-secret');
    const token = other.mint('evt-1', 'n', NOW, TTL);
    expect(service.verify(token, NOW)).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
  });

  it('refuses a tampered body (signature no longer matches)', () => {
    const token = service.mint('evt-1', 'n', NOW, TTL);
    const cut = token.lastIndexOf('.');
    const body = token.slice(0, cut);
    const sig = token.slice(cut + 1);
    const tampered = `${body.replace('evt-1', 'evt-2')}.${sig}`;
    expect(service.verify(tampered, NOW)).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
  });

  it('refuses a malformed token (no dot, or empty body/sig, or non-JSON body)', () => {
    expect(service.verify('no-dot-here', NOW)).toEqual({ ok: false, reason: 'MALFORMED' });
    expect(service.verify('.sigonly', NOW)).toEqual({ ok: false, reason: 'MALFORMED' });
    expect(service.verify('bodyonly.', NOW)).toEqual({ ok: false, reason: 'MALFORMED' });
    // A well-signed but non-JSON body: sign the garbage so it passes the signature gate, then fail parse.
    const garbage = 'not json';
    const signed = `${garbage}.${fakeSignerFor(SECRET)(garbage)}`;
    expect(service.verify(signed, NOW)).toEqual({ ok: false, reason: 'MALFORMED' });
  });

  it('refuses a well-signed payload whose action is wrong (WRONG_ACTION)', () => {
    // Hand-build a payload with a different action, correctly signed — only the action is off.
    const body = JSON.stringify({
      action: 'product.updatePrice',
      alertEventId: 'evt-1',
      nonce: 'n',
      iat: Math.floor(NOW.getTime() / 1000),
      exp: Math.floor(NOW.getTime() / 1000) + TTL,
    });
    const signed = `${body}.${fakeSignerFor(SECRET)(body)}`;
    expect(service.verify(signed, NOW)).toEqual({ ok: false, reason: 'WRONG_ACTION' });
  });

  it('refuses a well-signed payload missing required fields (MALFORMED)', () => {
    const body = JSON.stringify({ action: LOCK_LINK_ACTION, nonce: 'n', iat: 1, exp: 2 }); // no alertEventId
    const signed = `${body}.${fakeSignerFor(SECRET)(body)}`;
    expect(service.verify(signed, NOW)).toEqual({ ok: false, reason: 'MALFORMED' });
  });
});
