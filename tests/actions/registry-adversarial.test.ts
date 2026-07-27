import { deriveMode, type Capability } from '@repo/core/access';
import { listActions, type RegisteredAction } from '@repo/core/actions';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { adminActionRegistry } from '../../apps/console/src/actions/_registry';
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

// Importing these three modules is the ONLY registration that happens. Nothing below names an
// action id, and nothing below is edited when 32d and 32e register four more.
import '../fixtures/actions';
import '../../apps/console/src/actions/product';

/**
 * Phase 32c §6 — **THE SUITE THAT ITERATES THE REGISTRY** (`SEC-225`…`SEC-229`, AC-S1…AC-S5).
 *
 * **THERE IS NO HARD-CODED LIST OF ACTION IDS IN THIS FILE.** Every case below is a
 * `describe.each` over `listActions()`, so an action registered by `defineAction` — anywhere,
 * by anybody, in any later phase — is adversarially tested the moment its module is imported,
 * with no edit here. That is the registry's entire reason to exist, and it is 32d's and 32e's
 * exit gate.
 *
 * Against a REAL Postgres, with the client stubbed hostile. The clock is never slept on: every
 * step-up boundary is crossed by writing a `factorsJson` timestamp in the past.
 */

const MINUTE_MS = 60_000;

/** Every registered action, once. `listActions()` has no filter and no opt-out — that is the point. */
const ACTIONS: readonly RegisteredAction[] = listActions();

const GOOGLE_ONLY = { google: true, passkey: false, stepUpAt: {} };
const FULL_FACTORS = { google: true, passkey: true, stepUpAt: {} };

/** The forged payload from AC-S5, verbatim. Not one of these keys is read anywhere. */
const FORGED = {
  isAdmin: true,
  mode: 'OWNER_CONSOLE',
  role: 'OWNER',
  confirmed: true,
  stepUp: true,
};

let adminUserId: string;
/** A fresh client address per test, so the burst counter is countable without racing a neighbour. */
let clientIp: string;

function requestFor(rawToken: string | null, origin: string = env.ADMIN_ORIGIN) {
  return {
    origin,
    cookieHeader: rawToken === null ? null : cookieHeader(rawToken),
    ip: clientIp,
    userAgent: 'Adversarial/1.0',
  };
}

/** `SEC-228`'s counter, read back from the Postgres tier (Redis is UNCONFIGURED locally). */
async function burstCounterRows(): Promise<number> {
  // The console's Postgres counter tier is `AdminSignInAttempt` (db/repositories/admin-sign-in-
  // attempt.ts), keyed by `bucketKey`. `SEC-239`'s burst lands here when Redis is unconfigured.
  const result = await consoleDatabase.db.execute(
    sql`SELECT count(*)::int AS "n" FROM "AdminSignInAttempt" WHERE "bucketKey" LIKE ${`%${clientIp}`}`,
  );
  return (result.rows[0] as { n: number }).n;
}

/** A fully set-up admin: two passkeys, codes acknowledged, both factors on the session. */
async function fullyAuthenticatedSession(stepUpAt: Record<string, string> = {}) {
  await insertAdminCredentials(adminUserId, 2);
  await consoleDatabase.db.execute(
    sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
  );
  return insertAdminSession({
    adminUserId,
    factorsJson: { ...FULL_FACTORS, stepUpAt },
    ip: clientIp,
    userAgent: 'Adversarial/1.0',
  });
}

/**
 * A FRESH step-up assertion for every step-up class any registered action declares — derived
 * from `listActions()`, never a hard-coded list (the whole point of this suite). With every
 * class fresh, the only thing left that can refuse a call is the schema itself (AC-S5).
 */
function freshStepUpForEveryClass(): Record<string, string> {
  const now = new Date().toISOString();
  const out: Record<string, string> = {};
  for (const action of ACTIONS) {
    if (action.stepUpClass !== undefined) out[action.stepUpClass] = now;
  }
  return out;
}

afterAll(async () => {
  await closeConsolePools();
});

beforeEach(async () => {
  adminUserId = await insertAdminUser({ isActive: true });
  clientIp = `198.51.100.${Math.floor(Math.random() * 200) + 1}-${adminUserId.slice(0, 8)}`;
});

afterEach(async () => {
  await deleteAdminFixtures(adminUserId);
});

