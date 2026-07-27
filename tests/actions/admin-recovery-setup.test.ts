import { normalizeRecoveryCode, RECOVERY_CODE_COUNT } from '@repo/core/authz';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  ACKNOWLEDGE_RECOVERY_CODES_SPEC,
  createAdminRecoveryActions,
  GENERATE_RECOVERY_CODES_SPEC,
} from '../../apps/console/src/actions/admin-recovery';
import {
  AdminActionDeniedError,
  createAdminGuard,
  type AdminActionRequest,
} from '../../apps/console/src/actions/_guard';
import { env } from '../../apps/console/src/env';
import { createAdminAuthAuditWriter } from '../../apps/console/src/server/audit';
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
 * Phase 31c §6 — the ten recovery codes, against a REAL Postgres and the REAL scrypt adapter
 * (AC-02.2, AC-02.3, AC 1, AC 2, AC 2b).
 *
 * The KDF is never faked here. "The stored hash matches no plaintext code", "a typo verifies
 * nothing" and "the old ten stop working" are all statements about real scrypt output, and a
 * stub would prove none of them.
 */

const GOOGLE_ONLY = { google: true, passkey: false, stepUpAt: {} };
const SETUP_FACTORS = { google: true, passkey: true, stepUpAt: {} };

let adminUserId: string;
const clock = new Date();

function guard() {
  return createAdminGuard({
    now: () => clock,
    denialFloorMs: 0,
    stepUpTtlMinutes: 15,
    recordFailedAdminLoginBurst: async () => Promise.resolve(1),
    shouldWriteSessionDriftAlert: async () => Promise.resolve(false),
  });
}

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

type CodeRow = { id: string; codeHash: string; usedAt: string | null; revokedAt: string | null };

