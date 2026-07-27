import {
  evaluateAdminAction,
  GUARDED_ACTION_CLASSES,
  parseAdminFactors,
  takePendingChallenge,
  WEBAUTHN_CHALLENGE_TTL_MS,
  withPasskeyFactor,
  withPendingChallenge,
  withoutPendingChallenge,
  withStepUp,
  type AdminFactors,
  type AdminPrincipal,
} from '@repo/core/authz';
import { describe, expect, it } from 'vitest';

/**
 * Phase 31c §6 — the four ceremony transitions, PURE (AC 3, AC 4, AC 5).
 *
 * These are the rules that decide what a passkey ceremony MEANS, and every one of them can be
 * stated without a database: the challenge is single-use and 120 s; registration and assertion
 * lift the passkey factor; **a sign-in assertion writes no step-up** (`SEC-231`); and
 * `admin.stepUp` writes exactly one class.
 */

const NOW = new Date('2026-07-22T10:00:00.000Z');

const FRESH: AdminFactors = { google: true, passkey: false, stepUpAt: {} };

function principal(factors: AdminFactors): AdminPrincipal {
  return {
    adminUserId: '00000000-0000-4000-8000-000000000001',
    role: 'OWNER',
    isActive: true,
    factors,
    passkeyCount: 2,
    recoveryCodesAcknowledged: true,
    recoveryCooldownUntil: null,
  };
}

describe('the pending challenge (§2.1, AC 5)', () => {
  it('given a minted challenge, when it is stored, then it expires exactly 120 s later', () => {
    const stored = withPendingChallenge(FRESH, 'nonce-1', NOW);

    expect(WEBAUTHN_CHALLENGE_TTL_MS).toBe(120_000);
    expect(stored.pendingChallenge).toBe('nonce-1');
    expect(stored.pendingChallengeExpiresAt).toBe(
      new Date(NOW.getTime() + WEBAUTHN_CHALLENGE_TTL_MS).toISOString(),
    );
  });

  it('given a fresh challenge, when it is taken, then it comes back ONCE and the factors no longer carry it', () => {
    const stored = withPendingChallenge(FRESH, 'nonce-1', NOW);

    const first = takePendingChallenge(stored, NOW);
    expect(first.challenge).toBe('nonce-1');

    // SINGLE USE, STRUCTURALLY: the second take reads the factors the first one returned, which
    // is the only shape a caller ever writes back. A replay finds nothing to match against.
    const second = takePendingChallenge(first.factors, NOW);
    expect(second.challenge).toBeNull();
  });

  it('given 119.999 s and 120 s, when the challenge is taken, then only the first is still fresh', () => {
    const stored = withPendingChallenge(FRESH, 'nonce-1', NOW);
    const justInside = new Date(NOW.getTime() + WEBAUTHN_CHALLENGE_TTL_MS - 1);
    const exactly = new Date(NOW.getTime() + WEBAUTHN_CHALLENGE_TTL_MS);

    expect(takePendingChallenge(stored, justInside).challenge).toBe('nonce-1');
    expect(takePendingChallenge(stored, exactly).challenge).toBeNull();
  });

  it.each([
    ['no challenge at all', FRESH],
    ['a challenge with no expiry', { ...FRESH, pendingChallenge: 'nonce-1' }],
    ['an expiry with no challenge', { ...FRESH, pendingChallengeExpiresAt: 'anything' }],
    [
      'an unparseable expiry',
      { ...FRESH, pendingChallenge: 'nonce-1', pendingChallengeExpiresAt: 'not-a-date' },
    ],
  ])(
    'given %s, when it is taken, then there is no challenge and the factors are clean',
    (_l, factors) => {
      const result = takePendingChallenge(factors, NOW);

      expect(result.challenge).toBeNull();
      expect(result.factors).toStrictEqual({ google: true, passkey: false, stepUpAt: {} });
    },
  );

  it('given cleared factors, when they are parsed at the boundary, then Zod accepts them (no unknown key survives)', () => {
    // AdminFactorsSchema REJECTS unknown keys, and an `exactOptionalPropertyTypes` slip that left
    // `pendingChallenge: undefined` behind would serialise to a key Postgres stores as null and
    // Zod then refuses — turning every session into DENIED_FACTORS. This is that regression test.
    const cleared = withoutPendingChallenge(withPendingChallenge(FRESH, 'nonce-1', NOW));
    const roundTripped: unknown = JSON.parse(JSON.stringify(cleared));

    expect(Object.keys(cleared)).toStrictEqual(['google', 'passkey', 'stepUpAt']);
    expect(parseAdminFactors(roundTripped)).toStrictEqual(FRESH);
  });
});

