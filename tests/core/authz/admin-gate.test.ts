import {
  BOOTSTRAP_ALLOWED,
  COOLDOWN_BLOCKED,
  evaluateAdminAction,
  SETUP_ALLOWED,
  type AdminActionSpec,
  type AdminPrincipal,
  type GuardedActionClass,
} from '@repo/core/authz';
import { describe, expect, it } from 'vitest';

/**
 * Phase 31a §6 — the seven-step, default-deny kernel, branch by branch.
 *
 * PURE: no database, no network, no clock. `now` is injected into every call, so "15 minutes
 * old" is a fact about the test rather than a race with the machine it runs on. The fixture
 * actions are supplied here, not imported: phase 32 owns the real registry, and this kernel
 * must be correct for actions that do not exist yet.
 */

const NOW = new Date('2026-07-21T12:00:00.000Z');
const MINUTE = 60_000;
const STEP_UP_TTL_MINUTES = 15;

function at(offsetMs: number): Date {
  return new Date(NOW.getTime() + offsetMs);
}

/** A fully set-up, fully authenticated owner with no cool-down and no step-up. */
function principal(overrides: Partial<AdminPrincipal> = {}): AdminPrincipal {
  return {
    adminUserId: '01890000-0000-7000-8000-000000000001',
    role: 'OWNER',
    isActive: true,
    factors: { google: true, passkey: true, stepUpAt: {} },
    passkeyCount: 2,
    recoveryCodesAcknowledged: true,
    recoveryCooldownUntil: null,
    ...overrides,
  };
}

function stepUpAt(entries: Partial<Record<GuardedActionClass, Date>>): AdminPrincipal['factors'] {
  const stepUp: Partial<Record<GuardedActionClass, string>> = {};
  for (const [actionClass, instant] of Object.entries(entries)) {
    stepUp[actionClass as GuardedActionClass] = instant.toISOString();
  }
  return { google: true, passkey: true, stepUpAt: stepUp };
}

const READ: AdminActionSpec = { name: 'product.list', mutating: false };
const PLAIN_MUTATION: AdminActionSpec = { name: 'product.updateTitle', mutating: true };
const PRICE: AdminActionSpec = { name: 'product.updatePrice', mutating: true, guarded: 'PRICE' };
const REFUND: AdminActionSpec = { name: 'payment.refund', mutating: true, guarded: 'REFUND' };
const CREDENTIAL: AdminActionSpec = {
  name: 'admin.revokeCredential',
  mutating: true,
  guarded: 'CREDENTIAL',
};

function decide(p: AdminPrincipal, spec: AdminActionSpec, now = NOW, ttl = STEP_UP_TTL_MINUTES) {
  return evaluateAdminAction(p, spec, ttl, now);
}

describe('step 1 — an inactive AdminUser is denied everything (AC 7)', () => {
  const inactive = principal({ isActive: false });

  it('given isActive false, when a plain mutation is evaluated, then it is denied INACTIVE_ADMIN', () => {
    expect(decide(inactive, PLAIN_MUTATION)).toEqual({
      allowed: false,
      code: 'INACTIVE_ADMIN',
    });
  });

  it('given isActive false, when a NON-MUTATING read is evaluated, then it is still denied — step 1 runs before step 2', () => {
    expect(decide(inactive, READ)).toEqual({ allowed: false, code: 'INACTIVE_ADMIN' });
  });

  it.each(BOOTSTRAP_ALLOWED)(
    'given isActive false, when the bootstrap action %s is evaluated, then it is still denied — deactivation beats bootstrap',
    (name) => {
      expect(decide(inactive, { name, mutating: true })).toEqual({
        allowed: false,
        code: 'INACTIVE_ADMIN',
      });
    },
  );
});

