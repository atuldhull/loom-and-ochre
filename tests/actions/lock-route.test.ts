import { newId } from '@repo/core';
import { readLockdown, writeLockdown, UNLOCKED } from '@repo/db/repositories/admin-lockdown';
import { createAdminSessionStore } from '@repo/db/repositories/admin-session';
import type { Tx as DbTx } from '@repo/db/human-codes';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { GET } from '../../apps/console/src/app/api/lock/route';
import { consoleDatabase } from '../../apps/console/src/server/database';
import { mintLockUrl, verifyLockLinkToken } from '../../apps/console/src/server/lock-link';
import { lockLinkTransaction } from '../../apps/console/src/server/lock-studio';
import { closeConsolePools, deleteAdminFixtures, insertAdminUser } from '../console/helpers/admin-session-fixtures';

/**
 * Phase 33g §5 — the alert lock link, against a REAL Postgres. **The GET writes nothing** (mail
 * scanners prefetch it); the **POST is the only writer**, session-less, burning in Postgres.
 *
 * The POST commits a GLOBAL lock, so its effects are exercised through `lockLinkTransaction` in a
 * ROLLED-BACK console savepoint — committing a lock in the parallel `actions` project would freeze
 * every other spec. The GET path is read-only, so it is called directly. Redis is UNCONFIGURED in
 * this project, so a passing POST is itself the proof that the lock path never needs Redis (AC 5).
 */

let adminUserId: string;

beforeEach(async () => {
  adminUserId = await insertAdminUser({ isActive: true });
});

afterEach(async () => {
  await deleteAdminFixtures(adminUserId);
});

afterAll(async () => {
  await closeConsolePools();
});

/** The token out of a freshly minted lock URL (bound to `alertEventId`). */
function mintToken(alertEventId: string): string {
  const url = mintLockUrl(alertEventId);
  return new URL(url).searchParams.get('token') ?? '';
}

/** Insert a committed AlertEvent (cleaned up by `deleteAdminFixtures` via `payloadJson.adminUserId`). */
async function insertAlertEvent(): Promise<string> {
  const id = newId();
  await consoleDatabase.db.execute(sql`
    INSERT INTO "AlertEvent" ("id", "type", "channel", "payloadJson")
    VALUES (${id}, 'PRICE_CHANGE', 'EMAIL', ${JSON.stringify({ adminUserId })}::jsonb)
  `);
  return id;
}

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

// ── AC 1 — the GET is safe to prefetch: it writes NOTHING ────────────────────────────────────────

describe('GET /api/lock (AC 1)', () => {
  it('a mail-scanner GET renders the button and burns nothing', async () => {
    const alertEventId = await insertAlertEvent();
    const token = mintToken(alertEventId);

    const response = await GET(new Request(`https://console.example/api/lock?token=${encodeURIComponent(token)}`));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const html = await response.text();
    expect(html).toContain('Lock the studio');
    expect(html).toContain('<form method="post"');

    // Nothing was burned — the token is still unused (the whole point of a safe GET).
    const after = await consoleDatabase.db.execute(
      sql`SELECT "lockTokenUsedAt" FROM "AlertEvent" WHERE "id" = ${alertEventId}`,
    );
    expect((after.rows as unknown as readonly { lockTokenUsedAt: string | null }[])[0]?.lockTokenUsedAt).toBeNull();
  });

  it('an expired/garbled token renders an honest page with NO button', async () => {
    const response = await GET(new Request('https://console.example/api/lock?token=not-a-real-token'));
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html.toLowerCase()).toContain('expired');
    expect(html).not.toContain('<form method="post"');
  });

  it('the minted token verifies and is bound to its alertEventId', () => {
    const alertEventId = newId();
    const result = verifyLockLinkToken(mintToken(alertEventId));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.alertEventId).toBe(alertEventId);
  });
});

// ── AC 2/3/4/5 — the POST locks (session-less), burns in Postgres, and is single-use ─────────────