describe('the passkey factor (§2.2, AC 3)', () => {
  it('given a bootstrap session, when the factor is lifted, then NO step-up entry appears', () => {
    const lifted = withPasskeyFactor(FRESH);

    expect(lifted).toStrictEqual({ google: true, passkey: true, stepUpAt: {} });
  });
});

describe('the step-up (§2.2, AC 4, SEC-231)', () => {
  it('given a sign-in assertion, when the factor is lifted, then every guarded action is STILL denied', () => {
    // `SEC-231`: a fresh assertion is required before every guarded action "regardless of how
    // recently she signed in". PRD §5.2.1's flow diagram says `stepUpAt = now` here and is wrong.
    const afterSignIn = withPasskeyFactor(FRESH);

    for (const actionClass of GUARDED_ACTION_CLASSES) {
      expect(
        evaluateAdminAction(
          principal(afterSignIn),
          { name: 'fixture.action', mutating: true, guarded: actionClass },
          15,
          NOW,
        ),
      ).toStrictEqual({ allowed: false, code: 'STEP_UP_REQUIRED' });
    }
  });

  it('given admin.stepUp(PRICE), when it writes, then EXACTLY ONE class is recorded', () => {
    const stepped = withStepUp(withPasskeyFactor(FRESH), 'PRICE', NOW);

    expect(stepped.stepUpAt).toStrictEqual({ PRICE: NOW.toISOString() });
    expect(Object.keys(stepped.stepUpAt)).toHaveLength(1);
  });

  it('given a fresh PRICE step-up, when a REFUND action is evaluated, then it is still denied', () => {
    const stepped = withStepUp(withPasskeyFactor(FRESH), 'PRICE', NOW);

    expect(
      evaluateAdminAction(
        principal(stepped),
        { name: 'fixture.price', mutating: true, guarded: 'PRICE' },
        15,
        NOW,
      ),
    ).toStrictEqual({ allowed: true });
    expect(
      evaluateAdminAction(
        principal(stepped),
        { name: 'fixture.refund', mutating: true, guarded: 'REFUND' },
        15,
        NOW,
      ),
    ).toStrictEqual({ allowed: false, code: 'STEP_UP_REQUIRED' });
  });

  it('given a PRICE step-up, when 15:01 has passed, then the PRICE action is denied again', () => {
    const stepped = withStepUp(withPasskeyFactor(FRESH), 'PRICE', NOW);
    const later = new Date(NOW.getTime() + 15 * 60_000 + 1_000);

    expect(
      evaluateAdminAction(
        principal(stepped),
        { name: 'fixture.price', mutating: true, guarded: 'PRICE' },
        15,
        later,
      ),
    ).toStrictEqual({ allowed: false, code: 'STEP_UP_REQUIRED' });
  });

  it('given a second step-up for another class, when it is written, then the first is kept and only one is added', () => {
    const price = withStepUp(withPasskeyFactor(FRESH), 'PRICE', NOW);
    const both = withStepUp(price, 'REFUND', NOW);

    expect(Object.keys(both.stepUpAt).sort()).toStrictEqual(['PRICE', 'REFUND']);
  });

  it('given a step-up and a live challenge, when the factors round-trip through Zod, then nothing is lost', () => {
    const withChallenge = withPendingChallenge(
      withStepUp(withPasskeyFactor(FRESH), 'PRICE', NOW),
      'nonce-1',
      NOW,
    );
    const roundTripped: unknown = JSON.parse(JSON.stringify(withChallenge));

    expect(parseAdminFactors(roundTripped)).toStrictEqual(withChallenge);
  });
});