describe('step 2 — reads are not gated by this kernel', () => {
  it('given a passkey-less, setup-incomplete, cooled-down principal, when a read is evaluated, then it is allowed', () => {
    const p = principal({
      factors: { google: true, passkey: false, stepUpAt: {} },
      passkeyCount: 0,
      recoveryCodesAcknowledged: false,
      recoveryCooldownUntil: at(60 * MINUTE),
    });
    expect(decide(p, READ)).toEqual({ allowed: true });
  });
});

describe('step 3 — no passkey factor means no mutation (SEC-215, AC-S3; AC 2 and AC 3)', () => {
  const halfAuthenticated = principal({
    factors: { google: true, passkey: false, stepUpAt: {} },
  });

  it.each([
    PLAIN_MUTATION,
    PRICE,
    REFUND,
    CREDENTIAL,
    { name: 'admin.generateRecoveryCodes', mutating: true } satisfies AdminActionSpec,
    { name: 'admin.acknowledgeRecoveryCodes', mutating: true } satisfies AdminActionSpec,
    { name: 'order.cancel', mutating: true, guarded: 'DELETION' } satisfies AdminActionSpec,
  ])(
    'given passkey false, when the non-bootstrap mutation $name is evaluated, then NO_PASSKEY_FACTOR',
    (spec) => {
      expect(decide(halfAuthenticated, spec)).toEqual({
        allowed: false,
        code: 'NO_PASSKEY_FACTOR',
      });
    },
  );

  it.each(BOOTSTRAP_ALLOWED)(
    'given passkey false, when the bootstrap action %s is evaluated, then it is ALLOWED (AC 3 — without this the product cannot be set up)',
    (name) => {
      expect(decide(halfAuthenticated, { name, mutating: true })).toEqual({ allowed: true });
    },
  );

  it('given passkey false and a still-empty account, when admin.registerPasskey is evaluated, then it is allowed — bootstrap skips steps 4–7', () => {
    const firstRun = principal({
      factors: { google: true, passkey: false, stepUpAt: {} },
      passkeyCount: 0,
      recoveryCodesAcknowledged: false,
      recoveryCooldownUntil: at(23 * 60 * MINUTE),
    });
    expect(decide(firstRun, { name: 'admin.registerPasskey', mutating: true })).toEqual({
      allowed: true,
    });
  });

  it('given passkey false but a CREDENTIAL-guarded bootstrap name, when evaluated, then it is allowed without any step-up', () => {
    // Post-recovery re-enrolment: passkeyCount is already 2, so step 4 would not have caught
    // it, and there is no way to obtain a CREDENTIAL step-up without a passkey.
    expect(
      decide(halfAuthenticated, {
        name: 'admin.registerPasskey',
        mutating: true,
        guarded: 'CREDENTIAL',
      }),
    ).toEqual({ allowed: true });
  });
});

describe('step 4 — setup is a wall (ADM-021, AC-02.1; AC 4)', () => {
  const zeroPasskeys = principal({ passkeyCount: 0 });
  const onePasskey = principal({ passkeyCount: 1 });
  const unacknowledged = principal({ recoveryCodesAcknowledged: false });

  it.each([
    ['zero passkeys', zeroPasskeys],
    ['one passkey', onePasskey],
    ['codes not acknowledged', unacknowledged],
  ])('given %s, when a plain mutation is evaluated, then SETUP_INCOMPLETE', (_label, p) => {
    expect(decide(p, PLAIN_MUTATION)).toEqual({ allowed: false, code: 'SETUP_INCOMPLETE' });
  });

  it.each([
    ['zero passkeys', zeroPasskeys],
    ['one passkey', onePasskey],
    ['codes not acknowledged', unacknowledged],
  ])(
    'given %s, when a GUARDED mutation is evaluated, then SETUP_INCOMPLETE — not STEP_UP_REQUIRED',
    (_label, p) => {
      expect(decide(p, PRICE)).toEqual({ allowed: false, code: 'SETUP_INCOMPLETE' });
    },
  );

  it.each(SETUP_ALLOWED)(
    'given setup incomplete, when the exempt action %s is evaluated, then it is allowed — skipping steps 5–7',
    (name) => {
      expect(decide(zeroPasskeys, { name, mutating: true, guarded: 'CREDENTIAL' })).toEqual({
        allowed: true,
      });
    },
  );

  it('given two passkeys and acknowledged codes, when a plain mutation is evaluated, then setup no longer blocks it', () => {
    expect(decide(principal({ passkeyCount: 2 }), PLAIN_MUTATION)).toEqual({ allowed: true });
  });

  it('given setup complete and a passkey factor, when admin.registerPasskey is evaluated, then it is fully guarded CREDENTIAL again', () => {
    expect(
      decide(principal(), { name: 'admin.registerPasskey', mutating: true, guarded: 'CREDENTIAL' }),
    ).toEqual({ allowed: false, code: 'STEP_UP_REQUIRED' });
  });
});