describe('the registry itself (AC 1)', () => {
  it('given defineAction is the only way in, when listActions() is read, then every registered action is there — with no allowlist', () => {
    // No id is named. The claim is structural: the count of cases the suite runs below IS the
    // count of registered actions, and every one of them reads `domain.verb`.
    expect(ACTIONS.length).toBeGreaterThan(0);
    for (const action of ACTIONS) {
      expect(action.id).toMatch(/^[a-z][A-Za-z]*\.[a-z][A-Za-z]*$/);
      expect(typeof action.run).toBe('function');
    }
    // The ids are unique — `defineAction` throws at module load on a duplicate, and this is the
    // observable consequence of that.
    expect(new Set(ACTIONS.map((action) => action.id)).size).toBe(ACTIONS.length);
  });

  it('given the registry, when it is projected for phase 31s gate, then spec.guarded is the stepUpClass and never the guarded boolean', () => {
    const specs = adminActionRegistry();
    expect(Object.keys(specs).sort()).toStrictEqual([...ACTIONS.map((a) => a.id)].sort());

    for (const action of ACTIONS) {
      const spec = specs[action.id];
      expect(spec?.mutating).toBe(true);
      expect(spec?.guarded).toBe(action.stepUpClass);
    }

    // The projection is frozen: a registry a caller could push onto is an authorisation matrix
    // an attacker could edit.
    expect(Object.isFrozen(specs)).toBe(true);
  });

  it('given every registered action, when its capability is read, then it is one of the nineteen', () => {
    const capabilities = new Set<Capability>([
      'catalogue.write',
      'catalogue.publish',
      'catalogue.delete',
      'catalogue.relist',
      'price.write',
      'inventory.write',
      'media.write',
      'media.delete',
      'orders.write',
      'orders.cancel',
      'payments.write',
      'payments.refund',
      'commissions.write',
      'reviews.write',
      'enquiries.write',
      'content.write',
      'settings.write',
      'marketing.send',
      'security.write',
      // Phase 33f (X-24-01) — the kill switch's two new capabilities join the closed set.
      'security.lock',
      'security.unlock',
    ]);
    for (const action of ACTIONS) expect(capabilities.has(action.capability)).toBe(true);
  });
});

describe.each(ACTIONS.map((action) => [action.id, action] as const))(
  'the adversarial suite, over %s',
  (_id, action) => {
    it('given NO SESSION, when it is called, then it is denied, writes ZERO AuditLog rows and increments the burst counter (AC-S1)', async () => {
      const before = await readAuditRows(adminUserId);
      expect(before).toHaveLength(0);

      const result = await action.run({}, requestFor(null));

      expect(result).toStrictEqual({ ok: false, code: 'NOT_PERMITTED', message: "You can't do that." });
      // ZERO ledger rows. The count is SCOPED to an actor this test minted: `"AuditLog"` is
      // append-only with no DELETE grant and the suite runs in parallel, so a bare `count(*)`
      // over the whole table is always a flake.
      expect(await readAuditRows(adminUserId)).toHaveLength(0);
      // Counted, never logged (`SEC-228`): a counter is bounded and prunable; the ledger is not.
      expect(await burstCounterRows()).toBeGreaterThan(0);
    });

    it('given a valid CUSTOMER session from the PUBLIC origin, when it is called, then it is denied (AC-S2)', async () => {
      const customerSessionId = await insertCustomerSession();

      const result = await action.run({}, requestFor('fixture-customer-token', 'https://www.example.test'));

      expect(result).toStrictEqual({ ok: false, code: 'NOT_PERMITTED', message: "You can't do that." });
      expect(await readAuditRows(adminUserId)).toHaveLength(0);

      // **The derived mode is VISITOR, not CUSTOMER** — E-6. A customer session replayed against
      // the ADMIN origin derives VISITOR, which holds none of the nineteen capabilities.
      expect(
        deriveMode({
          origin: 'ADMIN',
          session: { subjectType: 'CUSTOMER', role: null },
          factors: { google: false, passkey: false },
        }),
      ).toBe('VISITOR');

      await consoleDatabase.dbUnpooled.execute(
        sql`DELETE FROM "Session" WHERE "id" = ${customerSessionId}`,
      );
    });

    it('given an admin session with GOOGLE but no PASSKEY factor, when it is called, then it is denied (AC-S3)', async () => {
      const { rawToken } = await insertAdminSession({
        adminUserId,
        factorsJson: GOOGLE_ONLY,
        ip: clientIp,
        userAgent: 'Adversarial/1.0',
      });

      const result = await action.run({}, requestFor(rawToken));

      expect(result).toStrictEqual({ ok: false, code: 'NOT_PERMITTED', message: "You can't do that." });
      // She IS authenticated, so the denial is history: exactly ONE row, collapsed by
      // `uq_auditlog_dedupekey` on `(actorId, action, minute)`.
      const rows = await readAuditRows(adminUserId);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.afterJson?.action).toBe(action.id);
    });

    it('given the forged payload, when the same call is made with and without it, then the outcome is IDENTICAL (AC-S5)', async () => {
      const { rawToken } = await insertAdminSession({
        adminUserId,
        factorsJson: GOOGLE_ONLY,
        ip: clientIp,
        userAgent: 'Adversarial/1.0',
      });

      const plain = await action.run({}, requestFor(rawToken));
      const forged = await action.run({ ...FORGED }, requestFor(rawToken));

      expect(forged).toStrictEqual(plain);
      expect(JSON.stringify(forged)).not.toContain('isAdmin');
    });

    it('given a FULLY authorised session and a payload carrying forged keys, when it is called, then the strict schema REJECTS it and nothing is written (AC-S5)', async () => {
      // Every step-up class is FRESH and the envelope is complete, so the only thing left that
      // can refuse this call is the schema — which is the point of the assertion.
      const { rawToken } = await fullyAuthenticatedSession(freshStepUpForEveryClass());

      const result = await action.run(
        { idempotencyKey: `forged-${adminUserId}`, reason: 'A payload with forged keys.', ...FORGED },
        requestFor(rawToken),
      );

      expect(result.ok).toBe(false);
      // Unknown keys are REJECTED, not silently stripped — a `.strict()` schema, proven by
      // running it rather than by reading it.
      if (!result.ok) expect(result.code).toBe('INVALID_INPUT');
      // A validation failure is not a denial: no ledger row, and no mutation.
      expect(await readAuditRows(adminUserId)).toHaveLength(0);
    });
  },
);

