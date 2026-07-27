import type { GuardedActionClass } from '@repo/core/authz';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createAdminAuthActions,
  REVOKE_CREDENTIAL_SPEC,
} from '../../apps/console/src/actions/admin-auth';
import {
  createAdminRecoveryActions,
  GENERATE_RECOVERY_CODES_SPEC,
} from '../../apps/console/src/actions/admin-recovery';
import {
  AdminActionDeniedError,
  createAdminGuard,
  type AdminActionRequest,
} from '../../apps/console/src/actions/_guard';
import { LAST_PASSKEY_COPY } from '../../apps/console/src/app/console-copy';
import { env } from '../../apps/console/src/env';
import { consoleDatabase } from '../../apps/console/src/server/database';
import {
  closeConsolePools,
  cookieHeader,
  deleteAdminFixtures,
  insertAdminCredentials,
  insertAdminSession,
  insertAdminUser,
  readAuditRows,
} from '../console/helpers/admin-session-fixtures';

/**
 * Phase 31d §6 — **`admin.revokeCredential`, and the step-up that guards §25.9** (AC-02.4,
 * `SEC-ADM-16`, `SEC-ADM-17`, `SEC-231`; AC-4, AC-2b).
 *
 * **The client is stubbed hostile throughout.** Every call below goes straight at the action with
 * no page, no button and no step-up prompt — which is exactly what `curl` at the endpoint looks
 * like. If the refusal only held when the UI cooperated, none of these would pass.
 */

const MINUTE_MS = 60_000;
const STEP_UP_TTL_MINUTES = 15;

let adminUserId: string;
let clock: Date;

function guard() {
  return createAdminGuard({
    now: () => clock,
    denialFloorMs: 0,
    stepUpTtlMinutes: STEP_UP_TTL_MINUTES,
    recordFailedAdminLoginBurst: async () => Promise.resolve(1),
    shouldWriteSessionDriftAlert: async () => Promise.resolve(false),
  });
}

function authActions(overrides: Parameters<typeof createAdminAuthActions>[0] = {}) {
  return createAdminAuthActions({ assertAdminAction: guard(), now: () => clock, ...overrides });
}

function recoveryActions() {
  return createAdminRecoveryActions({ assertAdminAction: guard(), now: () => clock });
}

function requestFor(rawToken: string): AdminActionRequest {
  return {
    origin: env.ADMIN_ORIGIN,
    cookieHeader: cookieHeader(rawToken),
    ip: '203.0.113.10',
    userAgent: 'Fixture/1.0',
  };
}

/** A fully-authenticated, setup-complete session carrying whatever step-up the test needs. */
async function sessionWithStepUp(entries: Partial<Record<GuardedActionClass, Date>>) {
  const stepUpAt: Record<string, string> = {};
  for (const [actionClass, at] of Object.entries(entries)) stepUpAt[actionClass] = at.toISOString();
  return insertAdminSession({
    adminUserId,
    factorsJson: { google: true, passkey: true, stepUpAt },
  });
}

