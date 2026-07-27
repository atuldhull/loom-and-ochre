import { describe, expect, it } from 'vitest';

import type { AccessFactors, AccessSession } from '../../../packages/core/src/access/derive-mode';
import { deriveMode } from '../../../packages/core/src/access/derive-mode';

/**
 * PRD §24.1.1 / `FR-MODE-002` — the one derivation of an actor mode, proven by running it.
 * Pure unit tests: no DB, no mock of a DB, no network, no clock.
 */

const FULLY_AUTHENTICATED: AccessFactors = { google: true, passkey: true };
const GOOGLE_ONLY: AccessFactors = { google: true, passkey: false };

const OWNER_SESSION: AccessSession = { subjectType: 'ADMIN', role: 'OWNER' };
const CUSTOMER_SESSION: AccessSession = { subjectType: 'CUSTOMER', role: null };

describe('deriveMode — the admin origin (PRD §24.1.1)', () => {
  it('given a valid CUSTOMER session replayed against the admin origin, when the mode is derived, then it is VISITOR (E-6)', () => {
    expect(
      deriveMode({
        origin: 'ADMIN',
        session: CUSTOMER_SESSION,
        factors: FULLY_AUTHENTICATED,
      }),
    ).toBe('VISITOR');
  });

  it('given that same request, when the assertion is made on subjectType rather than on cookie presence, then a session IS present and the answer is still VISITOR (E-6)', () => {
    // The point of E-6, spelled out: "there is a session" would have derived CUSTOMER or worse.
    const session: AccessSession = { subjectType: 'CUSTOMER', role: null };
    expect(session).not.toBeNull();
    expect(session.subjectType).toBe('CUSTOMER');
    expect(deriveMode({ origin: 'ADMIN', session, factors: FULLY_AUTHENTICATED })).toBe('VISITOR');
  });

  it('given a forged CUSTOMER session that claims the OWNER role, when the mode is derived, then subjectType still decides and it is VISITOR', () => {
    expect(
      deriveMode({
        origin: 'ADMIN',
        session: { subjectType: 'CUSTOMER', role: 'OWNER' },
        factors: FULLY_AUTHENTICATED,
      }),
    ).toBe('VISITOR');
  });

  it('given no session at all on the admin origin, when the mode is derived, then it is VISITOR', () => {
    expect(deriveMode({ origin: 'ADMIN', session: null, factors: null })).toBe('VISITOR');
  });

  it('given an owner session with Google but no passkey factor, when the mode is derived, then it is VISITOR (D5: no passkey ⇒ no owner mode)', () => {
    expect(deriveMode({ origin: 'ADMIN', session: OWNER_SESSION, factors: GOOGLE_ONLY })).toBe(
      'VISITOR',
    );
  });

  it('given an owner session with a passkey but no Google factor, when the mode is derived, then it is VISITOR (all four gates, in order)', () => {
    expect(
      deriveMode({
        origin: 'ADMIN',
        session: OWNER_SESSION,
        factors: { google: false, passkey: true },
      }),
    ).toBe('VISITOR');
  });

  it('given an admin session row carrying no factors at all, when the mode is derived, then it is VISITOR', () => {
    expect(deriveMode({ origin: 'ADMIN', session: OWNER_SESSION, factors: null })).toBe('VISITOR');
  });

  it('given a fully authenticated owner on the admin origin with no surface named, when the mode is derived, then it is OWNER_CONSOLE (D4 — the Console is the default)', () => {
    expect(
      deriveMode({ origin: 'ADMIN', session: OWNER_SESSION, factors: FULLY_AUTHENTICATED }),
    ).toBe('OWNER_CONSOLE');
  });

  it('given the same owner on the CONSOLE surface, when the mode is derived, then it is OWNER_CONSOLE', () => {
    expect(
      deriveMode({
        origin: 'ADMIN',
        session: OWNER_SESSION,
        factors: FULLY_AUTHENTICATED,
        surface: 'CONSOLE',
      }),
    ).toBe('OWNER_CONSOLE');
  });

  it('given the same owner on the STUDIO surface seam, when the mode is derived, then it is OWNER_STUDIO (FLOW-403 — a front-end, not a privilege)', () => {
    expect(
      deriveMode({
        origin: 'ADMIN',
        session: OWNER_SESSION,
        factors: FULLY_AUTHENTICATED,
        surface: 'STUDIO',
      }),
    ).toBe('OWNER_STUDIO');
  });

  it('given an admin session whose role is null, when the mode is derived, then it is VISITOR (default deny)', () => {
    expect(
      deriveMode({
        origin: 'ADMIN',
        session: { subjectType: 'ADMIN', role: null },
        factors: FULLY_AUTHENTICATED,
      }),
    ).toBe('VISITOR');
  });

  const STAFF: readonly ['STAFF_EDITOR' | 'STAFF_FULFILMENT' | 'STAFF_SUPPORT', string][] = [
    ['STAFF_EDITOR', 'STAFF_EDITOR'],
    ['STAFF_FULFILMENT', 'STAFF_FULFILMENT'],
    ['STAFF_SUPPORT', 'STAFF_SUPPORT'],
  ];

  for (const [role, expected] of STAFF) {
    it(`given a fully authenticated ${role} on the admin origin, when the mode is derived, then it is ${expected} (dormant, but derivable — FR-MODE-004)`, () => {
      expect(
        deriveMode({
          origin: 'ADMIN',
          session: { subjectType: 'ADMIN', role },
          factors: FULLY_AUTHENTICATED,
        }),
      ).toBe(expected);
    });

    it(`given that same ${role} opening a Studio URL, when the mode is derived, then it is still ${expected} and never OWNER_STUDIO (E-9, canon §13.7)`, () => {
      expect(
        deriveMode({
          origin: 'ADMIN',
          session: { subjectType: 'ADMIN', role },
          factors: FULLY_AUTHENTICATED,
          surface: 'STUDIO',
        }),
      ).toBe(expected);
    });
  }
});

