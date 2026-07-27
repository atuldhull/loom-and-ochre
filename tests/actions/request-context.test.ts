import { ENQUIRY_SHARED_IP_WINDOW, UNKNOWN_IP } from '@repo/core';
import { TRUSTED_PROXY_MODES, type TrustedProxy } from '@repo/env';
import { describe, expect, it } from 'vitest';

import { clientIpFrom } from '../../apps/storefront/src/actions/_request-context';

/**
 * Phase 14f AC 5 — `clientIpFrom`, driven through REAL `Headers` objects, in every mode.
 *
 * WHAT THIS FILE USED TO SAY, AND WHY IT WAS WRONG. The previous version asserted that the code
 * "still believes the PLATFORM header, which is the one that cannot be spoofed" — and passed,
 * because the code did believe it. But the premise is false anywhere except on Vercel: off that
 * platform nothing overwrites `x-vercel-forwarded-for` or `x-real-ip`, so they are just strings
 * a client typed. The test encoded the defect as an invariant and defended it. Measured against
 * the running production server, six submissions rotating `x-real-ip` never tripped the limiter
 * once, and a ten-submission run wrote ten `EnquiryMessage` rows.
 *
 * So the assertions are inverted where they were wrong, and the harness is rebuilt: every case
 * below builds a genuine `Headers` and passes it to the real function. Nothing is stubbed, and
 * no forged value is smuggled in through a payload field.
 *
 * The matrix each mode must satisfy: the header IT trusts is honoured; every OTHER forwarding
 * header is ignored; and `x-real-ip` is ignored in ALL of them.
 */

/** A real `Headers`, exactly as `next/headers` and `Request` hand one over. */
const bag = (headers: Record<string, string>) => {
  const real = new Headers(headers);
  return (name: string) => real.get(name);
};

const FORGED = '1.2.3.4';
const REAL = '203.0.113.9';

describe('clientIpFrom — the mode is the whole trust boundary (14f AC 5)', () => {
  it('given mode none, then NO forwarding header is believed — not one of them', () => {
    // The default, and the local-development value. A request that reaches the origin directly
    // carries no header any proxy vouched for, so there is nothing here worth reading.
    expect(clientIpFrom(bag({ 'x-real-ip': REAL }), 'none')).toBeNull();
    expect(clientIpFrom(bag({ 'x-vercel-forwarded-for': REAL }), 'none')).toBeNull();
    expect(clientIpFrom(bag({ 'x-forwarded-for': REAL }), 'none')).toBeNull();
    expect(
      clientIpFrom(
        bag({ 'x-real-ip': REAL, 'x-vercel-forwarded-for': REAL, 'x-forwarded-for': REAL }),
        'none',
      ),
    ).toBeNull();
  });

  it('given mode vercel, then x-vercel-forwarded-for IS honoured', () => {
    // On Vercel the platform overwrites this header, so it is authoritative there — and only
    // there, which is why believing it is opt-in rather than unconditional.
    expect(clientIpFrom(bag({ 'x-vercel-forwarded-for': REAL }), 'vercel')).toBe(REAL);
  });

  it('given mode vercel, then a forged x-forwarded-for beside it is ignored', () => {
    expect(
      clientIpFrom(bag({ 'x-vercel-forwarded-for': REAL, 'x-forwarded-for': FORGED }), 'vercel'),
    ).toBe(REAL);
    // And with ONLY the untrusted header present, there is no address at all — the forged value
    // must never be a fallback, because a fallback is the bypass.
    expect(clientIpFrom(bag({ 'x-forwarded-for': FORGED }), 'vercel')).toBeNull();
  });

  it('given mode x-forwarded-for, then x-forwarded-for IS honoured and a forged platform header is ignored', () => {
    expect(clientIpFrom(bag({ 'x-forwarded-for': REAL }), 'x-forwarded-for')).toBe(REAL);
    // `x-vercel-forwarded-for` off Vercel is a header the CLIENT set. In this mode nothing
    // overwrites it, so it is worth exactly nothing.
    expect(
      clientIpFrom(
        bag({ 'x-vercel-forwarded-for': FORGED, 'x-forwarded-for': REAL }),
        'x-forwarded-for',
      ),
    ).toBe(REAL);
    expect(clientIpFrom(bag({ 'x-vercel-forwarded-for': FORGED }), 'x-forwarded-for')).toBeNull();
  });

  it('given ANY mode, then x-real-ip is never trusted — this is the specific hole 14f AC 5 found', () => {
    for (const mode of TRUSTED_PROXY_MODES) {
      expect(clientIpFrom(bag({ 'x-real-ip': REAL }), mode)).toBeNull();
    }
    // Nor may it override, or stand in for, the header the mode actually trusts.
    expect(
      clientIpFrom(bag({ 'x-real-ip': FORGED, 'x-vercel-forwarded-for': REAL }), 'vercel'),
    ).toBe(REAL);
    expect(
      clientIpFrom(bag({ 'x-real-ip': FORGED, 'x-forwarded-for': REAL }), 'x-forwarded-for'),
    ).toBe(REAL);
  });

  it('given a rotating forged x-real-ip, then EVERY request resolves identically in every mode', () => {
    // THE REGRESSION, at the unit level: this is the exact attack that measured as a total
    // bypass. Ten rotations must not produce ten distinct bucket keys.
    for (const mode of TRUSTED_PROXY_MODES) {
      const trusted = mode === 'vercel' ? { 'x-vercel-forwarded-for': REAL } : {};
      const resolved = new Set(
        Array.from({ length: 10 }, (_unused, index) =>
          clientIpFrom(bag({ ...trusted, 'x-real-ip': `1.2.3.${String(index)}` }), mode),
        ),
      );
      expect(resolved.size).toBe(1);
    }
  });

  it('given a rotating forged x-vercel-forwarded-for outside vercel mode, then all resolve identically', () => {
    for (const mode of ['none', 'x-forwarded-for'] as const) {
      const trusted = mode === 'x-forwarded-for' ? { 'x-forwarded-for': REAL } : {};
      const resolved = new Set(
        Array.from({ length: 10 }, (_unused, index) =>
          clientIpFrom(
            bag({ ...trusted, 'x-vercel-forwarded-for': `1.2.3.${String(index)}` }),
            mode,
          ),
        ),
      );
      expect(resolved.size).toBe(1);
    }
  });

  it('given a rotating forged x-forwarded-for outside its own mode, then all resolve identically', () => {
    for (const mode of ['none', 'vercel'] as const) {
      const trusted = mode === 'vercel' ? { 'x-vercel-forwarded-for': REAL } : {};
      const resolved = new Set(
        Array.from({ length: 10 }, (_unused, index) =>
          clientIpFrom(bag({ ...trusted, 'x-forwarded-for': `1.2.3.${String(index)}` }), mode),
        ),
      );
      expect(resolved.size).toBe(1);
    }
  });
});

