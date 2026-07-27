import { newId } from '@repo/core';
import { IdempotencyKeySchema, listActions, type ActionContext, type Tx } from '@repo/core/actions';
import { ALERT_TYPES } from '@repo/core/alerts';
import { GUARDED_ACTION_CLASSES } from '@repo/core/authz';
import { dbUnpooled, pools } from '@repo/db';
import type { Tx as DbTx } from '@repo/db/human-codes';
import { readLockdown, UNLOCKED, writeLockdown } from '@repo/db/repositories/admin-lockdown';
import { createAdminSessionStore } from '@repo/db/repositories/admin-session';
import { auditLog } from '@repo/db/schema';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { unlockStudio } from '../../apps/console/src/actions/admin';
import { defineAction } from '../../apps/console/src/actions/_kernel/define-action';
// Registers every real admin action (product/price/audit/piece AND admin) into `listActions()`.
import '../../apps/console/src/actions/product';
import { createMutation, type AuditRow, type MutationDeps } from '../../apps/storefront/src/actions/_mutation';
import { createAdminAlertWriter } from '../../apps/console/src/server/alerts';
import { env } from '../../apps/console/src/env';
import { consoleDatabase } from '../../apps/console/src/server/database';
import { __setLockdownStateForTests } from '../../apps/console/src/server/lockdown';
import {
  closeConsolePools,
  cookieHeader,
  deleteAdminFixtures,
  insertAdminCredentials,
  insertAdminSession,
  insertAdminUser,
} from '../console/helpers/admin-session-fixtures';

/**
 * Phase 33f — the KILL SWITCH, against a REAL Postgres. *One tap freezes every admin mutation — and
 * the shop keeps selling.*
 *
 * The DENIAL iteration uses the in-memory `__setLockdownStateForTests` seam, NOT a DB write: the
 * lockdown `Setting` row is GLOBAL and the `actions` project runs files in parallel, so writing it
 * would contaminate every other spec. The DB-mutating cases (real `lockStudio`/`unlockStudio`) reset
 * the row in a `finally`, and revoke sessions scoped to the test's OWN admin (a single-owner shop's
 * only admin), so they never revoke a neighbour's session. The cool-down boundary is crossed with an
 * injected `unlockedAt`, never a `sleep`.
 */

const USER_AGENT = 'LockdownTest/1.0';

let adminUserId: string;
let clientIp: string;

