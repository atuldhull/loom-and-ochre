import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createAdminSessionAuditWriter } from '../../apps/console/src/server/audit';

import {
  createAdminSessionActions,
  SESSION_REVOKE_ALL_SPEC,
  SESSION_REVOKE_SPEC,
  SESSION_SIGN_OUT_SPEC,
} from '../../apps/console/src/actions/admin-session';
import {
  AdminActionDeniedError,
  createAdminGuard,
  OPAQUE_DENIAL_CODE,
  type AdminActionRequest,
} from '../../apps/console/src/actions/_guard';
import { env } from '../../apps/console/src/env';

import {
  closeConsolePools,
  cookieHeader,
  deleteAdminFixtures,
  insertAdminCredentials,
  insertAdminSession,
  insertAdminUser,
  readAuditRows,
  readSessionRows,
} from './helpers/admin-session-fixtures';

/**
 * Phase 31b §6 — `session.revoke`, `session.revokeAll`, `session.signOut`, against a REAL
 * Postgres.
 *
 * The three things this file exists to prove, and none of them can be proven against a mock:
 * the ownership check is decided by a row and not by a claim; the `AuditLog` row is written in
 * the SAME transaction as the revocation; and when the audit write fails, the revocation goes
 * with it (canon §6 rule 8 — if the audit write fails, the mutation fails).
 */

/** The wall clock, for the same reason as `admin-gate.integration.test.ts` — see the note there. */
const NOW = new Date();
const GOOGLE_ONLY = { google: true, passkey: false, stepUpAt: {} };
const FULL_FACTORS = { google: true, passkey: true, stepUpAt: {} };

function guard() {
  return createAdminGuard({
    now: () => NOW,
    denialFloorMs: 0,
    recordFailedAdminLoginBurst: async () => Promise.resolve(1),
    shouldWriteSessionDriftAlert: async () => Promise.resolve(false),
  });
}

function requestFor(rawToken: string | null): AdminActionRequest {
  return {
    origin: env.ADMIN_ORIGIN,
    cookieHeader: rawToken === null ? null : cookieHeader(rawToken),
    ip: '203.0.113.10',
    userAgent: 'Fixture/1.0',
  };
}

function actions(overrides: Parameters<typeof createAdminSessionActions>[0] = {}) {
  return createAdminSessionActions({
    assertAdminAction: guard(),
    now: () => NOW,
    ...overrides,
  });
}

let adminUserId: string;

/**
 * A caller the gate will let through for `session.revoke` and `session.revokeAll`.
 *
 * **Google-only will NOT do**, and that is the gate working: neither name is in
 * `BOOTSTRAP_ALLOWED`, so a half-authenticated session is refused `NO_PASSKEY_FACTOR` before it
 * reaches a single line of this file's code. Only `session.signOut` is a bootstrap name — which
 * is exactly right, because a half-authenticated session must always be able to end itself.
 */
async function fullyAuthenticatedCaller(): Promise<{ sessionId: string; rawToken: string }> {
  // `recoveryCodesAcknowledgedAt` is set by `insertAdminUser` in `beforeEach`; two passkeys is
  // the other half of `ADM-021`'s setup wall.
  await insertAdminCredentials(adminUserId, 2);
  return insertAdminSession({ adminUserId, factorsJson: FULL_FACTORS });
}

afterAll(async () => {
  await closeConsolePools();
});