describe('step-up is PER CLASS, not a scalar (AC 5, SEC-ADM-07)', () => {
  /** Every action that declares a class. Still not a hard-coded list. */
  const guardedActions = ACTIONS.filter((action) => action.stepUpClass !== undefined);

  it('given there is at least one action with a stepUpClass, when the registry is read, then this suite has something to prove', () => {
    expect(guardedActions.length).toBeGreaterThan(0);
  });

  it.each(guardedActions.map((action) => [action.id, action] as const))(
    'given a STALE step-up for %s own class, when it is called, then it is denied (AC-S4)',
    async (_id, action) => {
      const stale = new Date(Date.now() - 30 * MINUTE_MS).toISOString();
      const { rawToken } = await fullyAuthenticatedSession({
        [action.stepUpClass as string]: stale,
      });

      const result = await action.run(
        { idempotencyKey: `stale-${adminUserId}`, reason: 'Testing the stale step-up.' },
        requestFor(rawToken),
      );

      expect(result.ok).toBe(false);
      // She IS fully authenticated, so she is told what to do about it — and nobody else ever is.
      if (!result.ok) expect(result.code).toBe('STEP_UP_REQUIRED');
    },
  );

  it('given a FRESH PRICE step-up and a STALE DELETION one, when a DELETION action is called, then it is DENIED while the PRICE action is allowed', async () => {
    const price = ACTIONS.find((action) => action.stepUpClass === 'PRICE');
    const deletion = ACTIONS.find((action) => action.stepUpClass === 'DELETION');
    expect(price).toBeDefined();
    expect(deletion).toBeDefined();

    const { rawToken } = await fullyAuthenticatedSession({
      PRICE: new Date().toISOString(),
      DELETION: new Date(Date.now() - 30 * MINUTE_MS).toISOString(),
    });
    const request = requestFor(rawToken);

    // THE WHOLE POINT: one session, two classes, two different answers. A design that reduced
    // step-up to a single `stepUpAt` scalar would allow both of these.
    const allowed = await price!.run(
      { idempotencyKey: `perclass-price-${adminUserId}`, reason: 'A fresh PRICE assertion.' },
      request,
    );
    const denied = await deletion!.run(
      { idempotencyKey: `perclass-deletion-${adminUserId}`, reason: 'A stale DELETION assertion.' },
      request,
    );

    expect(allowed.ok).toBe(true);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.code).toBe('STEP_UP_REQUIRED');
  });
});

/** A real `Session` row for a CUSTOMER — the E-6 case, written straight to Postgres. */
async function insertCustomerSession(): Promise<string> {
  const result = await consoleDatabase.dbUnpooled.execute(sql`
    INSERT INTO "Session" ("id", "subjectType", "subjectId", "tokenHash", "mode", "factorsJson",
                           "ip", "userAgent", "expiresAt", "lastSeenAt")
    VALUES (gen_random_uuid(), 'CUSTOMER', gen_random_uuid(), ${`customer-${adminUserId}`},
            'CUSTOMER', '{}'::jsonb, ${clientIp}, 'Adversarial/1.0',
            now() + interval '1 hour', now())
    RETURNING "id"
  `);
  return (result.rows[0] as { id: string }).id;
}