describe('the lock-link POST transaction (AC 2/4/5, rolled-back savepoint)', () => {
  it('a fresh token locks: burns lockTokenUsedAt, revokes sessions, writes ONE audit row, fires KILL_SWITCH_USED source ALERT_LINK', async () => {
    await inConsoleSavepoint(async (tx) => {
      const alertEventId = newId();
      await tx.execute(sql`
        INSERT INTO "AlertEvent" ("id", "type", "channel", "payloadJson")
        VALUES (${alertEventId}, 'PRICE_CHANGE', 'EMAIL', ${JSON.stringify({ adminUserId })}::jsonb)
      `);
      // A live admin session, so the SEC-242 revoke has something to act on.
      await createAdminSessionStore(tx).insert({
        adminUserId,
        tokenHash: `hash-${newId()}`,
        mode: 'OWNER_CONSOLE',
        factorsJson: { google: true, passkey: true, stepUpAt: {} },
        ip: '203.0.113.5',
        userAgent: 'phone/1.0',
        expiresAt: new Date(Date.now() + 3_600_000),
        lastSeenAt: new Date(),
      });

      const at = new Date();
      const outcome = await lockLinkTransaction(tx, { alertEventId, at, ip: '203.0.113.5', userAgent: 'phone/1.0' });
      expect(outcome).toBe('LOCKED');

      const state = await readLockdown(tx);
      expect(state.locked).toBe(true);
      expect(state.source).toBe('ALERT_LINK');
      expect(state.lockedBy).toBeNull();

      const burned = await tx.execute(
        sql`SELECT "lockTokenUsedAt" FROM "AlertEvent" WHERE "id" = ${alertEventId}`,
      );
      expect((burned.rows as unknown as readonly { lockTokenUsedAt: string | null }[])[0]?.lockTokenUsedAt).not.toBeNull();

      const sessions = await tx.execute(
        sql`SELECT "revokedAt" FROM "Session" WHERE "subjectId" = ${adminUserId}`,
      );
      const sessionRows = sessions.rows as unknown as readonly { revokedAt: string | null }[];
      expect(sessionRows.length).toBeGreaterThanOrEqual(1);
      expect(sessionRows.every((s) => s.revokedAt !== null)).toBe(true);

      const audit = await tx.execute(
        sql`SELECT "actorType", "entityType", "action" FROM "AuditLog"
            WHERE "action" = 'admin.lockStudio' AND "entityType" = 'Setting' AND "actorType" = 'SYSTEM'
              AND "at" = ${at}`,
      );
      expect((audit.rows as unknown[]).length).toBe(1);

      const alerts = await tx.execute(
        // Scoped to THIS call's rows via the unique `at` in the payload — the shared DB may hold
        // KILL_SWITCH_USED rows from other work (a bare type filter would be a flake).
        sql`SELECT "channel", "payloadJson"->>'outcome' AS "outcome", "payloadJson"->>'source' AS "source"
            FROM "AlertEvent" WHERE "type" = 'KILL_SWITCH_USED' AND "payloadJson"->>'at' = ${at.toISOString()}`,
      );
      const alertRows = alerts.rows as unknown as readonly { channel: string; outcome: string; source: string }[];
      expect(alertRows.map((a) => a.channel).sort()).toEqual(['EMAIL', 'PHONE_CALL']);
      expect(alertRows.every((a) => a.outcome === 'LOCKED' && a.source === 'ALERT_LINK')).toBe(true);
    });
  });

  it('a spent token is a no-op SUCCESS while still locked, and REFUSED once unlocked', async () => {
    await inConsoleSavepoint(async (tx) => {
      const alertEventId = newId();
      // Already burned.
      await tx.execute(sql`
        INSERT INTO "AlertEvent" ("id", "type", "channel", "payloadJson", "lockTokenUsedAt")
        VALUES (${alertEventId}, 'PRICE_CHANGE', 'EMAIL', ${JSON.stringify({ adminUserId })}::jsonb, now())
      `);

      // Studio locked → double-tap is a no-op success.
      await writeLockdown(
        tx,
        { locked: true, lockedAt: new Date().toISOString(), lockedBy: null, source: 'ALERT_LINK', reason: null, unlockedAt: null },
        null,
      );
      expect(await lockLinkTransaction(tx, { alertEventId, at: new Date(), ip: null, userAgent: null })).toBe('ALREADY_LOCKED');

      // Studio since unlocked → the spent credential is refused.
      await writeLockdown(tx, UNLOCKED, null);
      expect(await lockLinkTransaction(tx, { alertEventId, at: new Date(), ip: null, userAgent: null })).toBe('SPENT');
    });
  });

  it('a token bound to an alert that does not exist is INVALID', async () => {
    await inConsoleSavepoint(async (tx) => {
      expect(await lockLinkTransaction(tx, { alertEventId: newId(), at: new Date(), ip: null, userAgent: null })).toBe('INVALID');
    });
  });
});
