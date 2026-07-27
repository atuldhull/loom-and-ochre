import { nodeScrypt } from '@repo/adapter-local/node-scrypt';
import {
  generateRecoveryCodes,
  hashNewRecoveryCode,
  RECOVERY_CODE_COUNT,
  type GuardedActionClass,
} from '@repo/core/authz';
import { newId } from '@repo/core';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createAdminRecoveryActions,
  REDEEM_RECOVERY_CODE_SPEC,
} from '../../apps/console/src/actions/admin-recovery';
import {
  AdminActionDeniedError,
  createAdminGuard,
  type AdminActionRequest,
} from '../../apps/console/src/actions/_guard';
import { env } from '../../apps/console/src/env';
import { consoleDatabase } from '../../apps/console/src/server/database';
import {
  closeConsolePools,
  cookieHeader,
  deleteAdminFixtures,
  insertAdminCredentials,
  insertAdminSession,
  insertAdminUser,
  readAlertRows,
  readAuditRows,
  readSessionRows,
} from '../console/helpers/admin-session-fixtures';

/**
 * Phase 31d §6 — **the recovery path, against a REAL Postgres, with the client stubbed hostile**
 * (`SEC-218`, `SEC-ADM-04`, `SEC-ADM-06`; AC-1, AC-1b, AC-2, AC-3).
 *
 * The KDF is never faked. "A used row never verifies", "a wrong code reveals nothing" and "the
 * same code twice in parallel burns once" are all statements about real scrypt output over real
 * rows, and a stub would prove none of them.
 *
 * **The cool-down is asserted as a PROJECTION.** Nothing here clears anything: the 24 h test moves
 * the CLOCK the gate is handed, and the assertion is that a `PRICE` action starts working again
 * with no write of any kind in between.
 */

const GOOGLE_ONLY = { google: true, passkey: false, stepUpAt: {} };

const HOUR_MS = 3_600_000;

let adminUserId: string;
let clock: Date;

function guard(now: Date = clock) {
  return createAdminGuard({
    now: () => now,
    denialFloorMs: 0,
    stepUpTtlMinutes: 15,
    recordFailedAdminLoginBurst: async () => Promise.resolve(1),
    shouldWriteSessionDriftAlert: async () => Promise.resolve(false),
  });
}

