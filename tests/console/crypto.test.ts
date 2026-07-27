import { describe, expect, it } from 'vitest';

import { generateNonce, signIntent, timingSafeEqualHex } from '../../apps/console/src/server/crypto';

/**
 * Phase 33b §2.1 — the concrete signer behind the intent token. Lives at
 * `apps/console/src/server/crypto.ts` (the console has no `lib/`; the prompt's `lib/crypto.ts` is
 * `src/server/` on disk — disk wins) and is the impure counterpart to the pure `core/authz`
 * mint/verify. We assert the PROPERTIES (stable, hex, constant-time-by-construction), never timing.
 */

describe('signIntent — a stable, fixed-length HMAC hex', () => {
  it('is deterministic for the same payload and 64 hex chars long', () => {
    const a = signIntent('payload-one');
    const b = signIntent('payload-one');
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes when the payload changes', () => {
    expect(signIntent('payload-one')).not.toBe(signIntent('payload-two'));
  });
});

describe('timingSafeEqualHex — constant-time by construction', () => {
  it('is true for equal strings and false for different ones of the same length', () => {
    const sig = signIntent('x');
    expect(timingSafeEqualHex(sig, sig)).toBe(true);
    expect(timingSafeEqualHex(sig, signIntent('y'))).toBe(false);
  });

  it('is false (never throwing) for different lengths — node timingSafeEqual would throw', () => {
    expect(timingSafeEqualHex('abcd', 'abcdef')).toBe(false);
    expect(timingSafeEqualHex('', 'a')).toBe(false);
  });
});

describe('generateNonce — a fresh 128-bit handle', () => {
  it('is 32 hex chars and different every call', () => {
    const one = generateNonce();
    const two = generateNonce();
    expect(one).toMatch(/^[0-9a-f]{32}$/);
    expect(one).not.toBe(two);
  });
});
