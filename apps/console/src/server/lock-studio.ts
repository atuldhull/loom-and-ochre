import 'server-only';

import { newId } from '@repo/core';
import type { Tx } from '@repo/core/actions';
import {
  readLockdown,
  readLockdownSettingId,
  writeLockdown,
  type LockdownState,
} from '@repo/db/repositories/admin-lockdown';
import {
  createAdminSessionStore,
  type Executor as SessionExecutor,
} from '@repo/db/repositories/admin-session';
import { insertAuditRow } from '@repo/db/repositories/audit';
import { sql } from 'drizzle-orm';

import { createAdminAlertWriter } from './alerts';

/**
 * apps/console/src/server/lock-studio — the ONE lock routine, reached by TWO triggers (phase 33f +
 * 33g; `SEC-242`/`SEC-243`, X-24-01). There is never a parallel write path (D4): both the guarded
 * Console action (`admin.lockStudio`, 33f) and the session-less alert LINK (33g's POST route) call
 * `lockStudioCore` inside their OWN transaction, and each writes its OWN `AuditLog` row (the kernel
 * for the action; the route by hand, since it has no kernel). This function performs the effect and
 * nothing about the ledger.
 *
 * The effect: set `Setting.adminLockdown` locked (idempotent — a re-lock changes nothing and starts
 * no alert), **revoke EVERY admin session** (`SEC-242`), and fire `KILL_SWITCH_USED` on both channels
 * with a LOCKED outcome (`SEC-250`). It does NOT close the shop — the storefront writes through a
 * separate kernel that never reads the lockdown (33f).
 */

/** The kernel hands the narrow core `Tx` (execute-only); the stores are query-builder based, and the
 * runtime object is a full Drizzle tx. This is the one place the console layer widens the port back. */
function asStoreExecutor(tx: Tx): SessionExecutor {
  return tx as unknown as SessionExecutor;
}

export type LockStudioCoreResult = {
  /** `true` when this call transitioned unlocked→locked; `false` on an idempotent re-lock. */
  readonly changed: boolean;
  readonly before: LockdownState;
  readonly after: LockdownState;
  /** The `Setting.adminLockdown` row id — the alert-LINK path names it as the `AuditLog` entity. */
  readonly settingId: string | null;
};

export async function lockStudioCore(
  tx: Tx,
  opts: {
    /** The acting owner (Console path), or `null` (the session-less alert LINK). */
    readonly lockedBy: string | null;
    readonly source: 'CONSOLE' | 'ALERT_LINK';
    readonly at: Date;
    readonly ip: string | null;
    readonly userAgent: string | null;
  },
): Promise<LockStudioCoreResult> {
  const before = await readLockdown(tx);

  // Idempotent (SEC-243): locking an already-locked studio succeeds and changes nothing — no second
  // lockedAt, no fresh revocation, no second alert (33d's dedup covers a same-minute re-lock anyway).
  if (before.locked) {
    return { changed: false, before, after: before, settingId: await readLockdownSettingId(tx) };
  }

  const after: LockdownState = {
    locked: true,
    lockedAt: opts.at.toISOString(),
    lockedBy: opts.lockedBy,
    source: opts.source,
    reason: null,
    unlockedAt: null,
  };
  await writeLockdown(tx, after, opts.lockedBy);

  // SEC-242: sign EVERYONE out — including the caller, if she had a session.
  await createAdminSessionStore(asStoreExecutor(tx)).revokeAllAdminSessions(opts.at);

  // KILL_SWITCH_USED, LOCKED, both channels, in this transaction — a rolled-back lock never leaves
  // an alert claiming the studio froze (SEC-250).
  await createAdminAlertWriter(asStoreExecutor(tx)).writeKillSwitchUsed({
    adminUserId: opts.lockedBy,
    outcome: 'LOCKED',
    at: after.lockedAt as string,
    ip: opts.ip,
    userAgent: opts.userAgent,
    source: opts.source,
  });

  return { changed: true, before, after, settingId: await readLockdownSettingId(tx) };
}

/** The outcome of a lock-link POST, mapped to a page by the route. */
export type LockLinkOutcome = 'LOCKED' | 'ALREADY_LOCKED' | 'SPENT' | 'INVALID';

/**
 * Phase 33g — the transactional body of the session-less lock-link POST, extracted so a spec can run
 * it in a ROLLED-BACK savepoint (the lockdown `Setting` is a GLOBAL row; committing a lock in a
 * parallel test would freeze every other spec). The route wraps this in `dbUnpooled.transaction`.
 *
 * Single-use is the Postgres burn (`AlertEvent.lockTokenUsedAt`), FAIL-OPEN — no Redis on the path,
 * so a cache outage can never stop the lock. A spent token is a NO-OP SUCCESS while still locked
 * (a double-tap on a bad signal), and REFUSED once the studio has since been unlocked.
 */
export async function lockLinkTransaction(
  tx: Tx,
  opts: { readonly alertEventId: string; readonly at: Date; readonly ip: string | null; readonly userAgent: string | null },
): Promise<LockLinkOutcome> {
  const found = await tx.execute(
    sql`SELECT "id", "lockTokenUsedAt" FROM "AlertEvent" WHERE "id" = ${opts.alertEventId} LIMIT 1`,
  );
  const alert = (found.rows as unknown as readonly { id: string; lockTokenUsedAt: string | null }[])[0];
  if (alert === undefined) return 'INVALID';

  if (alert.lockTokenUsedAt !== null) {
    // The token is spent. Still-locked ⇒ a harmless double-tap; unlocked-since ⇒ the credential is gone.
    return (await readLockdown(tx)).locked ? 'ALREADY_LOCKED' : 'SPENT';
  }

  // Burn it (the `IS NULL` guard makes a race idempotent), then lock through the shared routine.
  await tx.execute(
    sql`UPDATE "AlertEvent" SET "lockTokenUsedAt" = ${opts.at} WHERE "id" = ${opts.alertEventId} AND "lockTokenUsedAt" IS NULL`,
  );

  const core = await lockStudioCore(tx, {
    lockedBy: null,
    source: 'ALERT_LINK',
    at: opts.at,
    ip: opts.ip,
    userAgent: opts.userAgent,
  });

  // ONE AuditLog row, same transaction — only when a lock actually happened. No kernel (no session),
  // so it is written by hand: a SYSTEM actor, the lockdown `Setting` as the entity.
  if (core.changed && core.settingId !== null) {
    await insertAuditRow(tx, {
      id: newId(),
      at: opts.at,
      actorType: 'SYSTEM',
      actorId: null,
      mode: 'SYSTEM',
      entityType: 'Setting',
      entityId: core.settingId,
      action: 'admin.lockStudio',
      beforeJson: core.before,
      afterJson: core.after,
      reason: 'Locked from an alert link (SEC-241).',
      ip: opts.ip,
      userAgent: opts.userAgent,
      undoesAuditId: null,
      idempotencyKey: null,
    });
  }

  return 'LOCKED';
}