async function readCodeRows(): Promise<CodeRow[]> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT * FROM "AdminRecoveryCode" WHERE "adminUserId" = ${adminUserId}
        ORDER BY "createdAt", "id"`,
  );
  return result.rows as unknown as CodeRow[];
}

/** A caller mid-setup: one passkey, the factor lifted, the codes unacknowledged. */
async function setupCaller(): Promise<{ sessionId: string; rawToken: string }> {
  await insertAdminCredentials(adminUserId, 2);
  return insertAdminSession({ adminUserId, factorsJson: SETUP_FACTORS });
}

afterAll(async () => {
  await closeConsolePools();
});

beforeEach(async () => {
  adminUserId = await insertAdminUser({ isActive: true });
});

afterEach(async () => {
  await deleteAdminFixtures(adminUserId);
});

describe('admin.generateRecoveryCodes (AC-02.2, AC-02.3)', () => {
  it('given a mid-setup owner, when she asks for codes, then TEN plaintext codes come back and TEN hashes are stored', async () => {
    const caller = await setupCaller();

    const { codes } = await actions().generateRecoveryCodes(requestFor(caller.rawToken));

    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(new Set(codes).size).toBe(RECOVERY_CODE_COUNT);
    for (const code of codes)
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/);

    const rows = await readCodeRows();
    expect(rows).toHaveLength(RECOVERY_CODE_COUNT);

    // AC-02.2: no stored hash contains, or is, any plaintext code.
    const stored = rows.map((row) => row.codeHash).join('|');
    for (const code of codes) {
      expect(stored).not.toContain(code);
      expect(stored).not.toContain(normalizeRecoveryCode(code));
    }
    for (const row of rows) {
      expect(row.codeHash.startsWith('scrypt$N=16384,r=8,p=1$')).toBe(true);
      expect(row.usedAt).toBeNull();
      expect(row.revokedAt).toBeNull();
    }
  });

  it('given a second press, when codes are regenerated, then the old ten are revoked and ten new ones exist (AC-02.3)', async () => {
    const caller = await setupCaller();
    const act = actions();

    const first = await act.generateRecoveryCodes(requestFor(caller.rawToken));
    const firstRows = await readCodeRows();

    const second = await act.generateRecoveryCodes(requestFor(caller.rawToken));
    const allRows = await readCodeRows();

    expect(allRows).toHaveLength(2 * RECOVERY_CODE_COUNT);
    const live = allRows.filter((row) => row.revokedAt === null);
    expect(live).toHaveLength(RECOVERY_CODE_COUNT);
    // Every row of the first generation is revoked, at the same instant, in one transaction.
    for (const row of firstRows) {
      expect(allRows.find((candidate) => candidate.id === row.id)?.revokedAt).not.toBeNull();
    }
    expect(new Set(first.codes.concat(second.codes)).size).toBe(2 * RECOVERY_CODE_COUNT);

    // The OLD tenth code no longer acknowledges anything — it is not a live row any more.
    await expect(
      act.acknowledgeRecoveryCodes(
        { code: first.codes[RECOVERY_CODE_COUNT - 1] ?? '' },
        requestFor(caller.rawToken),
      ),
    ).rejects.toMatchObject({ code: 'RECOVERY_CODE_MISMATCH' });
  });

  it('given a failing ledger, when codes are generated, then NOTHING is written (DM-05)', async () => {
    const caller = await setupCaller();
    const failing = actions({
      auditWriter: () => ({
        writeAuthEvent: async (): Promise<void> => {
          await Promise.resolve();
          throw new Error('ledger unavailable');
        },
      }),
    });

    await expect(failing.generateRecoveryCodes(requestFor(caller.rawToken))).rejects.toThrow(
      'ledger unavailable',
    );
    expect(await readCodeRows()).toHaveLength(0);
  });

  it('given POSTGRES refusing the audit INSERT after the codes are written, then the codes roll back with it', async () => {
    const caller = await setupCaller();
    const broken = actions({
      auditWriter: (executor) => {
        const real = createAdminAuthAuditWriter(executor);
        return {
          writeAuthEvent: async (input) =>
            real.writeAuthEvent({ ...input, entityId: 'not-a-uuid' }),
        };
      },
    });

    await expect(broken.generateRecoveryCodes(requestFor(caller.rawToken))).rejects.toThrow();
    expect(await readCodeRows()).toHaveLength(0);
  });

  it('given the ledger row, when it is read, then it records the COUNT and never a code or a hash', async () => {
    const caller = await setupCaller();
    const { codes } = await actions().generateRecoveryCodes(requestFor(caller.rawToken));

    const rows = await readAuditRows(adminUserId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.action).toBe('admin.generateRecoveryCodes');
    expect(rows[0]?.afterJson).toStrictEqual({ codeCount: RECOVERY_CODE_COUNT });

    const serialised = JSON.stringify(rows);
    for (const code of codes) expect(serialised).not.toContain(code);
    expect(serialised).not.toContain('scrypt$');
  });
});

describe('admin.acknowledgeRecoveryCodes (AC-02.2, AC-S5)', () => {
  it('given the TENTH code typed correctly, when it is submitted, then setup is acknowledged', async () => {
    const caller = await setupCaller();
    const act = actions();
    const { codes } = await act.generateRecoveryCodes(requestFor(caller.rawToken));

    await act.acknowledgeRecoveryCodes(
      { code: codes[RECOVERY_CODE_COUNT - 1] ?? '' },
      requestFor(caller.rawToken),
    );

    expect(await acknowledgedAt()).not.toBeNull();
    const rows = await readAuditRows(adminUserId);
    expect(rows.map((row) => row.action)).toStrictEqual([
      'admin.generateRecoveryCodes',
      'admin.acknowledgeRecoveryCodes',
    ]);
    // The acknowledgement row carries no payload at all — WHO is `actorId`, and there is nothing
    // else about it that is anybody's business.
    expect(rows[1]?.afterJson).toBeNull();
  });

  it('given the tenth code with different case and separators, when it is submitted, then it still verifies', async () => {
    const caller = await setupCaller();
    const act = actions();
    const { codes } = await act.generateRecoveryCodes(requestFor(caller.rawToken));
    const tenth = codes[RECOVERY_CODE_COUNT - 1] ?? '';

    await act.acknowledgeRecoveryCodes(
      { code: ` ${tenth.toLowerCase().replaceAll('-', ' ')} ` },
      requestFor(caller.rawToken),
    );

    expect(await acknowledgedAt()).not.toBeNull();
  });

  it.each([0, 1, 8])(
    'given code #%i instead of the tenth, when it is submitted, then it acknowledges NOTHING',
    async (index) => {
      const caller = await setupCaller();
      const act = actions();
      const { codes } = await act.generateRecoveryCodes(requestFor(caller.rawToken));

      await expect(
        act.acknowledgeRecoveryCodes({ code: codes[index] ?? '' }, requestFor(caller.rawToken)),
      ).rejects.toMatchObject({ code: 'RECOVERY_CODE_MISMATCH' });
      expect(await acknowledgedAt()).toBeNull();
    },
  );

  it('given a typo in the tenth code, when it is submitted, then it reveals nothing and enables nothing', async () => {
    const caller = await setupCaller();
    const act = actions();
    const { codes } = await act.generateRecoveryCodes(requestFor(caller.rawToken));
    const tenth = codes[RECOVERY_CODE_COUNT - 1] ?? '';
    // One character wrong, in the last group — the closest possible miss.
    const typo = `${tenth.slice(0, -1)}${tenth.endsWith('0') ? '1' : '0'}`;

    const error: unknown = await act
      .acknowledgeRecoveryCodes({ code: typo }, requestFor(caller.rawToken))
      .then(
        () => null,
        (thrown: unknown) => thrown,
      );

    // The SAME code as "you typed the second one" — it says nothing about how close it was.
    expect((error as { code: string }).code).toBe('RECOVERY_CODE_MISMATCH');
    expect(await acknowledgedAt()).toBeNull();
  });

  it('given no codes at all, when acknowledgement is attempted, then it is refused', async () => {
    const caller = await setupCaller();

    await expect(
      actions().acknowledgeRecoveryCodes({ code: 'ABCD-EFGH-JKMN' }, requestFor(caller.rawToken)),
    ).rejects.toMatchObject({ code: 'NO_RECOVERY_CODES' });
    expect(await acknowledgedAt()).toBeNull();
  });

  it('given a forged {"acknowledged": true}, when it reaches the action, then it acknowledges nothing (AC-S5)', async () => {
    const caller = await setupCaller();
    await actions().generateRecoveryCodes(requestFor(caller.rawToken));

    // The action's input has ONE field and it is the code. There is no shape of payload that
    // could carry a claim — this cast is the closest a hostile client can get, and it fails the
    // constant-time comparison like any other wrong answer.
    const forged = { acknowledged: true } as unknown as { code: string };
    await expect(
      actions().acknowledgeRecoveryCodes(forged, requestFor(caller.rawToken)),
    ).rejects.toBeDefined();
    expect(await acknowledgedAt()).toBeNull();
  });
});

describe('the gate stands in front of both (AC 1)', () => {
  it('given a Google-only session, when it asks for codes, then it is refused — that name is not a bootstrap name', async () => {
    await insertAdminCredentials(adminUserId, 2);
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });

    await expect(
      actions().generateRecoveryCodes(requestFor(caller.rawToken)),
    ).rejects.toBeInstanceOf(AdminActionDeniedError);
    expect(await readCodeRows()).toHaveLength(0);
  });

  it('given no session, when either action is called, then it is refused opaquely', async () => {
    const anonymous = requestFor(null);

    await expect(actions().generateRecoveryCodes(anonymous)).rejects.toBeInstanceOf(
      AdminActionDeniedError,
    );
    await expect(
      actions().acknowledgeRecoveryCodes({ code: 'ABCD-EFGH-JKMN' }, anonymous),
    ).rejects.toBeInstanceOf(AdminActionDeniedError);
  });

  it('given a hostile Origin, when codes are requested, then it is refused (AC-S7)', async () => {
    const caller = await setupCaller();

    await expect(
      actions().generateRecoveryCodes({
        ...requestFor(caller.rawToken),
        origin: 'https://evil.example',
      }),
    ).rejects.toBeInstanceOf(AdminActionDeniedError);
    expect(await readCodeRows()).toHaveLength(0);
  });

  it('given the PRODUCTION defaults, when codes are generated, then the real KDF, pepper and clock are used', async () => {
    // Every other spec injects a clock. This one leaves `now`, `crypto` and `pepper` at their
    // production values, so a default nobody exercises cannot quietly be wrong — the codes are
    // hashed with the REAL `RECOVERY_CODE_PEPPER` and verified back with it.
    const caller = await setupCaller();
    const act = createAdminRecoveryActions({ assertAdminAction: guard() });

    const { codes } = await act.generateRecoveryCodes(requestFor(caller.rawToken));
    await act.acknowledgeRecoveryCodes(
      { code: codes[RECOVERY_CODE_COUNT - 1] ?? '' },
      requestFor(caller.rawToken),
    );

    expect(await acknowledgedAt()).not.toBeNull();
  });

  it('given the specs, when they are read, then generation is guarded CREDENTIAL unconditionally', () => {
    expect(GENERATE_RECOVERY_CODES_SPEC).toStrictEqual({
      name: 'admin.generateRecoveryCodes',
      mutating: true,
      guarded: 'CREDENTIAL',
    });
    expect(ACKNOWLEDGE_RECOVERY_CODES_SPEC).toStrictEqual({
      name: 'admin.acknowledgeRecoveryCodes',
      mutating: true,
    });
  });

  it('given setup is finished, when a guarded fixture action is called, then the wall is DOWN and only step-up remains', async () => {
    const caller = await setupCaller();
    const act = actions();
    const { codes } = await act.generateRecoveryCodes(requestFor(caller.rawToken));
    await act.acknowledgeRecoveryCodes(
      { code: codes[RECOVERY_CODE_COUNT - 1] ?? '' },
      requestFor(caller.rawToken),
    );

    // Before: SETUP_INCOMPLETE. After: STEP_UP_REQUIRED — a different, later gate.
    await expect(
      guard()(
        { name: 'fixture.price', mutating: true, guarded: 'PRICE' },
        requestFor(caller.rawToken),
      ),
    ).rejects.toMatchObject({ code: 'STEP_UP_REQUIRED' });
    // …and an unguarded mutation now runs.
    await expect(
      guard()({ name: 'fixture.plain', mutating: true }, requestFor(caller.rawToken)),
    ).resolves.toMatchObject({ adminUserId });
  });

  it('given setup is UNFINISHED, when a mutating fixture action is called, then it is denied SETUP_INCOMPLETE (AC 1)', async () => {
    await insertAdminCredentials(adminUserId, 1);
    const caller = await insertAdminSession({ adminUserId, factorsJson: SETUP_FACTORS });

    await expect(
      guard()({ name: 'fixture.plain', mutating: true }, requestFor(caller.rawToken)),
    ).rejects.toMatchObject({ code: 'ADMIN_ACTION_DENIED' });

    const denials = (await readAuditRows(adminUserId)).filter(
      (row) => row.action === 'admin.actionDenied',
    );
    expect(denials[0]?.afterJson).toStrictEqual({
      action: 'fixture.plain',
      code: 'SETUP_INCOMPLETE',
    });
  });
});

async function acknowledgedAt(): Promise<string | null> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT "recoveryCodesAcknowledgedAt" AS "at" FROM "AdminUser" WHERE "id" = ${adminUserId}`,
  );
  return (result.rows[0] as { at: string | null } | undefined)?.at ?? null;
}