describe('the three session actions (§2.4, FR-ADMIN-031)', () => {
  beforeEach(async () => {
    adminUserId = await insertAdminUser({ isActive: true, recoveryCodesAcknowledged: true });
  });

  afterEach(async () => {
    await deleteAdminFixtures(adminUserId);
  });

  it('given a session of her own, when session.revoke names it, then it is revoked and ONE ledger row is written', async () => {
    const caller = await fullyAuthenticatedCaller();
    const other = await insertAdminSession({
      adminUserId,
      factorsJson: GOOGLE_ONLY,
      userAgent: 'Phone/9',
    });

    await actions().revoke(other.sessionId, requestFor(caller.rawToken));

    const rows = await readSessionRows(adminUserId);
    expect(rows.find((row) => row.id === other.sessionId)?.revokedAt).not.toBeNull();
    // The caller's own session is untouched — she revoked one device, not all of them.
    expect(rows.find((row) => row.id === caller.sessionId)?.revokedAt).toBeNull();

    const audit = await readAuditRows(adminUserId);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: 'session.revoke',
      actorId: adminUserId,
      entityType: 'Session',
      entityId: other.sessionId,
    });
  });

  it('given another AdminUser’s session, when session.revoke names it, then it is refused opaquely and nothing moves', async () => {
    const otherAdminId = await insertAdminUser({ isActive: true });
    try {
      const caller = await fullyAuthenticatedCaller();
      const victim = await insertAdminSession({
        adminUserId: otherAdminId,
        factorsJson: GOOGLE_ONLY,
      });

      await expect(
        actions().revoke(victim.sessionId, requestFor(caller.rawToken)),
      ).rejects.toBeInstanceOf(AdminActionDeniedError);

      const victimRows = await readSessionRows(otherAdminId);
      expect(victimRows[0]?.revokedAt).toBeNull();
      // The refusal is the SAME opaque nothing every other refusal is (`SEC-228`) — it never
      // says "that session belongs to somebody else", which would confirm that it exists.
      const error: unknown = await actions()
        .revoke(victim.sessionId, requestFor(caller.rawToken))
        .then(
          () => null,
          (thrown: unknown) => thrown,
        );
      expect(error).toBeInstanceOf(AdminActionDeniedError);
      expect((error as AdminActionDeniedError).body).toStrictEqual({ error: OPAQUE_DENIAL_CODE });
      // A refused mutation writes no ledger row of its own: the GATE allowed this call, and the
      // ownership check is a business outcome, not a gate denial.
      expect(await readAuditRows(adminUserId)).toHaveLength(0);
    } finally {
      await deleteAdminFixtures(otherAdminId);
    }
  });

  it('given a session id that does not exist, when session.revoke names it, then it is refused', async () => {
    const caller = await fullyAuthenticatedCaller();
    await expect(
      actions().revoke('00000000-0000-0000-0000-000000000000', requestFor(caller.rawToken)),
    ).rejects.toBeInstanceOf(AdminActionDeniedError);
  });

  it('given three live sessions, when session.revokeAll runs, then every one of them dies, hers included (FR-ADMIN-031)', async () => {
    const caller = await fullyAuthenticatedCaller();
    await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY, userAgent: 'Phone/9' });
    await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY, userAgent: 'Tablet/3' });

    await actions().revokeAll(requestFor(caller.rawToken));

    const rows = await readSessionRows(adminUserId);
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.revokedAt !== null)).toBe(true);

    const audit = await readAuditRows(adminUserId);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: 'session.revokeAll',
      entityType: 'AdminUser',
      entityId: adminUserId,
    });
  });

  it('given a signed-in session, when session.signOut runs, then the row is revoked, the cookie is cleared and the next request is unauthenticated', async () => {
    const caller = await fullyAuthenticatedCaller();

    const result = await actions().signOut(requestFor(caller.rawToken));

    expect(result.clearCookieHeader).toContain('__Host-admin_session=;');
    expect(result.clearCookieHeader).toContain('Max-Age=0');
    expect(result.clearCookieHeader).not.toContain('Domain=');

    const rows = await readSessionRows(adminUserId);
    expect(rows[0]?.revokedAt).not.toBeNull();

    // The NEXT request from that device is unauthenticated — not at cookie expiry, now.
    await expect(actions().signOut(requestFor(caller.rawToken))).rejects.toBeInstanceOf(
      AdminActionDeniedError,
    );

    const audit = await readAuditRows(adminUserId);
    expect(audit).toHaveLength(1);
    expect(audit[0]?.action).toBe('session.signOut');
  });

  it('given a Google-only session, when it signs out, then the gate allows it because session.signOut is a bootstrap name', async () => {
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    await expect(actions().signOut(requestFor(caller.rawToken))).resolves.toBeDefined();
  });

  it('given a Google-only session, when it calls session.revokeAll, then the gate refuses it — that name is not a bootstrap name', async () => {
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    await expect(actions().revokeAll(requestFor(caller.rawToken))).rejects.toBeInstanceOf(
      AdminActionDeniedError,
    );
    expect((await readSessionRows(adminUserId)).every((row) => row.revokedAt === null)).toBe(true);
  });

  it('given no session at all, when any of the three is called, then the gate refuses every one (AC-S1)', async () => {
    // Nothing skips the gate — including the action that ends a session. All three specs are
    // mutations, and the gate is what DECIDES `session.signOut` is a bootstrap name.
    for (const spec of [SESSION_REVOKE_SPEC, SESSION_REVOKE_ALL_SPEC, SESSION_SIGN_OUT_SPEC]) {
      expect(spec.mutating).toBe(true);
      expect(spec.guarded).toBeUndefined();
    }

    const anonymous = requestFor(null);
    await expect(
      actions().revoke('00000000-0000-0000-0000-000000000000', anonymous),
    ).rejects.toBeInstanceOf(AdminActionDeniedError);
    await expect(actions().revokeAll(anonymous)).rejects.toBeInstanceOf(AdminActionDeniedError);
    await expect(actions().signOut(anonymous)).rejects.toBeInstanceOf(AdminActionDeniedError);
  });

  it.each([
    ['a hostile Origin', 'https://evil.example'],
    ['no Origin at all', null],
  ])(
    'given %s, when session.signOut is called, then it is refused (AC-S7)',
    async (_label, origin) => {
      const caller = await fullyAuthenticatedCaller();
      await expect(
        actions().signOut({ ...requestFor(caller.rawToken), origin }),
      ).rejects.toBeInstanceOf(AdminActionDeniedError);

      const rows = await readSessionRows(adminUserId);
      expect(rows[0]?.revokedAt).toBeNull();
    },
  );

  // ---- DM-05: the audit row is IN the transaction --------------------------------------------

  describe('if the audit write fails, the mutation fails (DM-05, canon §6 rule 8)', () => {
    /** An audit writer that always throws — the failure injected at exactly the right seam. */
    const failingWriter = () => ({
      writeSessionRevocation: async (): Promise<void> => {
        await Promise.resolve();
        throw new Error('ledger unavailable');
      },
    });

    it('given a failing ledger, when session.revoke runs, then the revocation rolls back', async () => {
      const caller = await fullyAuthenticatedCaller();
      const other = await insertAdminSession({
        adminUserId,
        factorsJson: GOOGLE_ONLY,
        userAgent: 'Phone/9',
      });

      await expect(
        actions({ auditWriter: failingWriter }).revoke(
          other.sessionId,
          requestFor(caller.rawToken),
        ),
      ).rejects.toThrow('ledger unavailable');

      const rows = await readSessionRows(adminUserId);
      expect(rows.every((row) => row.revokedAt === null)).toBe(true);
      expect(await readAuditRows(adminUserId)).toHaveLength(0);
    });

    it('given a failing ledger, when session.revokeAll runs, then no session is revoked', async () => {
      const caller = await fullyAuthenticatedCaller();
      await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY, userAgent: 'Phone/9' });

      await expect(
        actions({ auditWriter: failingWriter }).revokeAll(requestFor(caller.rawToken)),
      ).rejects.toThrow('ledger unavailable');

      const rows = await readSessionRows(adminUserId);
      expect(rows.every((row) => row.revokedAt === null)).toBe(true);
    });

    it('given a failing ledger, when session.signOut runs, then the session stays live', async () => {
      const caller = await fullyAuthenticatedCaller();

      await expect(
        actions({ auditWriter: failingWriter }).signOut(requestFor(caller.rawToken)),
      ).rejects.toThrow('ledger unavailable');

      const rows = await readSessionRows(adminUserId);
      expect(rows[0]?.revokedAt).toBeNull();
      // And the cookie was never cleared, because the sign-out never happened.
      expect(await readAuditRows(adminUserId)).toHaveLength(0);
    });

    it('given POSTGRES ITSELF refusing the audit INSERT, when session.signOut runs, then the revocation rolls back with it', async () => {
      const caller = await fullyAuthenticatedCaller();

      // NOT a stub that throws before touching the database. This runs the REAL writer, on the
      // REAL transaction, and hands it an `entityId` that is not a UUID — so the failure happens
      // inside Postgres, in the INSERT, after the UPDATE half has already revoked the row. If
      // the two statements were not in one transaction, the revocation would survive.
      await expect(
        actions({
          auditWriter: (executor) => {
            const real = createAdminSessionAuditWriter(executor);
            return {
              writeSessionRevocation: async (input) =>
                real.writeSessionRevocation({ ...input, entityId: 'not-a-uuid' }),
            };
          },
        }).signOut(requestFor(caller.rawToken)),
      ).rejects.toThrow();

      const rows = await readSessionRows(adminUserId);
      expect(rows[0]?.revokedAt).toBeNull();
      expect(await readAuditRows(adminUserId)).toHaveLength(0);
    });
  });
});