describe('clientIpFrom — parsing the header the mode does trust', () => {
  it('given a list, then the LEFTMOST entry is taken — the address our proxy wrote', () => {
    // Only ever reached for a header our own proxy OVERWRITES, so its leftmost entry is the
    // address that proxy identified. See the topology warning in `_request-context.ts`.
    expect(clientIpFrom(bag({ 'x-forwarded-for': `${REAL}, 10.0.0.1` }), 'x-forwarded-for')).toBe(
      REAL,
    );
    expect(clientIpFrom(bag({ 'x-vercel-forwarded-for': `${REAL}, 10.0.0.1` }), 'vercel')).toBe(
      REAL,
    );
  });

  it('given whitespace, empty entries or an absent header, then it does not invent an address', () => {
    expect(clientIpFrom(bag({ 'x-forwarded-for': `  ${REAL}  ` }), 'x-forwarded-for')).toBe(REAL);
    expect(clientIpFrom(bag({ 'x-forwarded-for': ' , , ' }), 'x-forwarded-for')).toBeNull();
    expect(clientIpFrom(bag({ 'x-forwarded-for': '   ' }), 'x-forwarded-for')).toBeNull();
    expect(clientIpFrom(bag({}), 'x-forwarded-for')).toBeNull();
    expect(clientIpFrom(bag({}), 'vercel')).toBeNull();
  });

  it('given no believable address, then the caller falls back to ONE shared bucket', () => {
    // `readRequestContext` substitutes `UNKNOWN_IP`. Shared, so it CANNOT carry the per-visitor
    // limit without locking the whole site out — hence its own far wider window.
    expect(UNKNOWN_IP).toBe('unknown');
    expect(ENQUIRY_SHARED_IP_WINDOW.limit).toBeGreaterThan(0);
  });

  it('given the mode enum, then it is closed and defaults to the refusing value', () => {
    // A new mode must be a deliberate edit here, not a string that happens to parse. `none` is
    // first because a wrong default must fail towards refusing, never towards believing.
    const modes: readonly TrustedProxy[] = TRUSTED_PROXY_MODES;
    expect(modes).toEqual(['none', 'vercel', 'x-forwarded-for']);
  });
});
