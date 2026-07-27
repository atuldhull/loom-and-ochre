import {
  ADMIN_SESSION_COOKIE_NAME,
  adminSessionClearedCookieValue,
  adminSessionCookieValue,
  DENIED_FACTORS,
  ipPrefixKey,
  isNewDevice,
  parseAdminFactors,
  sessionHasDrifted,
  withoutStepUp,
} from '@repo/core/authz';
import { describe, expect, it } from 'vitest';

/**
 * Phase 31b §6 — `core/authz/session`, the PURE half of the admin session.
 *
 * The token bytes and the SHA-256 are not here: 31a's ruling stands, `packages/core` cannot name
 * `node:crypto`, and phase 30d already put them in `apps/console/src/server/session.ts` under a
 * ≥95 % branch gate. `tests/console/session-token.test.ts` proves them, and
 * `tests/console/admin-gate.integration.test.ts` proves rotation keeps `Session.id`.
 */

describe('the cookie (AC 4)', () => {
  it('given the admin cookie, when it is built, then it is __Host- prefixed and carries no Domain', () => {
    const header = adminSessionCookieValue('a-raw-token', 28_800);

    expect(header.startsWith('__Host-admin_session=a-raw-token;')).toBe(true);
    expect(header).toContain('HttpOnly');
    expect(header).toContain('Secure');
    expect(header).toContain('SameSite=Strict');
    expect(header).toContain('Path=/');
    // The whole point of `__Host-`: a `Domain=.{{BRAND}}.com` would hand the admin cookie to
    // every XSS on the public storefront (SEC-230, FR-ADMIN-031).
    expect(header).not.toContain('Domain=');
  });

  it('given sign-out, when the cookie is cleared, then it is the same cookie with Max-Age=0', () => {
    const cleared = adminSessionClearedCookieValue();

    expect(cleared).toBe(
      `${ADMIN_SESSION_COOKIE_NAME}=; Max-Age=0; HttpOnly; Secure; SameSite=Strict; Path=/`,
    );
    expect(cleared).not.toContain('Domain=');
  });

  it('given the cookie name, when anything reads it, then there is exactly one spelling of it', () => {
    expect(ADMIN_SESSION_COOKIE_NAME).toBe('__Host-admin_session');
  });
});

describe('parseAdminFactors — Zod at the trust boundary', () => {
  it('given a well-formed factorsJson, when it is parsed, then every field survives', () => {
    expect(
      parseAdminFactors({
        google: true,
        passkey: true,
        stepUpAt: { PRICE: '2026-07-22T10:00:00.000Z' },
      }),
    ).toStrictEqual({
      google: true,
      passkey: true,
      stepUpAt: { PRICE: '2026-07-22T10:00:00.000Z' },
    });
  });

  it('given phase 30d’s stepUpAt: null, when it is parsed, then it means the empty map', () => {
    expect(parseAdminFactors({ google: true, passkey: false, stepUpAt: null })).toStrictEqual({
      google: true,
      passkey: false,
      stepUpAt: {},
    });
  });

  it('given a pending challenge, when it is parsed, then it survives and stays optional', () => {
    expect(
      parseAdminFactors({
        google: true,
        passkey: false,
        stepUpAt: {},
        pendingChallenge: 'nonce',
        pendingChallengeExpiresAt: '2026-07-22T10:02:00.000Z',
      }),
    ).toStrictEqual({
      google: true,
      passkey: false,
      stepUpAt: {},
      pendingChallenge: 'nonce',
      pendingChallengeExpiresAt: '2026-07-22T10:02:00.000Z',
    });
  });

  /**
   * THE FORGERY THAT MATTERS. `evaluateAdminAction` trusts `factors.passkey` and
   * `factors.stepUpAt[class]` completely — they are the two inputs that turn a deny into an allow
   * — and it validates neither's SHAPE. Every malformed row below must therefore land on
   * DENIED_FACTORS, which allows only the six `BOOTSTRAP_ALLOWED` names and nothing else.
   */
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'passkey=true'],
    ['a number', 7],
    ['an array', [{ google: true, passkey: true, stepUpAt: {} }]],
    ['passkey as the STRING "true"', { google: true, passkey: 'true', stepUpAt: {} }],
    ['passkey as 1', { google: true, passkey: 1, stepUpAt: {} }],
    ['no passkey key at all', { google: true, stepUpAt: {} }],
    ['no google key at all', { passkey: true, stepUpAt: {} }],
    ['stepUpAt as a string', { google: true, passkey: true, stepUpAt: 'PRICE' }],
    ['stepUpAt holding a number', { google: true, passkey: true, stepUpAt: { PRICE: 1 } }],
    [
      'an action class that does not exist',
      { google: true, passkey: true, stepUpAt: { WIRE: 'x' } },
    ],
  ])('given %s in factorsJson, when it is parsed, then it default-denies', (_label, value) => {
    expect(parseAdminFactors(value)).toStrictEqual(DENIED_FACTORS);
  });

  it('given DENIED_FACTORS, when it is inspected, then it grants nothing', () => {
    expect(DENIED_FACTORS.google).toBe(false);
    expect(DENIED_FACTORS.passkey).toBe(false);
    expect(DENIED_FACTORS.stepUpAt).toStrictEqual({});
  });

  it('given factors with step-ups, when withoutStepUp is applied, then only stepUpAt is emptied', () => {
    expect(
      withoutStepUp({
        google: true,
        passkey: true,
        stepUpAt: { PRICE: '2026-07-22T10:00:00.000Z', REFUND: '2026-07-22T10:00:00.000Z' },
        pendingChallenge: 'nonce',
      }),
    ).toStrictEqual({ google: true, passkey: true, stepUpAt: {}, pendingChallenge: 'nonce' });
  });
});

