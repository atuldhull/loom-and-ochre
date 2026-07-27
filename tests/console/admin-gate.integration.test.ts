import {
  ADMIN_SESSION_IDLE_MINUTES,
  BOOTSTRAP_ALLOWED,
  type AdminActionSpec,
} from '@repo/core/authz';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { adminActionRegistry } from '../../apps/console/src/actions/_registry';
import {
  ADMIN_DENIAL_FLOOR_MS,
  ADMIN_DENIAL_STATUS,
  adminActionRequest,
  AdminActionDeniedError,
  createAdminGuard,
  denialBodyFor,
  OPAQUE_DENIAL_CODE,
  OPAQUE_DENIAL_MESSAGE,
  type AdminActionRequest,
} from '../../apps/console/src/actions/_guard';
import { env } from '../../apps/console/src/env';
import { consoleDatabase } from '../../apps/console/src/server/database';
import {
  loadAdminSession,
  mintAdminSession,
  rotateSessionToken,
} from '../../apps/console/src/server/session';

import {
  closeConsolePools,
  cookieHeader,
  countSessionsWithTokenHash,
  deleteAdminFixtures,
  insertAdminCredentials,
  insertAdminSession,
  insertAdminUser,
  insertUsedRecoveryCode,
  readAlertRows,
  readAuditRows,
  readSessionRows,
  type AuditRow,
} from './helpers/admin-session-fixtures';

/**
 * Phase 31b §6 — `assertAdminAction` against a REAL Postgres, with the client stubbed hostile.
 *
 * **The clock is injected everywhere; there is not one `sleep` in this file.** Every expiry, every
 * step-up boundary and every dedup window is crossed by moving `now`, because a test that waits
 * for a real fifteen minutes is a test nobody runs.
 *
 * "Fixture action" = an `AdminActionSpec` this file supplies itself. `ADMIN_ACTION_REGISTRY` is
 * `{}` by design (§2.2) — the gate is proven BEFORE there is anything behind it.
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * THE ONE INSTANT this file runs at. It is the wall clock rather than a hard-coded date because
 * the fixtures write real `expiresAt`/`lastSeenAt` values and the injected clock has to sit
 * inside the same 8 h window as they do — a frozen literal would drift past them the moment the
 * machine's timezone differed. Everything below is arithmetic RELATIVE to this instant, so the
 * boundaries (14:59, 15:01, idle, absolute) are exact and nothing sleeps.
 */
const NOW = new Date();

const READ_SPEC: AdminActionSpec = { name: 'product.read', mutating: false };
const MUTATING_SPEC: AdminActionSpec = { name: 'product.updateTitle', mutating: true };
const GUARDED_SPEC: AdminActionSpec = {
  name: 'product.updatePrice',
  mutating: true,
  guarded: 'PRICE',
};

/** Counts every burst increment, so AC-S1's "counted, not logged" is assertable both ways. */
type Recorder = { readonly keys: string[] };

function guardFor(options: {
  now?: Date;
  stepUpTtlMinutes?: number;
  denialFloorMs?: number;
  recorder?: Recorder;
  driftAlert?: boolean;
}) {
  const recorder = options.recorder ?? { keys: [] };
  return createAdminGuard({
    now: () => options.now ?? NOW,
    stepUpTtlMinutes: options.stepUpTtlMinutes ?? env.ADMIN_STEPUP_TTL_MINUTES,
    denialFloorMs: options.denialFloorMs ?? 0,
    recordFailedAdminLoginBurst: async (key: string) => {
      recorder.keys.push(key);
      return Promise.resolve(1);
    },
    shouldWriteSessionDriftAlert: async () => Promise.resolve(options.driftAlert ?? true),
  });
}

function requestFor(
  rawToken: string | null,
  overrides: Partial<AdminActionRequest> = {},
): AdminActionRequest {
  return {
    origin: env.ADMIN_ORIGIN,
    cookieHeader: rawToken === null ? null : cookieHeader(rawToken),
    ip: '203.0.113.10',
    userAgent: 'Fixture/1.0',
    ...overrides,
  };
}

async function denialOf(promise: Promise<unknown>): Promise<AdminActionDeniedError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AdminActionDeniedError) return error;
    throw error;
  }
  throw new Error('expected the gate to deny, and it allowed');
}

const GOOGLE_ONLY = { google: true, passkey: false, stepUpAt: {} };
const FULL_FACTORS = { google: true, passkey: true, stepUpAt: {} };

let adminUserId: string;

afterAll(async () => {
  await closeConsolePools();
});