async function liveCredentialIds(): Promise<string[]> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT "id" FROM "AdminCredential"
        WHERE "adminUserId" = ${adminUserId} AND "revokedAt" IS NULL
        ORDER BY "createdAt", "id"`,
  );
  return (result.rows as { id: string }[]).map((row) => row.id);
}

afterAll(async () => {
  await closeConsolePools();
});

beforeEach(async () => {
  clock = new Date();
  adminUserId = await insertAdminUser({ isActive: true, recoveryCodesAcknowledged: true });
});

afterEach(async () => {
  await deleteAdminFixtures(adminUserId);
});

describe('admin.revokeCredential (AC-4, AC-02.4)', () => {
  it('given TWO passkeys and a fresh CREDENTIAL step-up, when one is revoked, then it is revoked and ONE ledger row is written', async () => {
    await insertAdminCredentials(adminUserId, 2);
    const session = await sessionWithStepUp({ CREDENTIAL: clock });
    const [first] = await liveCredentialIds();

    await authActions().revokeCredential(
      { credentialId: first ?? '' },
      requestFor(session.rawToken),
    );

    expect(await liveCredentialIds()).toHaveLength(1);
    const rows = (await readAuditRows(adminUserId)).filter(
      (row) => row.action === 'admin.revokeCredential',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.entityType).toBe('AdminCredential');
    expect(rows[0]?.entityId).toBe(first);
  });

  /**
   * **AC-4, AND THE DOCUMENT CONFLICT UNDERNEATH IT (reported, not resolved).**
   *
   * `ADM-021` [MUST] walls every mutation while `passkeyCount < 2`, and 31a's kernel implements
   * that literally. `AC-02.3` [MUST] says the state after revoking one of two "blocks nothing".
   * The two cannot both be true, and 31d is forbidden from changing the kernel's decision logic —
   * so the wall stands and the Console re-enters setup until a second passkey exists.
   *
   * That makes the LAST-PASSKEY refusal reachable through the real gate only as the opaque denial
   * (below). The action's own rule is proven here with the gate pre-resolved, which is exactly the
   * hostile `curl` the criterion describes: no page, no button, no step-up prompt. The rule is
   * real, tested, and will bite unchanged the day the wall is relaxed.
   */
  it('given only ONE passkey left, when the endpoint is called directly, then the action itself refuses with the exact copy', async () => {
    await insertAdminCredentials(adminUserId, 1);
    const session = await sessionWithStepUp({ CREDENTIAL: clock });
    const [only] = await liveCredentialIds();

    const hostile = createAdminAuthActions({
      assertAdminAction: async () =>
        Promise.resolve({
          adminUserId,
          sessionId: session.sessionId,
          role: 'OWNER' as const,
          ip: '203.0.113.10',
          userAgent: 'Fixture/1.0',
          mode: 'CONSOLE' as const,
          factors: { google: true, passkey: true, stepUpAt: {} },
          subjectType: 'ADMIN' as const,
        }),
      now: () => clock,
    });

    await expect(
      hostile.revokeCredential({ credentialId: only ?? '' }, requestFor(session.rawToken)),
    ).rejects.toMatchObject({ code: 'LAST_PASSKEY' });

    // The sentence AC-02.4 prints, held in ONE place and mapped from that one code.
    expect(LAST_PASSKEY_COPY).toBe('You cannot remove your last passkey. Add another one first.');
    expect(await liveCredentialIds()).toHaveLength(1);
  });

  it('given one of two is revoked, when the last is attempted through the REAL gate, then ADM-021 refuses it first', async () => {
    await insertAdminCredentials(adminUserId, 2);
    const session = await sessionWithStepUp({ CREDENTIAL: clock });
    const [first, second] = await liveCredentialIds();

    const act = authActions();
    await act.revokeCredential({ credentialId: first ?? '' }, requestFor(session.rawToken));

    // `passkeyCount` is now 1, so the gate's step 4 walls every mutation (`SETUP_INCOMPLETE`) and
    // the caller gets the one opaque denial. Either way the last passkey survives.
    await expect(
      act.revokeCredential({ credentialId: second ?? '' }, requestFor(session.rawToken)),
    ).rejects.toBeInstanceOf(AdminActionDeniedError);
    expect(await liveCredentialIds()).toStrictEqual([second]);
  });

  it('given a credential belonging to somebody else, when it is revoked, then the answer is the opaque nothing', async () => {
    await insertAdminCredentials(adminUserId, 2);
    const stranger = await insertAdminUser({ isActive: true, recoveryCodesAcknowledged: true });
    await insertAdminCredentials(stranger, 2);
    const session = await sessionWithStepUp({ CREDENTIAL: clock });
    const theirs = (
      await consoleDatabase.db.execute(
        sql`SELECT "id" FROM "AdminCredential" WHERE "adminUserId" = ${stranger} LIMIT 1`,
      )
    ).rows[0] as { id: string };

    await expect(
      authActions().revokeCredential({ credentialId: theirs.id }, requestFor(session.rawToken)),
    ).rejects.toBeInstanceOf(AdminActionDeniedError);

    await deleteAdminFixtures(stranger);
  });

  it('given a failing ledger, when a credential is revoked, then the revocation rolls back with it (DM-05)', async () => {
    await insertAdminCredentials(adminUserId, 2);
    const session = await sessionWithStepUp({ CREDENTIAL: clock });
    const [first] = await liveCredentialIds();

    const failing = authActions({
      auditWriter: () => ({
        writeAuthEvent: async (): Promise<void> => {
          await Promise.resolve();
          throw new Error('ledger unavailable');
        },
      }),
    });

    await expect(
      failing.revokeCredential({ credentialId: first ?? '' }, requestFor(session.rawToken)),
    ).rejects.toThrow('ledger unavailable');
    expect(await liveCredentialIds()).toHaveLength(2);
  });

  it('given the spec, when it is read, then it is guarded CREDENTIAL unconditionally', () => {
    expect(REVOKE_CREDENTIAL_SPEC).toStrictEqual({
      name: 'admin.revokeCredential',
      mutating: true,
      guarded: 'CREDENTIAL',
    });
    expect(GENERATE_RECOVERY_CODES_SPEC.guarded).toBe('CREDENTIAL');
  });
});

describe('step-up guards the credential surface once setup is done (AC-2b, SEC-231)', () => {
  it('given NO step-up at all, when either credential action is called, then both are denied STEP_UP_REQUIRED', async () => {
    await insertAdminCredentials(adminUserId, 2);
    const session = await sessionWithStepUp({});
    const [first] = await liveCredentialIds();

    await expect(
      authActions().revokeCredential({ credentialId: first ?? '' }, requestFor(session.rawToken)),
    ).rejects.toMatchObject({ code: 'STEP_UP_REQUIRED' });
    await expect(
      recoveryActions().generateRecoveryCodes(requestFor(session.rawToken)),
    ).rejects.toMatchObject({ code: 'STEP_UP_REQUIRED' });

    expect(await liveCredentialIds()).toHaveLength(2);
  });

  it('given a fresh PRICE step-up, when either credential action is called, then it does NOT satisfy them (SEC-ADM-07)', async () => {
    await insertAdminCredentials(adminUserId, 2);
    const session = await sessionWithStepUp({ PRICE: clock });
    const [first] = await liveCredentialIds();

    await expect(
      authActions().revokeCredential({ credentialId: first ?? '' }, requestFor(session.rawToken)),
    ).rejects.toMatchObject({ code: 'STEP_UP_REQUIRED' });
    await expect(
      recoveryActions().generateRecoveryCodes(requestFor(session.rawToken)),
    ).rejects.toMatchObject({ code: 'STEP_UP_REQUIRED' });
  });

  it('given a CREDENTIAL step-up 15:01 old, when either credential action is called, then it no longer satisfies them (SEC-231)', async () => {
    await insertAdminCredentials(adminUserId, 2);
    const stale = new Date(clock.getTime() - (STEP_UP_TTL_MINUTES * MINUTE_MS + 1000));
    const session = await sessionWithStepUp({ CREDENTIAL: stale });
    const [first] = await liveCredentialIds();

    await expect(
      authActions().revokeCredential({ credentialId: first ?? '' }, requestFor(session.rawToken)),
    ).rejects.toMatchObject({ code: 'STEP_UP_REQUIRED' });
    await expect(
      recoveryActions().generateRecoveryCodes(requestFor(session.rawToken)),
    ).rejects.toMatchObject({ code: 'STEP_UP_REQUIRED' });
  });

  it('given a CREDENTIAL step-up 14:59 old, when generation is called, then it runs', async () => {
    await insertAdminCredentials(adminUserId, 2);
    const almost = new Date(clock.getTime() - (STEP_UP_TTL_MINUTES * MINUTE_MS - 1000));
    const session = await sessionWithStepUp({ CREDENTIAL: almost });

    await expect(
      recoveryActions().generateRecoveryCodes(requestFor(session.rawToken)),
    ).resolves.toMatchObject({ codes: expect.any(Array) as unknown as string[] });
  });
});