describe('step 5 — the recovery cool-down (SEC-218; AC 6)', () => {
  const cooldownUntil = at(6 * 60 * MINUTE);
  const cooling = principal({
    recoveryCooldownUntil: cooldownUntil,
    factors: stepUpAt({
      PRICE: at(-MINUTE),
      DELETION: at(-MINUTE),
      REFUND: at(-MINUTE),
      SETTINGS: at(-MINUTE),
      CREDENTIAL: at(-MINUTE),
    }),
  });

  it.each(COOLDOWN_BLOCKED)(
    'given a live cool-down and a fresh step-up, when a %s action is evaluated, then RECOVERY_COOLDOWN with `until`',
    (actionClass) => {
      expect(
        decide(cooling, { name: 'fixture.action', mutating: true, guarded: actionClass }),
      ).toEqual({ allowed: false, code: 'RECOVERY_COOLDOWN', until: cooldownUntil });
    },
  );

  it('given a live cool-down, when a CREDENTIAL action is evaluated, then it is ALLOWED — she must be able to add a passkey', () => {
    expect(decide(cooling, CREDENTIAL)).toEqual({ allowed: true });
  });

  it('given a live cool-down, when an UNGUARDED mutation is evaluated, then the cool-down does not apply', () => {
    expect(decide(cooling, PLAIN_MUTATION)).toEqual({ allowed: true });
  });

  it('given a cool-down that has EXPIRED, when a PRICE action is evaluated, then the cool-down no longer blocks it', () => {
    const p = principal({
      recoveryCooldownUntil: at(-MINUTE),
      factors: stepUpAt({ PRICE: at(-MINUTE) }),
    });
    expect(decide(p, PRICE)).toEqual({ allowed: true });
  });

  it('given `now` exactly equal to `recoveryCooldownUntil`, when a PRICE action is evaluated, then the cool-down is over', () => {
    const p = principal({
      recoveryCooldownUntil: NOW,
      factors: stepUpAt({ PRICE: at(-MINUTE) }),
    });
    expect(decide(p, PRICE)).toEqual({ allowed: true });
  });

  it('given no code has ever been redeemed, when a PRICE action is evaluated, then the cool-down branch is skipped', () => {
    const p = principal({
      recoveryCooldownUntil: null,
      factors: stepUpAt({ PRICE: at(-MINUTE) }),
    });
    expect(decide(p, PRICE)).toEqual({ allowed: true });
  });
});