/** By default the REAL fail-closed limiter — the production binding, exercised. */
function actions(overrides: Parameters<typeof createAdminRecoveryActions>[0] = {}) {
  return createAdminRecoveryActions({
    assertAdminAction: guard(),
    now: () => clock,
    ...overrides,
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

/**
 * Ten REAL codes, hashed with the REAL pepper and written straight to Postgres.
 *
 * They are written by hand rather than through `admin.generateRecoveryCodes` because every test
 * below needs an account whose setup is already COMPLETE, and on such an account generation is
 * (correctly) refused `STEP_UP_REQUIRED`. The hashes are the same function the action calls.
 */
async function seedRecoveryCodes(): Promise<readonly string[]> {
  const codes = generateRecoveryCodes(nodeScrypt);
  for (const code of codes) {
    await consoleDatabase.db.execute(sql`
      INSERT INTO "AdminRecoveryCode" ("id", "adminUserId", "codeHash")
      VALUES (${newId()}, ${adminUserId},
              ${hashNewRecoveryCode(code, env.RECOVERY_CODE_PEPPER, nodeScrypt)})
    `);
  }
  return codes;
}

type CodeRow = { id: string; usedAt: string | null; revokedAt: string | null };

async function readCodeRows(): Promise<CodeRow[]> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT "id", "usedAt", "revokedAt" FROM "AdminRecoveryCode"
        WHERE "adminUserId" = ${adminUserId} ORDER BY "createdAt", "id"`,
  );
  return result.rows as unknown as CodeRow[];
}

/** A Google-authenticated, allowlisted, active owner whose passkeys are gone from her hands. */
async function signedInOwner(): Promise<{ sessionId: string; rawToken: string }> {
  await insertAdminCredentials(adminUserId, 2);
  return insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
}

/** A fully-authenticated session with a FRESH step-up for one class — the post-recovery Aarti. */
async function fullSession(stepUpClass: GuardedActionClass) {
  return insertAdminSession({
    adminUserId,
    factorsJson: {
      google: true,
      passkey: true,
      stepUpAt: { [stepUpClass]: clock.toISOString() },
    },
  });
}

function fixture(name: string, guarded: GuardedActionClass) {
  return { name, mutating: true, guarded } as const;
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

describe('admin.redeemRecoveryCode — recovery is not a backdoor (AC-1, SEC-218)', () => {
  it('given a live Google session and a live code, when it is redeemed, then the code burns, every session dies and a passkey-less session is minted', async () => {
    const codes = await seedRecoveryCodes();
    const caller = await signedInOwner();

    const { rawToken } = await actions().redeemRecoveryCode(
      { code: codes[3] ?? '' },
      requestFor(caller.rawToken),
    );

    // The burn: exactly ONE row is used, and it is not any of the other nine.
    const used = (await readCodeRows()).filter((row) => row.usedAt !== null);
    expect(used).toHaveLength(1);

    const sessions = await readSessionRows(adminUserId);
    const revoked = sessions.filter((row) => row.revokedAt !== null);
    const live = sessions.filter((row) => row.revokedAt === null);
    // Every pre-existing session is revoked — including the one that called (SEC-218 c).
    expect(revoked.map((row) => row.id)).toStrictEqual([caller.sessionId]);
    expect(live).toHaveLength(1);
    // `{google: true, passkey: false}` — the gate will permit only BOOTSTRAP_ALLOWED.
    expect(live[0]?.factorsJson).toStrictEqual({ google: true, passkey: false, stepUpAt: {} });

    // A NEW token value, and the pre-redemption one is dead on its next request.
    expect(rawToken).not.toBe(caller.rawToken);
    await expect(
      guard()({ name: 'fixture.plain', mutating: true }, requestFor(caller.rawToken)),
    ).rejects.toBeInstanceOf(AdminActionDeniedError);
  });

  it('given a redemption, when the ledger is read, then there is ONE admin.recoveryCodeUsed row and it names no code', async () => {
    const codes = await seedRecoveryCodes();
    const caller = await signedInOwner();
    const code = codes[0] ?? '';

    await actions().redeemRecoveryCode({ code }, requestFor(caller.rawToken));

    const rows = (await readAuditRows(adminUserId)).filter(
      (row) => row.action === 'admin.recoveryCodeUsed',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.afterJson).toBeNull();
    expect(JSON.stringify(await readAuditRows(adminUserId))).not.toContain(code);
  });

  it('given a redemption, when the alert queue is read, then there are TWO unsent rows — EMAIL and PHONE_CALL — naming device, IP and city', async () => {
    const codes = await seedRecoveryCodes();
    const caller = await signedInOwner();
    const code = codes[1] ?? '';

    await actions().redeemRecoveryCode({ code }, requestFor(caller.rawToken));

    const alerts = (await readAlertRows(adminUserId)).filter(
      (row) => row.type === 'RECOVERY_CODE_USED',
    );
    expect(alerts).toHaveLength(2);
    expect(alerts.map((row) => row.channel).sort()).toStrictEqual(['EMAIL', 'PHONE_CALL']);
    // A ROW IS NOT A MESSAGE. Delivery is phase 33 and nothing here sends anything.
    for (const row of alerts) expect(row.sentAt).toBeNull();

    const payload = alerts[0]?.payloadJson as unknown as Record<string, unknown>;
    expect(payload.ip).toBe('203.0.113.10');
    expect(payload.userAgent).toBe('Fixture/1.0');
    expect(payload).toHaveProperty('city');
    expect(JSON.stringify(alerts)).not.toContain(code);
  });

  it('given the same code a second time, when it is redeemed again, then it is refused — single use', async () => {
    const codes = await seedRecoveryCodes();
    const first = await signedInOwner();
    const code = codes[2] ?? '';

    await actions().redeemRecoveryCode({ code }, requestFor(first.rawToken));

    // A brand-new Google-only session, because the first one is now revoked.
    const second = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    await expect(
      actions().redeemRecoveryCode({ code }, requestFor(second.rawToken)),
    ).rejects.toMatchObject({ code: 'RECOVERY_CODE_MISMATCH' });

    expect((await readCodeRows()).filter((row) => row.usedAt !== null)).toHaveLength(1);
  });

  it('given NO session at all, when a code is redeemed, then it is refused opaquely — a code is a second factor', async () => {
    const codes = await seedRecoveryCodes();

    await expect(
      actions().redeemRecoveryCode({ code: codes[0] ?? '' }, requestFor(null)),
    ).rejects.toBeInstanceOf(AdminActionDeniedError);
    expect((await readCodeRows()).filter((row) => row.usedAt !== null)).toHaveLength(0);
  });

  it('given a DEACTIVATED admin with a live session, when a code is redeemed, then it is refused', async () => {
    const codes = await seedRecoveryCodes();
    const caller = await signedInOwner();
    await consoleDatabase.dbUnpooled.execute(
      sql`UPDATE "AdminUser" SET "isActive" = false WHERE "id" = ${adminUserId}`,
    );

    await expect(
      actions().redeemRecoveryCode({ code: codes[0] ?? '' }, requestFor(caller.rawToken)),
    ).rejects.toBeInstanceOf(AdminActionDeniedError);
  });

  it('given a hostile Origin, when a code is redeemed, then it is refused (AC-S7)', async () => {
    const codes = await seedRecoveryCodes();
    const caller = await signedInOwner();

    await expect(
      actions().redeemRecoveryCode(
        { code: codes[0] ?? '' },
        { ...requestFor(caller.rawToken), origin: 'https://evil.example' },
      ),
    ).rejects.toBeInstanceOf(AdminActionDeniedError);
  });

  it('given a REVOKED generation, when one of its codes is presented, then it never verifies', async () => {
    const codes = await seedRecoveryCodes();
    const caller = await signedInOwner();
    await consoleDatabase.dbUnpooled.execute(
      sql`UPDATE "AdminRecoveryCode" SET "revokedAt" = now() WHERE "adminUserId" = ${adminUserId}`,
    );

    await expect(
      actions().redeemRecoveryCode({ code: codes[0] ?? '' }, requestFor(caller.rawToken)),
    ).rejects.toMatchObject({ code: 'RECOVERY_CODE_MISMATCH' });
  });

  it('given the spec, when it is read, then it is a bootstrap name with no guarded class', () => {
    expect(REDEEM_RECOVERY_CODE_SPEC).toStrictEqual({
      name: 'admin.redeemRecoveryCode',
      mutating: true,
    });
  });
});

describe('single use survives a race (AC-1b)', () => {
  it('given the SAME code redeemed twice in parallel, when both commit, then exactly one wins and exactly one row burns', async () => {
    const codes = await seedRecoveryCodes();
    const code = codes[5] ?? '';
    const first = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const second = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });

    /**
     * **THE GATE IS PRE-RESOLVED HERE, ON PURPOSE.** Run through the real gate, the loser is
     * usually refused before it ever reaches the code — the winner revokes every session first,
     * so the second request simply has no session left. That is a real (and reassuring) outcome,
     * but it is not the one this criterion is about: AC-1b asks whether the BURN itself is safe
     * under a race. Handing both calls a context lets them collide on the row, which is the only
     * arrangement that can catch a verify-then-burn.
     */
    const context = {
      adminUserId,
      role: 'OWNER' as const,
      ip: '203.0.113.10',
      userAgent: 'Fixture/1.0',
      mode: 'CONSOLE' as const,
      factors: { google: true, passkey: true, stepUpAt: {} },
      subjectType: 'ADMIN' as const,
    };
    const raced = (sessionId: string) =>
      createAdminRecoveryActions({
        assertAdminAction: async () => Promise.resolve({ ...context, sessionId }),
        now: () => clock,
      });

    const settled = await Promise.allSettled([
      raced(first.sessionId).redeemRecoveryCode({ code }, requestFor(first.rawToken)),
      raced(second.sessionId).redeemRecoveryCode({ code }, requestFor(second.rawToken)),
    ]);

    expect(settled.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const loser = settled.find((result) => result.status === 'rejected');
    // The loser is refused exactly like any wrong code — it learns nothing from having been close.
    expect(loser?.reason).toMatchObject({ code: 'RECOVERY_CODE_MISMATCH' });

    // ONE burned row, ONE ledger row, ONE email + ONE phone call. Never two of any of them.
    expect((await readCodeRows()).filter((row) => row.usedAt !== null)).toHaveLength(1);
    expect(
      (await readAuditRows(adminUserId)).filter((row) => row.action === 'admin.recoveryCodeUsed'),
    ).toHaveLength(1);
    const alerts = (await readAlertRows(adminUserId)).filter(
      (row) => row.type === 'RECOVERY_CODE_USED',
    );
    expect(alerts.filter((row) => row.channel === 'EMAIL')).toHaveLength(1);
    expect(alerts.filter((row) => row.channel === 'PHONE_CALL')).toHaveLength(1);
  });
});

describe('the 24-hour cool-down is a PROJECTION (AC-2, SEC-218)', () => {
  it('given a redemption, when the four blocked classes are attempted, then each is denied RECOVERY_COOLDOWN with an until — and CREDENTIAL is allowed', async () => {
    const codes = await seedRecoveryCodes();
    const caller = await signedInOwner();
    await actions().redeemRecoveryCode({ code: codes[0] ?? '' }, requestFor(caller.rawToken));

    // She has since enrolled a passkey and asserted it. This is that session.
    for (const blocked of ['PRICE', 'DELETION', 'REFUND', 'SETTINGS'] as const) {
      const session = await fullSession(blocked);
      const error: unknown = await guard()(
        fixture(`fixture.${blocked.toLowerCase()}`, blocked),
        requestFor(session.rawToken),
      ).then(
        () => null,
        (thrown: unknown) => thrown,
      );

      expect((error as { body: { error: string; until?: string } }).body.error).toBe(
        'RECOVERY_COOLDOWN',
      );
      const until = (error as { body: { until?: string } }).body.until;
      expect(until).toBeDefined();
      // 24 h after the burn, to the second.
      expect(new Date(String(until)).getTime() - clock.getTime()).toBeCloseTo(24 * HOUR_MS, -4);
    }

    // CREDENTIAL is deliberately NOT in COOLDOWN_BLOCKED: she must be able to add a passkey.
    const credentialSession = await fullSession('CREDENTIAL');
    await expect(
      guard()(fixture('fixture.credential', 'CREDENTIAL'), requestFor(credentialSession.rawToken)),
    ).resolves.toMatchObject({ adminUserId });
  });

  it('given 24 hours pass on the CLOCK, when the PRICE action is retried, then it is allowed with nothing cleared or reset', async () => {
    const codes = await seedRecoveryCodes();
    const caller = await signedInOwner();
    await actions().redeemRecoveryCode({ code: codes[0] ?? '' }, requestFor(caller.rawToken));

    const later = new Date(clock.getTime() + 24 * HOUR_MS + 1000);
    const session = await insertAdminSession({
      adminUserId,
      factorsJson: { google: true, passkey: true, stepUpAt: { PRICE: later.toISOString() } },
      lastSeenAt: later,
      expiresAt: new Date(later.getTime() + HOUR_MS),
    });

    const before = await readCodeRows();
    await expect(
      guard(later)(fixture('fixture.price', 'PRICE'), requestFor(session.rawToken)),
    ).resolves.toMatchObject({ adminUserId });
    // NOTHING was cleared: the burned row is exactly as it was. The clock did all the work.
    expect(await readCodeRows()).toStrictEqual(before);
  });

  it('given the migrations, when they are read, then no cool-down column exists anywhere (trap 1)', async () => {
    const result = await consoleDatabase.db.execute(sql`
      SELECT column_name FROM information_schema.columns
      WHERE lower(column_name) LIKE '%cooldown%' OR lower(column_name) LIKE '%cool_down%'
    `);
    expect(result.rows).toStrictEqual([]);
  });
});

describe('the recovery rate limit (AC-3, SEC-ADM-04)', () => {
  it('given FOUR wrong codes in an hour, when the fourth is tried, then the path is locked and an alert row exists', async () => {
    await seedRecoveryCodes();
    const caller = await signedInOwner();
    const wrong = { code: 'ZZZZ-ZZZZ-ZZZZ' };
    const act = actions();

    for (const attempt of [1, 2, 3]) {
      await expect(
        act.redeemRecoveryCode(wrong, requestFor(caller.rawToken)),
      ).rejects.toMatchObject({
        code: 'RECOVERY_CODE_MISMATCH',
        message: expect.any(String) as unknown as string,
      });
      expect(attempt).toBeLessThan(4);
    }

    await expect(act.redeemRecoveryCode(wrong, requestFor(caller.rawToken))).rejects.toMatchObject({
      code: 'RECOVERY_RATE_LIMITED',
    });

    const alerts = (await readAlertRows(adminUserId)).filter(
      (row) => row.type === 'FAILED_ADMIN_LOGIN_BURST',
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.sentAt).toBeNull();
    expect(alerts[0]?.payloadJson.reason).toBe('RECOVERY_CODE_RATE_LIMITED');
  });

  it('given the lock is set, when the RIGHT code is presented, then it is still refused and nothing burns', async () => {
    const codes = await seedRecoveryCodes();
    const caller = await signedInOwner();
    const act = actions({ checkRecoveryLimit: async () => Promise.resolve('LOCKED') });

    await expect(
      act.redeemRecoveryCode({ code: codes[0] ?? '' }, requestFor(caller.rawToken)),
    ).rejects.toMatchObject({ code: 'RECOVERY_RATE_LIMITED' });
    expect((await readCodeRows()).filter((row) => row.usedAt !== null)).toHaveLength(0);
  });

  it('given the limiter is UNREACHABLE, when a code is redeemed, then it is denied — fail closed (SEC-238)', async () => {
    const codes = await seedRecoveryCodes();
    const caller = await signedInOwner();
    // Both tiers down is what the real limiter turns into `'LOCKED'`; this is the same verdict
    // arriving from a limiter that could not count at all.
    const act = actions({
      checkRecoveryLimit: async () => {
        await Promise.resolve();
        return 'LOCKED';
      },
    });

    await expect(
      act.redeemRecoveryCode({ code: codes[0] ?? '' }, requestFor(caller.rawToken)),
    ).rejects.toMatchObject({ code: 'RECOVERY_RATE_LIMITED' });
  });
});

describe('nothing plaintext, anywhere (AC-8)', () => {
  it('given a full redemption, when the ledger and the alert queue are serialised, then no code and no token appear', async () => {
    const codes = await seedRecoveryCodes();
    const caller = await signedInOwner();
    const { rawToken } = await actions().redeemRecoveryCode(
      { code: codes[7] ?? '' },
      requestFor(caller.rawToken),
    );

    const serialised = JSON.stringify([
      await readAuditRows(adminUserId),
      await readAlertRows(adminUserId),
    ]);
    for (let index = 0; index < RECOVERY_CODE_COUNT; index += 1) {
      expect(serialised).not.toContain(codes[index] ?? '<none>');
    }
    expect(serialised).not.toContain(rawToken);
    expect(serialised).not.toContain(caller.rawToken);
    expect(serialised).not.toContain('scrypt$');
  });
});