describe('deriveMode — the public origin (PRD §24.1.1)', () => {
  it('given no session and no cart on the public origin, when the mode is derived, then it is VISITOR', () => {
    expect(deriveMode({ origin: 'PUBLIC', session: null, factors: null })).toBe('VISITOR');
  });

  it('given no session but a cart token, when the mode is derived, then it is GUEST (FLOW-400 — a cart is not a privilege)', () => {
    expect(deriveMode({ origin: 'PUBLIC', session: null, factors: null, hasCart: true })).toBe(
      'GUEST',
    );
  });

  it('given hasCart explicitly false, when the mode is derived, then it is VISITOR', () => {
    expect(deriveMode({ origin: 'PUBLIC', session: null, factors: null, hasCart: false })).toBe(
      'VISITOR',
    );
  });

  it('given a valid customer session on the public origin, when the mode is derived, then it is CUSTOMER', () => {
    expect(deriveMode({ origin: 'PUBLIC', session: CUSTOMER_SESSION, factors: null })).toBe(
      'CUSTOMER',
    );
  });

  it('given a customer session that also holds a cart, when the mode is derived, then the account wins and it is CUSTOMER', () => {
    expect(
      deriveMode({ origin: 'PUBLIC', session: CUSTOMER_SESSION, factors: null, hasCart: true }),
    ).toBe('CUSTOMER');
  });

  it('given a fully authenticated OWNER session presented to the public origin, when the mode is derived, then it is VISITOR (E-1/E-2 — an admin session grants nothing on www.)', () => {
    expect(
      deriveMode({ origin: 'PUBLIC', session: OWNER_SESSION, factors: FULLY_AUTHENTICATED }),
    ).toBe('VISITOR');
  });

  it('given that same owner with a cart on the public origin, when the mode is derived, then it is GUEST — she buys as a person (E-2)', () => {
    expect(
      deriveMode({
        origin: 'PUBLIC',
        session: OWNER_SESSION,
        factors: FULLY_AUTHENTICATED,
        hasCart: true,
      }),
    ).toBe('GUEST');
  });

  it('given a STUDIO surface hint on the public origin, when the mode is derived, then it is ignored and the answer is VISITOR (Studio is unreachable from www.)', () => {
    expect(
      deriveMode({
        origin: 'PUBLIC',
        session: OWNER_SESSION,
        factors: FULLY_AUTHENTICATED,
        surface: 'STUDIO',
      }),
    ).toBe('VISITOR');
  });
});

describe('deriveMode — purity (FR-MODE-003)', () => {
  it('given the derivation, when its signature is read, then it takes no system state — MAINTENANCE composes later, at can()', () => {
    const input = {
      origin: 'ADMIN',
      session: OWNER_SESSION,
      factors: FULLY_AUTHENTICATED,
      hasCart: false,
      surface: 'CONSOLE',
    } as const;
    // Every legal key of DeriveModeInput. If a system state were an input, this object would be
    // missing one and TypeScript would say so.
    expect(Object.keys(input).sort()).toEqual([
      'factors',
      'hasCart',
      'origin',
      'session',
      'surface',
    ]);
    expect(deriveMode(input)).toBe('OWNER_CONSOLE');
  });

  it('given the same input twice, when the mode is derived, then the answer is identical and the input is unmodified', () => {
    const input = {
      origin: 'ADMIN',
      session: OWNER_SESSION,
      factors: FULLY_AUTHENTICATED,
    } as const;
    const before = JSON.stringify(input);
    expect(deriveMode(input)).toBe(deriveMode(input));
    expect(JSON.stringify(input)).toBe(before);
  });
});