describe('ipPrefixKey — the 24-bit / 48-bit network rule', () => {
  it('given an IPv4 address, when it is keyed, then it collapses to its 24-bit network', () => {
    expect(ipPrefixKey('203.0.113.42')).toBe('203.0.113.0/24');
    expect(ipPrefixKey('203.0.113.7')).toBe('203.0.113.0/24');
    expect(ipPrefixKey('203.0.114.42')).not.toBe('203.0.113.0/24');
  });

  it('given a full IPv6 address, when it is keyed, then it collapses to its 48-bit network', () => {
    expect(ipPrefixKey('2001:0db8:85a3:0000:0000:8a2e:0370:7334')).toBe('2001:db8:85a3::/48');
    expect(ipPrefixKey('2001:db8:85a3::1')).toBe('2001:db8:85a3::/48');
  });

  it('given a compressed IPv6 address, when it is keyed, then the :: is expanded first', () => {
    expect(ipPrefixKey('::1')).toBe('0:0:0::/48');
    expect(ipPrefixKey('fe80::')).toBe('fe80:0:0::/48');
    expect(ipPrefixKey('2001:db8::8a2e:370:7334')).toBe('2001:db8:0::/48');
  });

  it.each([
    ['the unknown sentinel', 'unknown'],
    ['an empty string', ''],
    ['a hostname', 'admin.example.test'],
    ['too few octets', '203.0.113'],
    ['an octet out of range', '203.0.113.999'],
    ['a non-numeric octet', '203.0.11a.4'],
    ['two :: runs', '2001::db8::1'],
    ['a :: that stands for no groups at all', '1:2:3:4:5:6:7:8::9'],
    ['too few IPv6 groups', '2001:db8:85a3'],
    ['a non-hex IPv6 group', '2001:db8:85g3::1'],
  ])('given %s, when it is keyed, then it is returned unchanged', (_label, value) => {
    expect(ipPrefixKey(value)).toBe(value);
  });
});

describe('isNewDevice — deterministic, or it is not testable (AC 11)', () => {
  const live = [{ ip: '203.0.113.9', userAgent: 'Chrome/1' }];

  it('given the same user-agent and the same 24-bit network, when she signs in, then it is NOT new', () => {
    expect(isNewDevice({ ip: '203.0.113.200', userAgent: 'Chrome/1' }, live)).toBe(false);
  });

  it('given the same user-agent from a different network, when she signs in, then it IS new', () => {
    expect(isNewDevice({ ip: '198.51.100.4', userAgent: 'Chrome/1' }, live)).toBe(true);
  });

  it('given a different user-agent from the same network, when she signs in, then it IS new', () => {
    expect(isNewDevice({ ip: '203.0.113.9', userAgent: 'Safari/2' }, live)).toBe(true);
  });

  it('given no live sessions at all, when she signs in, then the first device is new', () => {
    expect(isNewDevice({ ip: '203.0.113.9', userAgent: 'Chrome/1' }, [])).toBe(true);
  });

  it('given several live sessions, when any one matches, then it is not new', () => {
    expect(
      isNewDevice({ ip: '203.0.113.9', userAgent: 'Chrome/1' }, [
        { ip: '198.51.100.1', userAgent: 'Safari/2' },
        { ip: '203.0.113.44', userAgent: 'Chrome/1' },
      ]),
    ).toBe(false);
  });
});

describe('sessionHasDrifted — SEC-232, both or nothing (AC 10)', () => {
  const stored = { ip: '203.0.113.9', userAgent: 'Chrome/1' };

  it('given BOTH the ip and the user-agent changed, when the request lands, then that is drift', () => {
    expect(sessionHasDrifted(stored, { ip: '198.51.100.4', userAgent: 'Safari/2' })).toBe(true);
  });

  it('given only the ip changed — wifi to 4G on a train — when it lands, then it is not drift', () => {
    expect(sessionHasDrifted(stored, { ip: '198.51.100.4', userAgent: 'Chrome/1' })).toBe(false);
  });

  it('given only the user-agent changed — a browser update — when it lands, then it is not drift', () => {
    expect(sessionHasDrifted(stored, { ip: '203.0.113.9', userAgent: 'Chrome/2' })).toBe(false);
  });

  it('given neither changed, when it lands, then nothing happens', () => {
    expect(sessionHasDrifted(stored, { ...stored })).toBe(false);
  });
});