beforeEach(async () => {
  adminUserId = await insertAdminUser({ isActive: true });
  clientIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}-${adminUserId.slice(0, 8)}`;
});

afterEach(async () => {
  __setLockdownStateForTests(null);
  await deleteAdminFixtures(adminUserId);
});

afterAll(async () => {
  await closeConsolePools();
  // The storefront pools (AC 4's `_mutation` path opened them via `dbUnpooled`).
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

/** A fully set-up admin session with the given per-class step-ups fresh. */
async function fullyAuthedSession(stepUpAt: Record<string, string>): Promise<string> {
  await insertAdminCredentials(adminUserId, 2);
  await consoleDatabase.db.execute(
    sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
  );
  const { rawToken } = await insertAdminSession({
    adminUserId,
    factorsJson: { google: true, passkey: true, stepUpAt },
    ip: clientIp,
    userAgent: USER_AGENT,
  });
  return rawToken;
}

/** Every guarded class, fresh — so no action is refused at the gate before the lockdown check runs. */
function freshStepUpForEveryClass(): Record<string, string> {
  const now = new Date().toISOString();
  return Object.fromEntries(GUARDED_ACTION_CLASSES.map((cls) => [cls, now]));
}

function requestFor(rawToken: string) {
  return { origin: env.ADMIN_ORIGIN, cookieHeader: cookieHeader(rawToken), ip: clientIp, userAgent: USER_AGENT };
}

function lockedState(lockedBy: string) {
  return {
    locked: true,
    lockedAt: new Date().toISOString(),
    lockedBy,
    source: 'CONSOLE' as const,
    reason: null,
    unlockedAt: null,
  };
}

/**
 * A minimal registered admin action, so the lockdown/cool-down branches can be driven with a simple
 * payload (no token, no guard). Non-exempt, so it is `STUDIO_LOCKED` while locked. Registered once.
 */
const PROBE_ID = 'test.lockdown.probe';
const ProbeSchema = z.object({ idempotencyKey: IdempotencyKeySchema }).strict();
const probe = defineAction<z.output<typeof ProbeSchema>, { ok: true }>({
  id: PROBE_ID,
  capability: 'catalogue.write',
  guarded: false,
  reasonRequired: false,
  studio: false,
  undoable: false,
  auditEntity: 'Product',
  versioned: false,
  schema: ProbeSchema,
  handler: (context: ActionContext) =>
    Promise.resolve({ before: null, after: { ok: true }, entity: { ok: true } as const, entityId: context.actorId }),
});

// ── AC 7 — an absent / garbled row means UNLOCKED (a fresh DB never crashes) ─────────────────────

describe('the lockdown read (AC 7)', () => {
  function stubTx(rows: readonly Record<string, unknown>[]): Tx {
    return { execute: () => Promise.resolve({ rows }) };
  }

  it('an absent Setting row reads as UNLOCKED', async () => {
    expect(await readLockdown(stubTx([]))).toEqual(UNLOCKED);
  });

  it('a garbled value reads as UNLOCKED — never accidentally frozen', async () => {
    expect((await readLockdown(stubTx([{ value: { locked: 'yes' } }]))).locked).toBe(false);
    expect((await readLockdown(stubTx([{ value: 42 }]))).locked).toBe(false);
  });

  it('a locked row reads as locked, with its attribution', async () => {
    const state = await readLockdown(
      stubTx([{ value: { locked: true, lockedAt: '2026-07-25T09:00:00.000Z', lockedBy: 'admin-1', source: 'CONSOLE' } }]),
    );
    expect(state.locked).toBe(true);
    expect(state.lockedBy).toBe('admin-1');
    expect(state.source).toBe('CONSOLE');
  });
});

// ── AC 3 / AC 6a — every admin mutation denied while locked; unlock/lock the exceptions ───────────

describe('the kernel refuses admin mutations while locked (AC 3, AC 6a)', () => {
  it('iterating listActions(): every admin mutation is STUDIO_LOCKED except admin.unlockStudio and admin.lockStudio', async () => {
    __setLockdownStateForTests(lockedState(adminUserId));
    // A fresh, fully-authenticated session — exactly what a sign-in WHILE locked mints (AC 6a). Its
    // step-up is fresh for every class, so nothing is refused at the gate before the lockdown check.
    const request = requestFor(await fullyAuthedSession(freshStepUpForEveryClass()));

    const actions = listActions();
    expect(actions.length).toBeGreaterThan(3); // the real registry, not an empty one

    for (const action of actions) {
      // `{}` is enough: a non-exempt action is refused at the lockdown check, BEFORE the schema, so
      // the payload never matters; the two exempt actions reach the schema and fail INVALID_INPUT
      // (no handler runs — nothing is really locked/unlocked here).
      const result = await action.run({}, request);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      if (action.id === 'admin.unlockStudio' || action.id === 'admin.lockStudio') {
        expect(result.code).not.toBe('STUDIO_LOCKED');
      } else {
        expect(result.code).toBe('STUDIO_LOCKED');
      }
    }
  });

  it('the probe (a generic admin mutation) is STUDIO_LOCKED and writes no mutation', async () => {
    __setLockdownStateForTests(lockedState(adminUserId));
    const result = await probe({ idempotencyKey: `p-${adminUserId}` }, requestFor(await fullyAuthedSession({})));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('STUDIO_LOCKED');
  });
});

// ── AC 6 — the 5-minute cool-down, crossed with an injected clock ─────────────────────────────────

describe('the post-release cool-down (AC 6, injected clock)', () => {
  it('refuses an admin mutation at unlock + 4:59 and permits it at unlock + 5:01', async () => {
    const request = requestFor(await fullyAuthedSession(freshStepUpForEveryClass()));

    __setLockdownStateForTests({
      ...UNLOCKED,
      unlockedAt: new Date(Date.now() - (4 * 60_000 + 59_000)).toISOString(),
    });
    const tooSoon = await probe({ idempotencyKey: `cd-soon-${adminUserId}` }, request);
    expect(tooSoon.ok).toBe(false);
    if (!tooSoon.ok) expect(tooSoon.code).toBe('STUDIO_COOLDOWN');

    __setLockdownStateForTests({
      ...UNLOCKED,
      unlockedAt: new Date(Date.now() - (5 * 60_000 + 1_000)).toISOString(),
    });
    const past = await probe({ idempotencyKey: `cd-past-${adminUserId}` }, request);
    expect(past.ok).toBe(true);
  });
});

// ── AC 6 — unlockStudio's guards, end-to-end through the kernel (NO commit — studio stays unlocked) ─
//
// These paths refuse BEFORE `writeLockdown`, so they never touch the GLOBAL lockdown row and cannot
// contaminate the parallel suite. The committing effects (lock / release) are proven in a rolled-back
// savepoint below; the full committing integration is the deferred e2e's job (flagged).

describe('admin.unlockStudio guards (AC 6, real kernel, no commit)', () => {
  it('is refused STEP_UP_REQUIRED without a fresh MAINTENANCE step-up (SEC-244)', async () => {
    const result = await unlockStudio(
      { typedConfirmation: 'UNLOCK', idempotencyKey: `u-nostep-${adminUserId}` },
      requestFor(await fullyAuthedSession({})),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('STEP_UP_REQUIRED');
  });

  it('is refused UNLOCK_CONFIRMATION_INVALID when the typed word is wrong, even with a fresh step-up', async () => {
    const result = await unlockStudio(
      { typedConfirmation: 'open sesame', idempotencyKey: `u-wrong-${adminUserId}` },
      requestFor(await fullyAuthedSession({ MAINTENANCE: new Date().toISOString() })),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('UNLOCK_CONFIRMATION_INVALID');
  });

  it('accepts `unlock.` (lower-case, punctuation) — attention, not typing — and no-ops on an already-open studio', async () => {
    // The studio is unlocked (the suite's default), so a correct-word unlock reaches the handler,
    // finds nothing locked, and returns success WITHOUT writing — proving the typed word is accepted
    // case- and punctuation-insensitively without needing to commit a lock first.
    const result = await unlockStudio(
      { typedConfirmation: 'unlock.', idempotencyKey: `u-open-${adminUserId}` },
      requestFor(await fullyAuthedSession({ MAINTENANCE: new Date().toISOString() })),
    );
    expect(result.ok).toBe(true);
  });
});

// ── AC 2 / AC 6 — the lock & release DB EFFECTS, in a rolled-back savepoint (contamination-free) ───
//
// The lockdown `Setting` row is GLOBAL, so committing a real lock would freeze every parallel spec.
// This exercises the exact repository/writer calls `lockStudioHandler`/`unlockStudioHandler` make,
// inside a console transaction that is ROLLED BACK — so the effects are asserted without ever being
// visible to another file. (`revokeAllForAdmin` and the alert are already scoped to this admin.)

describe('the lock & release DB effects (rolled-back savepoint)', () => {
  class Rollback extends Error {}

  async function inConsoleSavepoint(fn: (tx: DbTx) => Promise<void>): Promise<void> {
    try {
      await consoleDatabase.dbUnpooled.transaction(async (tx) => {
        await fn(tx);
        throw new Rollback();
      });
    } catch (error) {
      if (!(error instanceof Rollback)) throw error;
    }
  }

  it('LOCK: writes the Setting locked, revokes the owner sessions, and writes KILL_SWITCH_USED LOCKED on both channels', async () => {
    // A committed session for this admin, so the revoke has something to act on.
    await insertAdminSession({
      adminUserId,
      factorsJson: { google: true, passkey: true, stepUpAt: {} },
      ip: clientIp,
      userAgent: USER_AGENT,
    });
    const at = new Date();

    await inConsoleSavepoint(async (tx) => {
      // The exact sequence lockStudioHandler runs.
      await writeLockdown(
        tx,
        { locked: true, lockedAt: at.toISOString(), lockedBy: adminUserId, source: 'CONSOLE', reason: null, unlockedAt: null },
        adminUserId,
      );
      await createAdminSessionStore(tx).revokeAllForAdmin(adminUserId, at);
      await createAdminAlertWriter(tx).writeKillSwitchUsed({
        adminUserId,
        outcome: 'LOCKED',
        at: at.toISOString(),
        ip: clientIp,
        userAgent: USER_AGENT,
        source: 'CONSOLE',
      });

      // The Setting is locked (read on the same tx).
      expect((await readLockdown(tx)).locked).toBe(true);

      // Every one of the owner's sessions is revoked (SEC-242).
      const sessions = await tx.execute(
        sql`SELECT "revokedAt" FROM "Session" WHERE "subjectId" = ${adminUserId}`,
      );
      const rows = sessions.rows as unknown as readonly { revokedAt: string | null }[];
      expect(rows.length).toBeGreaterThanOrEqual(1);
      expect(rows.every((r) => r.revokedAt !== null)).toBe(true);

      // KILL_SWITCH_USED, LOCKED, on BOTH channels — a ROW per channel (33d policy).
      const alerts = await tx.execute(
        sql`SELECT "channel", "payloadJson"->>'outcome' AS "outcome" FROM "AlertEvent"
            WHERE "type" = 'KILL_SWITCH_USED' AND "payloadJson"->>'adminUserId' = ${adminUserId}`,
      );
      const alertRows = alerts.rows as unknown as readonly { channel: string; outcome: string }[];
      expect(alertRows.map((a) => a.channel).sort()).toEqual(['EMAIL', 'PHONE_CALL']);
      expect(alertRows.every((a) => a.outcome === 'LOCKED')).toBe(true);
    });
  });

  it('RELEASE: writes the Setting unlocked with unlockedAt and KILL_SWITCH_USED RELEASED on both channels; no ninth AlertType', async () => {
    const at = new Date();
    await inConsoleSavepoint(async (tx) => {
      await writeLockdown(
        tx,
        { locked: false, lockedAt: at.toISOString(), lockedBy: adminUserId, source: 'CONSOLE', reason: null, unlockedAt: at.toISOString() },
        adminUserId,
      );
      await createAdminAlertWriter(tx).writeKillSwitchUsed({
        adminUserId,
        outcome: 'RELEASED',
        at: at.toISOString(),
        ip: clientIp,
        userAgent: USER_AGENT,
        source: 'CONSOLE',
      });

      const state = await readLockdown(tx);
      expect(state.locked).toBe(false);
      expect(state.unlockedAt).not.toBeNull();

      const alerts = await tx.execute(
        sql`SELECT "channel", "payloadJson"->>'outcome' AS "outcome" FROM "AlertEvent"
            WHERE "type" = 'KILL_SWITCH_USED' AND "payloadJson"->>'adminUserId' = ${adminUserId}`,
      );
      const alertRows = alerts.rows as unknown as readonly { channel: string; outcome: string }[];
      expect(alertRows.map((a) => a.channel).sort()).toEqual(['EMAIL', 'PHONE_CALL']);
      expect(alertRows.every((a) => a.outcome === 'RELEASED')).toBe(true);
    });

    // The release is an OUTCOME in the payload — the enum stays closed at eight (canon #36).
    expect(ALERT_TYPES).toHaveLength(8);
  });
});

// ── AC 4 — the shop keeps selling while locked (a STOREFRONT write goes through a SEPARATE kernel) ─

describe('the shop keeps selling while locked (AC 4)', () => {
  class Rollback extends Error {}

  async function inRollbackTx(fn: (tx: DbTx) => Promise<void>): Promise<void> {
    try {
      await dbUnpooled.transaction(async (tx) => {
        await fn(tx);
        throw new Rollback();
      });
    } catch (error) {
      if (!(error instanceof Rollback)) throw error;
    }
  }

  it('a public STOREFRONT mutation still commits while the admin studio is locked', async () => {
    // The admin kernel sees a hard lock — but the storefront's `_mutation.ts` never reads it.
    __setLockdownStateForTests(lockedState(adminUserId));

    await inRollbackTx(async (tx) => {
      const deps: MutationDeps = {
        database: tx,
        readContext: () => Promise.resolve({ ip: '203.0.113.9', userAgent: 'shop/1.0' }),
        now: () => new Date('2026-07-25T12:00:00.000Z'),
        writeAudit: async (t, row: AuditRow) => {
          await t.insert(auditLog).values({
            at: row.at,
            actorType: row.actorType,
            actorId: null,
            mode: row.mode,
            entityType: row.entityType,
            entityId: row.entityId,
            action: row.action,
            beforeJson: row.beforeJson ?? null,
            afterJson: row.afterJson ?? null,
            reason: row.reason,
            ip: row.ip,
            userAgent: row.userAgent,
          });
        },
      };
      const runMutation = createMutation(deps);
      const buy = runMutation(
        { name: 'test.storefront.buy', capability: 'public', schema: z.object({ sku: z.string() }), rateLimit: 'CART_ADD' },
        (ctx, input: { sku: string }) => {
          ctx.audit({ entityType: 'Product', entityId: newId(), afterJson: { sku: input.sku } });
          return Promise.resolve({ ok: true as const });
        },
      );

      const result = await buy({ sku: 'PAINT-001' });
      expect(result).toEqual({ ok: true });
    });
  });
});