describe('step 6 — step-up is per class and it expires (SEC-231, SEC-ADM-07; AC 5)', () => {
  it('given stepUpAt = {} (just signed in), when each guarded class is evaluated, then every one is denied STEP_UP_REQUIRED', () => {
    const classes: GuardedActionClass[] = [
      'PRICE',
      'DELETION',
      'REFUND',
      'SETTINGS',
      'CREDENTIAL',
      'ADMIN_USER',
      'RELIST',
      'MAINTENANCE',
      'PII_EXPORT',
    ];
    for (const actionClass of classes) {
      expect(
        decide(principal(), { name: 'fixture.action', mutating: true, guarded: actionClass }),
      ).toEqual({ allowed: false, code: 'STEP_UP_REQUIRED' });
    }
  });

  it('given a PRICE step-up 14 min 59 s old, when a PRICE action is evaluated, then it is allowed', () => {
    const p = principal({ factors: stepUpAt({ PRICE: at(-(14 * MINUTE + 59_000)) }) });
    expect(decide(p, PRICE)).toEqual({ allowed: true });
  });

  it('given a PRICE step-up 15 min 01 s old, when a PRICE action is evaluated, then STEP_UP_REQUIRED', () => {
    const p = principal({ factors: stepUpAt({ PRICE: at(-(15 * MINUTE + 1_000)) }) });
    expect(decide(p, PRICE)).toEqual({ allowed: false, code: 'STEP_UP_REQUIRED' });
  });

  it('given a PRICE step-up EXACTLY at the TTL boundary, when a PRICE action is evaluated, then it is denied — the boundary is exclusive', () => {
    const p = principal({ factors: stepUpAt({ PRICE: at(-15 * MINUTE) }) });
    expect(decide(p, PRICE)).toEqual({ allowed: false, code: 'STEP_UP_REQUIRED' });
  });

  it('given a FRESH PRICE step-up, when a REFUND action is evaluated, then STEP_UP_REQUIRED — per class, not per session', () => {
    const p = principal({ factors: stepUpAt({ PRICE: at(-MINUTE) }) });
    expect(decide(p, REFUND)).toEqual({ allowed: false, code: 'STEP_UP_REQUIRED' });
    expect(decide(p, PRICE)).toEqual({ allowed: true });
  });

  it('given stepUpTtlMinutes = 0, when a guarded action with a step-up one millisecond old is evaluated, then it is denied', () => {
    const p = principal({ factors: stepUpAt({ PRICE: at(-1) }) });
    expect(decide(p, PRICE, NOW, 0)).toEqual({ allowed: false, code: 'STEP_UP_REQUIRED' });
  });

  it('given a step-up instant in the FUTURE, when the action is evaluated, then it is denied — clock skew never grants', () => {
    const p = principal({ factors: stepUpAt({ PRICE: at(MINUTE) }) });
    expect(decide(p, PRICE)).toEqual({ allowed: false, code: 'STEP_UP_REQUIRED' });
  });

  it('given an UNPARSEABLE stepUpAt entry, when the action is evaluated, then it is denied — default deny', () => {
    const p = principal({
      factors: { google: true, passkey: true, stepUpAt: { PRICE: 'not-a-date' } },
    });
    expect(decide(p, PRICE)).toEqual({ allowed: false, code: 'STEP_UP_REQUIRED' });
  });

  it('given a fresh step-up for another class only, when an UNGUARDED mutation is evaluated, then no step-up is consulted', () => {
    expect(decide(principal(), PLAIN_MUTATION)).toEqual({ allowed: true });
  });
});

describe('step 7 — the allow path, and the shape of the decision', () => {
  it('given a fully set-up owner with a fresh step-up, when the guarded action is evaluated, then { allowed: true } with no other key', () => {
    const p = principal({ factors: stepUpAt({ REFUND: at(-30_000) }) });
    expect(decide(p, REFUND)).toEqual({ allowed: true });
  });

  it('given a denial that is not a cool-down, when it is returned, then it carries NO `until` key at all', () => {
    const decision = decide(principal(), PRICE);
    expect(decision.allowed).toBe(false);
    expect(Object.hasOwn(decision, 'until')).toBe(false);
  });

  it('given the STAFF roles, when a mutation is evaluated, then the decision is identical to OWNER — role is carried, never branched on (§13.7)', () => {
    for (const role of ['OWNER', 'STAFF_EDITOR', 'STAFF_FULFILMENT', 'STAFF_SUPPORT'] as const) {
      expect(decide(principal({ role }), PLAIN_MUTATION)).toEqual({ allowed: true });
    }
  });
});