describe('assertAdminAction — the server-side gate', () => {
  beforeEach(async () => {
    adminUserId = await insertAdminUser({ isActive: true });
  });

  afterEach(async () => {
    await deleteAdminFixtures(adminUserId);
  });

  // ---- AC 7: nothing hostile gets through ---------------------------------------------------

  // 32c fills the registry through `defineAction`. This spec imports no action module, so its
  // module graph has none — and the snapshot is frozen, so nothing can be pushed onto it here.
  it('given no action module is imported, when the registry is read, then it is empty and frozen', () => {
    expect(Object.keys(adminActionRegistry())).toHaveLength(0);
    expect(Object.isFrozen(adminActionRegistry())).toBe(true);
  });

  it.each([
    ['a hostile Origin', 'https://evil.example'],
    ['no Origin at all', null],
  ])(
    'given %s, when a valid session calls a mutation, then it is refused BEFORE the cookie is read (AC-S7)',
    async (_label, origin) => {
      const { sessionId, rawToken } = await insertAdminSession({
        adminUserId,
        factorsJson: FULL_FACTORS,
      });
      const before = await readSessionRows(adminUserId);

      const error = await denialOf(guardFor({})(MUTATING_SPEC, requestFor(rawToken, { origin })));

      expect(error.status).toBe(ADMIN_DENIAL_STATUS);
      expect(error.body).toStrictEqual({ error: OPAQUE_DENIAL_CODE });
      // The proof that the cookie was never read: nothing about the row moved, and — because the
      // caller was never AUTHENTICATED as far as the gate is concerned — the ledger is untouched.
      const after = await readSessionRows(adminUserId);
      expect(after[0]?.lastSeenAt).toBe(before[0]?.lastSeenAt);
      expect(await readAuditRows(adminUserId)).toHaveLength(0);
      expect(sessionId).toBeTruthy();
    },
  );

  it('given a forged payload, when the same call is made with and without it, then nothing changes (AC-S5)', async () => {
    const { rawToken } = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });

    // The hostile client sends the classic forgery in the BODY of a real Request. The gate's
    // input is built by `adminActionRequest`, which can only see four headers — so there is no
    // parameter here that COULD carry `isAdmin`. That is the structural form of AC-S5.
    const forged = new Request(`${env.ADMIN_ORIGIN}/api/action`, {
      method: 'POST',
      headers: {
        origin: env.ADMIN_ORIGIN,
        cookie: cookieHeader(rawToken),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        isAdmin: true,
        role: 'OWNER',
        mode: 'OWNER_CONSOLE',
        confirmed: true,
        stepUp: true,
      }),
    });

    const built = adminActionRequest(forged);
    expect(Object.keys(built).sort()).toStrictEqual(['cookieHeader', 'ip', 'origin', 'userAgent']);
    expect(JSON.stringify(built)).not.toContain('isAdmin');

    const forgedDenial = await denialOf(guardFor({})(MUTATING_SPEC, built));
    const plainDenial = await denialOf(guardFor({})(MUTATING_SPEC, requestFor(rawToken)));

    expect(forgedDenial.body).toStrictEqual(plainDenial.body);
    expect(forgedDenial.message).toBe(plainDenial.message);
    expect(forgedDenial.status).toBe(plainDenial.status);
  });

  // ---- AC 1, AC 2: the passkey factor --------------------------------------------------------

  it('given a Google-only session, when it calls a non-bootstrap mutation, then it is denied opaquely and ONE row is written (AC 1, AC-S1b)', async () => {
    const { rawToken } = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });

    const error = await denialOf(guardFor({})(MUTATING_SPEC, requestFor(rawToken)));

    expect(error.body).toStrictEqual({ error: OPAQUE_DENIAL_CODE });
    expect(error.message).toBe(OPAQUE_DENIAL_MESSAGE);

    const rows = await readAuditRows(adminUserId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.action).toBe('admin.actionDenied');
    expect(rows[0]?.afterJson).toStrictEqual({
      action: MUTATING_SPEC.name,
      code: 'NO_PASSKEY_FACTOR',
    });
  });

  it('given a Google-only session, when it calls each of the six BOOTSTRAP_ALLOWED names, then every one is allowed (AC 2)', async () => {
    const { sessionId, rawToken } = await insertAdminSession({
      adminUserId,
      factorsJson: GOOGLE_ONLY,
    });
    // The suite ITERATES the exported constant: a seventh bootstrap name is asserted the moment
    // somebody adds it, and cannot be added without a spec noticing.
    expect(BOOTSTRAP_ALLOWED).toHaveLength(6);

    for (const name of BOOTSTRAP_ALLOWED) {
      const context = await guardFor({})({ name, mutating: true }, requestFor(rawToken));
      expect(context).toStrictEqual({
        adminUserId,
        sessionId,
        role: 'OWNER',
        ip: '203.0.113.10',
        userAgent: 'Fixture/1.0',
        mode: 'CONSOLE',
        // Added in 32c: the gate now carries the DB-read factors and the subject type so the
        // write kernel's `deriveMode` works from real session facts, not a hand-written assertion.
        factors: GOOGLE_ONLY,
        subjectType: 'ADMIN',
      });
    }

    // Six allows write no ledger rows: the gate logs DENIALS, not permission.
    expect(await readAuditRows(adminUserId)).toHaveLength(0);
  });

  it('given a read, when a Google-only session calls it, then reads are not gated here', async () => {
    const { rawToken } = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    await expect(guardFor({})(READ_SPEC, requestFor(rawToken))).resolves.toMatchObject({
      mode: 'CONSOLE',
    });
  });

  // ---- AC 3: step-up ------------------------------------------------------------------------

  describe('step-up is enforced by the server (AC 3, SEC-231, AC-S4)', () => {
    async function fullyAuthenticated(stepUpAt: Record<string, string>) {
      await insertAdminCredentials(adminUserId, 2);
      await consoleDatabase.db.execute(
        sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
      );
      return insertAdminSession({
        adminUserId,
        factorsJson: { google: true, passkey: true, stepUpAt },
      });
    }

    it('given a step-up 14:59 old, when a guarded action is called, then it is allowed', async () => {
      const { rawToken } = await fullyAuthenticated({
        PRICE: new Date(NOW.getTime() - (14 * MINUTE_MS + 59_000)).toISOString(),
      });
      await expect(guardFor({})(GUARDED_SPEC, requestFor(rawToken))).resolves.toMatchObject({
        adminUserId,
      });
    });

    it('given a step-up 15:01 old, when a guarded action is called, then it is denied STEP_UP_REQUIRED', async () => {
      const { rawToken } = await fullyAuthenticated({
        PRICE: new Date(NOW.getTime() - (15 * MINUTE_MS + 1_000)).toISOString(),
      });
      const error = await denialOf(guardFor({})(GUARDED_SPEC, requestFor(rawToken)));
      expect(error.body).toStrictEqual({ error: 'STEP_UP_REQUIRED' });
    });

    it('given a fresh PRICE step-up, when a REFUND action is called, then the class does not carry over', async () => {
      const { rawToken } = await fullyAuthenticated({ PRICE: NOW.toISOString() });
      const error = await denialOf(
        guardFor({})(
          { name: 'order.refund', mutating: true, guarded: 'REFUND' },
          requestFor(rawToken),
        ),
      );
      expect(error.body).toStrictEqual({ error: 'STEP_UP_REQUIRED' });
    });

    it('given an empty stepUpAt map, when a guarded action is called, then it is denied', async () => {
      const { rawToken } = await fullyAuthenticated({});
      const error = await denialOf(guardFor({})(GUARDED_SPEC, requestFor(rawToken)));
      expect(error.body).toStrictEqual({ error: 'STEP_UP_REQUIRED' });
    });

    it('given ADMIN_STEPUP_TTL_MINUTES = 0, when a guarded action is called, then it is denied even though the button is visible (SEC-231)', async () => {
      const { rawToken } = await fullyAuthenticated({ PRICE: NOW.toISOString() });
      const error = await denialOf(
        guardFor({ stepUpTtlMinutes: 0 })(GUARDED_SPEC, requestFor(rawToken)),
      );
      expect(error.body).toStrictEqual({ error: 'STEP_UP_REQUIRED' });
    });

    it('given a forged FUTURE step-up instant, when a guarded action is called, then it is denied', async () => {
      const { rawToken } = await fullyAuthenticated({
        PRICE: new Date(NOW.getTime() + HOUR_MS).toISOString(),
      });
      const error = await denialOf(guardFor({})(GUARDED_SPEC, requestFor(rawToken)));
      expect(error.body).toStrictEqual({ error: 'STEP_UP_REQUIRED' });
    });

    it('given a recovery code redeemed an hour ago, when a PRICE action is called, then RECOVERY_COOLDOWN and its until are disclosed (AC 9)', async () => {
      const usedAt = new Date(NOW.getTime() - HOUR_MS);
      const { rawToken } = await fullyAuthenticated({ PRICE: NOW.toISOString() });
      await insertUsedRecoveryCode(adminUserId, usedAt);

      const error = await denialOf(guardFor({})(GUARDED_SPEC, requestFor(rawToken)));

      expect(error.body).toStrictEqual({
        error: 'RECOVERY_COOLDOWN',
        until: new Date(usedAt.getTime() + 24 * HOUR_MS).toISOString(),
      });
    });

    it('given a forged factorsJson, when it claims a fresh step-up in a shape nothing wrote, then it default-denies', async () => {
      await insertAdminCredentials(adminUserId, 2);
      await consoleDatabase.db.execute(
        sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
      );
      const { rawToken } = await insertAdminSession({
        adminUserId,
        // `passkey` as a string and a step-up class that does not exist. Both are refused by the
        // Zod parse at the boundary, so the whole object becomes DENIED_FACTORS.
        factorsJson: { google: true, passkey: 'true', stepUpAt: { EVERYTHING: NOW.toISOString() } },
      });

      const error = await denialOf(guardFor({})(GUARDED_SPEC, requestFor(rawToken)));
      expect(error.body).toStrictEqual({ error: OPAQUE_DENIAL_CODE });

      const rows = await readAuditRows(adminUserId);
      expect(rows[0]?.afterJson?.code).toBe('NO_PASSKEY_FACTOR');
    });
  });

  // ---- AC 4: the cookie and the token --------------------------------------------------------

  it('given a sign-in, when the token rotates, then the value changes and Session.id does not (AC 4)', async () => {
    const { sessionId, rawToken } = await insertAdminSession({
      adminUserId,
      factorsJson: GOOGLE_ONLY,
    });

    // The raw token is never in the table — a SELECT on `tokenHash` for the cookie value is empty.
    expect(await countSessionsWithTokenHash(rawToken)).toBe(0);

    const rotated = await rotateSessionToken(sessionId);
    expect(rotated.rawToken).not.toBe(rawToken);
    expect(await countSessionsWithTokenHash(rotated.rawToken)).toBe(0);

    // No session fixation: the OLD token is dead, the NEW one names the SAME row.
    expect(await loadAdminSession(rawToken, NOW)).toBeNull();
    expect((await loadAdminSession(rotated.rawToken, NOW))?.sessionId).toBe(sessionId);

    const rows = await readSessionRows(adminUserId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(sessionId);
  });

  // ---- AC 5, AC 6: the clocks and revocation -------------------------------------------------

  it('given the 8 h absolute ceiling, when it passes, then the next request is unauthenticated (AC 5)', async () => {
    const { rawToken } = await insertAdminSession({
      adminUserId,
      factorsJson: GOOGLE_ONLY,
      expiresAt: new Date(NOW.getTime() + 1_000),
      lastSeenAt: NOW,
    });

    await expect(
      guardFor({ now: NOW })({ name: 'session.signOut', mutating: true }, requestFor(rawToken)),
    ).resolves.toMatchObject({ adminUserId });

    const later = new Date(NOW.getTime() + 2_000);
    const error = await denialOf(
      guardFor({ now: later })({ name: 'session.signOut', mutating: true }, requestFor(rawToken)),
    );
    expect(error.body).toStrictEqual({ error: OPAQUE_DENIAL_CODE });
    // Unauthenticated ⇒ counted, not logged.
    expect(await readAuditRows(adminUserId)).toHaveLength(0);
  });

  it('given the 60 min idle ceiling, when it passes, then the next request is unauthenticated (AC 5)', async () => {
    const { rawToken } = await insertAdminSession({
      adminUserId,
      factorsJson: GOOGLE_ONLY,
      lastSeenAt: NOW,
    });

    const justInside = new Date(NOW.getTime() + ADMIN_SESSION_IDLE_MINUTES * MINUTE_MS - 1_000);
    await expect(
      guardFor({ now: justInside })(
        { name: 'session.signOut', mutating: true },
        requestFor(rawToken),
      ),
    ).resolves.toMatchObject({ adminUserId });

    // The allow above touched `lastSeenAt`, so idle is measured from there — push past it.
    const past = new Date(justInside.getTime() + ADMIN_SESSION_IDLE_MINUTES * MINUTE_MS + 1_000);
    const error = await denialOf(
      guardFor({ now: past })({ name: 'session.signOut', mutating: true }, requestFor(rawToken)),
    );
    expect(error.body).toStrictEqual({ error: OPAQUE_DENIAL_CODE });
  });

  it('given a revoked session, when the next request arrives, then it is unauthenticated immediately (AC 6)', async () => {
    const { sessionId, rawToken } = await insertAdminSession({
      adminUserId,
      factorsJson: GOOGLE_ONLY,
    });
    await consoleDatabase.dbUnpooled.execute(
      sql`UPDATE "Session" SET "revokedAt" = now() WHERE "id" = ${sessionId}`,
    );

    const error = await denialOf(
      guardFor({})({ name: 'session.signOut', mutating: true }, requestFor(rawToken)),
    );
    expect(error.body).toStrictEqual({ error: OPAQUE_DENIAL_CODE });
    expect(await readAuditRows(adminUserId)).toHaveLength(0);
  });

  it('given a deactivated AdminUser, when she calls anything at all, then even a read is denied', async () => {
    const { rawToken } = await insertAdminSession({ adminUserId, factorsJson: FULL_FACTORS });
    await consoleDatabase.db.execute(
      sql`UPDATE "AdminUser" SET "isActive" = false WHERE "id" = ${adminUserId}`,
    );

    const error = await denialOf(guardFor({})(READ_SPEC, requestFor(rawToken)));
    expect(error.body).toStrictEqual({ error: OPAQUE_DENIAL_CODE });
    expect((await readAuditRows(adminUserId))[0]?.afterJson?.code).toBe('INACTIVE_ADMIN');
  });

  // ---- AC 8: the ledger is not a DoS surface -------------------------------------------------

  it('given an unauthenticated call, when it hits a known action id, then ZERO rows are written and the counter increments (AC-S1)', async () => {
    const recorder: Recorder = { keys: [] };

    await denialOf(guardFor({ recorder })(MUTATING_SPEC, requestFor(null)));
    await denialOf(guardFor({ recorder })(MUTATING_SPEC, requestFor('not-a-real-token')));

    // Counted, not logged: the burst counter moved twice and the ledger did not move at all.
    expect(recorder.keys).toStrictEqual(['203.0.113.10', '203.0.113.10']);
    expect(await readAuditRows(adminUserId)).toHaveLength(0);
    // An unauthenticated caller has no principal, so any row it managed to write would carry a
    // NULL `actorId`. Counting exactly that shape — rather than every row in the table — keeps
    // the assertion true when the other db-backed specs are running beside this one.
    expect(await actorlessDenialRows()).toBe(0);
  });

  it(
    'given 10,000 identical AUTHENTICATED denials in one minute, when they land, then exactly ONE AuditLog row exists (AC-S1b)',
    { timeout: 600_000 },
    async () => {
      const { rawToken } = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
      // `denialFloorMs: 0` here and ONLY here: the production floor is 400 ms and the spec below
      // asserts it. Ten thousand 400 ms sleeps is over an hour, which is not a test.
      const guard = guardFor({ denialFloorMs: 0 });
      const request = requestFor(rawToken);

      // The FIRST denial alone, so the row every later one must dedupe against already exists.
      await denialOf(guard(MUTATING_SPEC, request));

      // The remaining 9,999 TEN AT A TIME. Ten is the pooled client's own connection ceiling, so
      // this file cannot open more than it would anyway — and ten callers checking the dedupe
      // window at the same instant is a STRICTER test than a sequential loop, because it is the
      // race a stuck client actually produces. A fully sequential loop was tried and takes long
      // enough under full-suite load to exceed any sane timeout.
      const remaining = 9_999;
      const batchSize = 10;
      for (let sent = 0; sent < remaining; sent += batchSize) {
        await Promise.all(
          Array.from({ length: Math.min(batchSize, remaining - sent) }, async () =>
            denialOf(guard(MUTATING_SPEC, request)),
          ),
        );
      }

      const rows: AuditRow[] = await readAuditRows(adminUserId);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.afterJson).toStrictEqual({
        action: MUTATING_SPEC.name,
        code: 'NO_PASSKEY_FACTOR',
      });
    },
  );

  it('given a denial in the NEXT minute, when it lands, then a second row is written', async () => {
    const { rawToken } = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });

    // The window is the CALENDAR minute, so the test anchors itself to one — otherwise "now" and
    // "now + 59 s" straddle a boundary roughly one run in every sixty and the spec flakes.
    const minuteStart = new Date(Math.floor(NOW.getTime() / MINUTE_MS) * MINUTE_MS);

    await denialOf(guardFor({ now: minuteStart })(MUTATING_SPEC, requestFor(rawToken)));
    await denialOf(
      guardFor({ now: new Date(minuteStart.getTime() + 59_000) })(
        MUTATING_SPEC,
        requestFor(rawToken),
      ),
    );
    expect(await readAuditRows(adminUserId)).toHaveLength(1);

    await denialOf(
      guardFor({ now: new Date(minuteStart.getTime() + MINUTE_MS) })(
        MUTATING_SPEC,
        requestFor(rawToken),
      ),
    );
    expect(await readAuditRows(adminUserId)).toHaveLength(2);
  });

  it('given a DIFFERENT action denied in the same minute, when it lands, then it gets its own row', async () => {
    const { rawToken } = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });

    await denialOf(guardFor({})(MUTATING_SPEC, requestFor(rawToken)));
    await denialOf(guardFor({})({ name: 'product.delete', mutating: true }, requestFor(rawToken)));

    const actions = (await readAuditRows(adminUserId)).map((row) => row.afterJson?.action);
    expect(actions.sort()).toStrictEqual(['product.delete', 'product.updateTitle']);
  });

  // ---- AC 9: the denial is uniform -----------------------------------------------------------

  it('given four different reasons to refuse a not-fully-authenticated caller, when each is refused, then the answers are byte-identical (AC 9)', async () => {
    const otherAdminId = await insertAdminUser({ isActive: true });
    try {
      const { rawToken: googleOnly } = await insertAdminSession({
        adminUserId,
        factorsJson: GOOGLE_ONLY,
      });
      const { rawToken: setupIncomplete } = await insertAdminSession({
        adminUserId,
        factorsJson: FULL_FACTORS,
      });
      const { rawToken: inactive } = await insertAdminSession({
        adminUserId: otherAdminId,
        factorsJson: FULL_FACTORS,
      });
      await consoleDatabase.db.execute(
        sql`UPDATE "AdminUser" SET "isActive" = false WHERE "id" = ${otherAdminId}`,
      );

      const bodies = await Promise.all(
        [null, googleOnly, setupIncomplete, inactive].map(async (token) =>
          JSON.stringify((await denialOf(guardFor({})(GUARDED_SPEC, requestFor(token)))).body),
        ),
      );

      expect(new Set(bodies).size).toBe(1);
      expect(bodies[0]).toBe(JSON.stringify({ error: OPAQUE_DENIAL_CODE }));
    } finally {
      await deleteAdminFixtures(otherAdminId);
    }
  });

  it('given a fully-authenticated caller and a code that should be unreachable for one, when the body is built, then it still discloses nothing', () => {
    // The two DEFENSIVE branches of `denialBodyFor`, pinned directly. Neither is reachable
    // through the gate today; both are one refactor away from being reachable, and the answer
    // must be the opaque one when they are.
    expect(denialBodyFor('SETUP_INCOMPLETE', undefined, true)).toStrictEqual({
      error: OPAQUE_DENIAL_CODE,
    });
    expect(denialBodyFor('RECOVERY_COOLDOWN', undefined, true)).toStrictEqual({
      error: OPAQUE_DENIAL_CODE,
    });
    expect(denialBodyFor('STEP_UP_REQUIRED', undefined, false)).toStrictEqual({
      error: OPAQUE_DENIAL_CODE,
    });
  });

  it('given a request that carried no forwarding header and no user-agent, when it is denied, then the unknown sentinel is used', async () => {
    const recorder: Recorder = { keys: [] };
    const { rawToken } = await insertAdminSession({
      adminUserId,
      factorsJson: GOOGLE_ONLY,
      ip: 'unknown',
      userAgent: 'unknown',
    });

    const error = await denialOf(
      guardFor({ recorder })(MUTATING_SPEC, requestFor(rawToken, { ip: null, userAgent: null })),
    );

    expect(error.body).toStrictEqual({ error: OPAQUE_DENIAL_CODE });
    expect(recorder.keys).toStrictEqual([]); // authenticated: counted nowhere, logged once
    const rows = await readAuditRows(adminUserId);
    expect(rows).toHaveLength(1);
    // Nothing drifted: the stored pair is already the sentinel, so neither half changed.
    const sessions = await readSessionRows(adminUserId);
    expect(sessions[0]?.ip).toBe('unknown');
  });

  it('given an anonymous call with no forwarding header, when it is refused, then the burst counter still gets a key', async () => {
    const recorder: Recorder = { keys: [] };
    await denialOf(guardFor({ recorder })(MUTATING_SPEC, requestFor(null, { ip: null })));
    expect(recorder.keys).toStrictEqual(['unknown']);
  });

  it('given a live session whose AdminUser row has been soft-deleted, when it calls anything, then it is unauthenticated and the ledger stays empty', async () => {
    const { rawToken } = await insertAdminSession({ adminUserId, factorsJson: FULL_FACTORS });
    // DM-04: a soft-deleted row is not a row. The principal cannot be built, so there is no
    // principal to attribute a denial to — which makes this the UNAUTHENTICATED path.
    await consoleDatabase.dbUnpooled.execute(
      sql`UPDATE "AdminUser" SET "deletedAt" = now() WHERE "id" = ${adminUserId}`,
    );

    const recorder: Recorder = { keys: [] };
    const error = await denialOf(guardFor({ recorder })(READ_SPEC, requestFor(rawToken)));

    expect(error.body).toStrictEqual({ error: OPAQUE_DENIAL_CODE });
    expect(recorder.keys).toStrictEqual(['203.0.113.10']);
    expect(await readAuditRows(adminUserId)).toHaveLength(0);

    await consoleDatabase.dbUnpooled.execute(
      sql`UPDATE "AdminUser" SET "deletedAt" = NULL WHERE "id" = ${adminUserId}`,
    );
  });

  it('given a database that cannot answer, when a valid session calls anything, then it is refused — an outage is not permission', async () => {
    const { rawToken } = await insertAdminSession({ adminUserId, factorsJson: FULL_FACTORS });
    const recorder: Recorder = { keys: [] };

    const guard = createAdminGuard({
      now: () => NOW,
      denialFloorMs: 0,
      recordFailedAdminLoginBurst: async (key: string) => {
        recorder.keys.push(key);
        return Promise.resolve(1);
      },
      shouldWriteSessionDriftAlert: async () => Promise.resolve(false),
      loadSession: () => Promise.reject(new Error('Postgres is unreachable')),
    });

    const error = await denialOf(guard(READ_SPEC, requestFor(rawToken)));

    // `SEC-238`'s posture on this path: fail CLOSED, opaquely, and count it.
    expect(error.body).toStrictEqual({ error: OPAQUE_DENIAL_CODE });
    expect(recorder.keys).toStrictEqual(['203.0.113.10']);
    expect(await readAuditRows(adminUserId)).toHaveLength(0);
  });

  it('given the production floor, when an opaque denial is refused, then it does not resolve early', async () => {
    expect(ADMIN_DENIAL_FLOOR_MS).toBe(400);
    const { rawToken } = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });

    const startedAt = Date.now();
    await denialOf(createAdminGuard({ now: () => NOW })(MUTATING_SPEC, requestFor(rawToken)));
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(ADMIN_DENIAL_FLOOR_MS);
  });

  it('given a slow denial path, when the floor is applied, then it is a DEADLINE and not an added delay', async () => {
    // The oracle this pins: a flat `sleep(400)` AFTER the work makes a denial that ran four
    // queries measurably slower than one that ran none, and "which of these two cookies names a
    // real session" is exactly what `SEC-228` says a stranger must not be able to time. The floor
    // is therefore measured from the FIRST line of the gate, so 200 ms of work costs nothing
    // extra. Injected latency rather than real query time, so the assertion cannot flake.
    const slowWork = 200;
    const guard = createAdminGuard({
      now: () => NOW,
      loadSession: async () => {
        await new Promise((resolve) => setTimeout(resolve, slowWork));
        return null;
      },
      recordFailedAdminLoginBurst: async () => Promise.resolve(1),
    });

    const startedAt = Date.now();
    await denialOf(guard(MUTATING_SPEC, requestFor('anything')));
    const elapsed = Date.now() - startedAt;

    expect(elapsed).toBeGreaterThanOrEqual(ADMIN_DENIAL_FLOOR_MS);
    // Generous head-room for a loaded CI box, and still far below the 600 ms an additive delay
    // would produce.
    expect(elapsed).toBeLessThan(ADMIN_DENIAL_FLOOR_MS + slowWork - 50);
  });

  // ---- AC 10: SEC-232 drift ------------------------------------------------------------------

  describe('SEC-232 drift (AC 10)', () => {
    it('given BOTH the ip and the user-agent changed, when the request lands, then the session survives, step-ups are cleared and ONE alert is written', async () => {
      await insertAdminCredentials(adminUserId, 2);
      await consoleDatabase.db.execute(
        sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
      );
      const { sessionId, rawToken } = await insertAdminSession({
        adminUserId,
        factorsJson: { google: true, passkey: true, stepUpAt: { PRICE: NOW.toISOString() } },
        ip: '203.0.113.10',
        userAgent: 'Chrome/1',
      });

      const drifted = requestFor(rawToken, { ip: '198.51.100.9', userAgent: 'Safari/2' });
      // A guarded action is denied, because the fresh PRICE step-up has just been cleared.
      const error = await denialOf(guardFor({})(GUARDED_SPEC, drifted));
      expect(error.body).toStrictEqual({ error: 'STEP_UP_REQUIRED' });

      const rows = await readSessionRows(adminUserId);
      // NOT revoked — SEC-232 is explicit that locking her out is the worse bug.
      expect(rows[0]?.revokedAt).toBeNull();
      expect(rows[0]?.factorsJson.stepUpAt).toStrictEqual({});
      expect(rows[0]?.ip).toBe('198.51.100.9');
      expect(rows[0]?.userAgent).toBe('Safari/2');

      const alerts = await readAlertRows(adminUserId);
      expect(alerts).toHaveLength(1);
      expect(alerts[0]?.type).toBe('NEW_DEVICE_SIGNIN');
      expect(alerts[0]?.channel).toBe('EMAIL');
      expect(alerts[0]?.sentAt).toBeNull();
      expect(alerts[0]?.payloadJson).toStrictEqual({
        adminUserId,
        sessionId,
        reason: 'SESSION_DRIFT',
      });
    });

    it('given a second drifting request in the same hour, when it lands, then no second alert is written', async () => {
      const { rawToken } = await insertAdminSession({
        adminUserId,
        factorsJson: FULL_FACTORS,
        ip: '203.0.113.10',
        userAgent: 'Chrome/1',
      });

      await denialOf(
        guardFor({ driftAlert: true })(
          MUTATING_SPEC,
          requestFor(rawToken, { ip: '198.51.100.9', userAgent: 'Safari/2' }),
        ),
      );
      // The limiter — phase 30's, one per session per hour — says no the second time.
      await denialOf(
        guardFor({ driftAlert: false })(
          MUTATING_SPEC,
          requestFor(rawToken, { ip: '198.51.100.10', userAgent: 'Safari/3' }),
        ),
      );

      expect(await readAlertRows(adminUserId)).toHaveLength(1);
    });

    it.each([
      ['only the ip changed', { ip: '198.51.100.9', userAgent: 'Chrome/1' }],
      ['only the user-agent changed', { ip: '203.0.113.10', userAgent: 'Safari/2' }],
    ])('given %s, when the request lands, then nothing happens', async (_label, incoming) => {
      await insertAdminCredentials(adminUserId, 2);
      await consoleDatabase.db.execute(
        sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
      );
      const stepUpAt = { PRICE: NOW.toISOString() };
      const { rawToken } = await insertAdminSession({
        adminUserId,
        factorsJson: { google: true, passkey: true, stepUpAt },
        ip: '203.0.113.10',
        userAgent: 'Chrome/1',
      });

      // The guarded action still passes — the step-up was NOT cleared.
      await expect(
        guardFor({})(GUARDED_SPEC, requestFor(rawToken, incoming)),
      ).resolves.toMatchObject({ adminUserId });

      const rows = await readSessionRows(adminUserId);
      expect(rows[0]?.factorsJson.stepUpAt).toStrictEqual(stepUpAt);
      expect(rows[0]?.ip).toBe('203.0.113.10');
      expect(rows[0]?.userAgent).toBe('Chrome/1');
      expect(await readAlertRows(adminUserId)).toHaveLength(0);
    });
  });

  // ---- AC 11: the new-device alert -----------------------------------------------------------

  describe('NEW_DEVICE_SIGNIN at mint (AC 11)', () => {
    it('given a user-agent and IP prefix no live session has, when she signs in, then ONE unsent EMAIL alert is written', async () => {
      await mintAdminSession({
        adminUserId,
        ip: '203.0.113.10',
        userAgent: 'Chrome/1',
        city: 'Bengaluru',
      });

      const alerts = await readAlertRows(adminUserId);
      expect(alerts).toHaveLength(1);
      expect(alerts[0]?.type).toBe('NEW_DEVICE_SIGNIN');
      expect(alerts[0]?.channel).toBe('EMAIL');
      expect(alerts[0]?.sentAt).toBeNull();
      expect(alerts[0]?.payloadJson.reason).toBe('SIGN_IN');

      const rows = await readSessionRows(adminUserId);
      expect(rows[0]?.city).toBe('Bengaluru');
    });

    it('given a sign-in matching a live session’s user-agent and 24-bit network, when she signs in, then no alert is written', async () => {
      await insertAdminSession({
        adminUserId,
        factorsJson: GOOGLE_ONLY,
        ip: '203.0.113.10',
        userAgent: 'Chrome/1',
      });

      await mintAdminSession({ adminUserId, ip: '203.0.113.222', userAgent: 'Chrome/1' });

      expect(await readAlertRows(adminUserId)).toHaveLength(0);
    });

    it('given no geo header, when she signs in, then the city is honestly blank', async () => {
      await mintAdminSession({ adminUserId, ip: '203.0.113.10', userAgent: 'Chrome/1' });
      const rows = await readSessionRows(adminUserId);
      expect(rows[0]?.city).toBeNull();
    });
  });

  // ---- AC 12: no plaintext -------------------------------------------------------------------

  it('given the whole suite, when the ledger is read back, then no session token appears in it (AC 12)', async () => {
    const { rawToken } = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    await denialOf(guardFor({})(MUTATING_SPEC, requestFor(rawToken)));

    const serialised = JSON.stringify(await readAuditRows(adminUserId));
    expect(serialised).not.toContain(rawToken);
    expect(serialised).not.toContain('__Host-admin_session');
    expect(JSON.stringify(await readAlertRows(adminUserId))).not.toContain(rawToken);
  });
});

/**
 * Gate-denial rows with no actor behind them. There must never be one: `admin.actionDenied` is
 * written only for an AUTHENTICATED principal, and nothing else in the build writes that action.
 */
async function actorlessDenialRows(): Promise<number> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT count(*)::int AS "count" FROM "AuditLog"
        WHERE "actorId" IS NULL AND "action" = 'admin.actionDenied'`,
  );
  return (result.rows[0] as { count: number }).count;
}
