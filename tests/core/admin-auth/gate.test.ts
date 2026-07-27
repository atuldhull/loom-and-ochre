import { describe, expect, it } from 'vitest';

import { parseAllowlist } from '../../../packages/core/src/admin-auth/allowlist';
import {
  evaluateAdminGate,
  type AdminGateResult,
} from '../../../packages/core/src/admin-auth/gate';

/**
 * Phase 30b acceptance criterion 4 — the full truth table of D5's TWO INDEPENDENT GATES
 * (`SEC-210`, GATE-09).
 */
const OWNER_SUB = '104729384756102938475';
const STRANGER_SUB = '999999999999999999999';
const ADMIN_USER_ID = '0192f3c1-6f7a-7b2c-9d3e-4f5a6b7c8d9e';

const allowlist = parseAllowlist(OWNER_SUB);
const activeRow = { id: ADMIN_USER_ID, isActive: true };
const inactiveRow = { id: ADMIN_USER_ID, isActive: false };

describe('evaluateAdminGate — the truth table', () => {
  it('given an allowlisted sub with an ACTIVE AdminUser, then ALLOW with the admin user id', () => {
    expect(evaluateAdminGate({ sub: OWNER_SUB, allowlist, adminUser: activeRow })).toEqual({
      outcome: 'ALLOW',
      adminUserId: ADMIN_USER_ID,
    });
  });

  it('given an allowlisted sub with NO AdminUser row, then DENY NO_ADMIN_USER', () => {
    expect(evaluateAdminGate({ sub: OWNER_SUB, allowlist, adminUser: null })).toEqual({
      outcome: 'DENY',
      reason: 'NO_ADMIN_USER',
    });
  });

  it('given an allowlisted sub with an INACTIVE AdminUser, then DENY INACTIVE_ADMIN_USER', () => {
    expect(evaluateAdminGate({ sub: OWNER_SUB, allowlist, adminUser: inactiveRow })).toEqual({
      outcome: 'DENY',
      reason: 'INACTIVE_ADMIN_USER',
    });
  });

  it('given a NOT-allowlisted sub with an active AdminUser row, then DENY NOT_ALLOWLISTED', () => {
    expect(evaluateAdminGate({ sub: STRANGER_SUB, allowlist, adminUser: activeRow })).toEqual({
      outcome: 'DENY',
      reason: 'NOT_ALLOWLISTED',
    });
  });

  it('given neither gate satisfied, then DENY NOT_ALLOWLISTED', () => {
    expect(evaluateAdminGate({ sub: STRANGER_SUB, allowlist, adminUser: null })).toEqual({
      outcome: 'DENY',
      reason: 'NOT_ALLOWLISTED',
    });
  });
});

describe('the two gates are INDEPENDENT (D5)', () => {
  it('given the row stays active, when the sub leaves the allowlist, then access is revoked on the next call', () => {
    const before = evaluateAdminGate({ sub: OWNER_SUB, allowlist, adminUser: activeRow });
    const after = evaluateAdminGate({
      sub: OWNER_SUB,
      allowlist: parseAllowlist(STRANGER_SUB),
      adminUser: activeRow,
    });
    expect(before.outcome).toBe('ALLOW');
    expect(after.outcome).toBe('DENY');
  });

  it('given the sub stays allowlisted, when isActive flips to false, then access is revoked on the next call', () => {
    const before = evaluateAdminGate({ sub: OWNER_SUB, allowlist, adminUser: activeRow });
    const after = evaluateAdminGate({ sub: OWNER_SUB, allowlist, adminUser: inactiveRow });
    expect(before.outcome).toBe('ALLOW');
    expect(after.outcome).toBe('DENY');
  });
});

describe('every DENY gives the caller the same response to make (SEC-204 / SEC-236)', () => {
  /**
   * The `reason` exists for the AuditLog. It must never become an oracle: a caller that could
   * branch its RESPONSE on it would tell a prober "you are not on the list" apart from "your
   * account is off" apart from "there is no such origin". This spec states that contract in the
   * only way a type can be tested — every DENY is shaped identically, so `outcome` is the only
   * thing a response can legally read.
   */
  const denials: AdminGateResult[] = [
    evaluateAdminGate({ sub: STRANGER_SUB, allowlist, adminUser: null }),
    evaluateAdminGate({ sub: OWNER_SUB, allowlist, adminUser: null }),
    evaluateAdminGate({ sub: OWNER_SUB, allowlist, adminUser: inactiveRow }),
  ];

  it('given all three DENY results, then each carries exactly the same key set and outcome', () => {
    for (const denial of denials) {
      expect(denial.outcome).toBe('DENY');
      expect(Object.keys(denial).sort()).toEqual(['outcome', 'reason']);
    }
  });

  it('given all three DENY results, then none carries an adminUserId', () => {
    for (const denial of denials) {
      expect(denial).not.toHaveProperty('adminUserId');
    }
  });

  it('given the three reasons, then they are distinct — the audit log can still tell them apart', () => {
    const reasons = denials.map((denial) => (denial.outcome === 'DENY' ? denial.reason : 'ALLOW'));
    expect(new Set(reasons).size).toBe(3);
  });
});
