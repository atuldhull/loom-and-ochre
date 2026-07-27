import { newId } from '@repo/core';
import type { Tx } from '@repo/core/actions';
import { sql } from 'drizzle-orm';

/**
 * db/repositories/admin-lockdown — the `Setting.adminLockdown` row: the KILL SWITCH's state, read
 * by the write kernel on every admin mutation and written by `admin.lockStudio`/`admin.unlockStudio`
 * (phase 33f; PRD §24.5.7 `SEC-242`…`SEC-244`, X-24-01; NN-07 — *a tunable an owner might change
 * lives in `Setting`, not an env var: she has a phone, not a terminal*).
 *
 * **The lockdown is a DATABASE ROW, deliberately.** Postgres is the system of record, so the kernel's
 * check reads it here (fail-OPEN — see `server/lockdown.ts`) and never from Redis: a fail-CLOSED
 * lockdown would turn one cache blip into a total outage of the shop, the exact thing `SEC-242`
 * promises never to happen. **An ABSENT row means UNLOCKED** — a fresh DB does not crash and is not
 * accidentally frozen.
 *
 * `Setting` is a key/value table (`key`, `valueJson`, `scope`), so the whole state rides one
 * `valueJson` object under the GLOBAL key `adminLockdown`. Raw, readable SQL; takes the caller's
 * transaction (or the pooled client) first and opens none of its own, like every repository here.
 */

/** The GLOBAL `Setting` key the lockdown state lives under. Named once so writer and reader agree. */
export const LOCKDOWN_SETTING_KEY = 'adminLockdown';

/**
 * The kill-switch state. `source: 'ALERT_LINK'` exists for **33g** (the one credential-bearing lock
 * link) — the value is in the type now so 33g adds no schema change. `unlockedAt` drives the kernel's
 * 5-minute cool-down after a release (`SEC-244`).
 */
export type LockdownState = {
  readonly locked: boolean;
  readonly lockedAt: string | null;
  readonly lockedBy: string | null;
  readonly source: 'CONSOLE' | 'ALERT_LINK' | null;
  readonly reason: string | null;
  readonly unlockedAt: string | null;
};

/** The honest default when no row exists (a fresh DB) — unlocked, and nothing crashes (AC 7). */
export const UNLOCKED: LockdownState = {
  locked: false,
  lockedAt: null,
  lockedBy: null,
  source: null,
  reason: null,
  unlockedAt: null,
};

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Read the stored jsonb defensively — it re-enters as `unknown` and is treated as hostile. */
function toLockdownState(value: unknown): LockdownState {
  if (value === null || typeof value !== 'object') return UNLOCKED;
  const record = value as Record<string, unknown>;
  const source = record['source'];
  return {
    // Only the literal `true` locks. A missing/garbled `locked` is UNLOCKED — never accidentally frozen.
    locked: record['locked'] === true,
    lockedAt: asString(record['lockedAt']),
    lockedBy: asString(record['lockedBy']),
    source: source === 'CONSOLE' || source === 'ALERT_LINK' ? source : null,
    reason: asString(record['reason']),
    unlockedAt: asString(record['unlockedAt']),
  };
}

/**
 * Read the lockdown state, or `UNLOCKED` when the row is absent or soft-deleted (AC 7). One indexed
 * lookup on the `uq_setting_key_scope` unique — the cheap read the kernel makes on every admin write.
 */
export async function readLockdown(tx: Tx): Promise<LockdownState> {
  const result = await tx.execute(sql`
    SELECT "valueJson" AS "value"
    FROM "Setting"
    WHERE "scope" = 'GLOBAL' AND "key" = ${LOCKDOWN_SETTING_KEY} AND "deletedAt" IS NULL
    LIMIT 1
  `);
  const rows = result.rows as unknown as readonly { value: unknown }[];
  return rows.length === 0 ? UNLOCKED : toLockdownState(rows[0]?.value);
}

/**
 * The `Setting.adminLockdown` row's uuid, or `null` if it does not exist yet. The alert-LINK lock
 * path (33g) names it as the `AuditLog` entity (`entityType: 'Setting'`), since that path has no
 * acting `AdminUser` to name instead.
 */
export async function readLockdownSettingId(tx: Tx): Promise<string | null> {
  const result = await tx.execute(sql`
    SELECT "id" FROM "Setting"
    WHERE "scope" = 'GLOBAL' AND "key" = ${LOCKDOWN_SETTING_KEY} AND "deletedAt" IS NULL
    LIMIT 1
  `);
  const rows = result.rows as unknown as readonly { id: string }[];
  return rows.length === 0 ? null : (rows[0]?.id ?? null);
}

/**
 * Upsert the lockdown state (UPSERT on `uq_setting_key_scope`), clearing any soft-delete. `updatedBy`
 * is the acting `AdminUser` (nullable — the seed writes it with no admin yet). The caller has already
 * decided the whole `LockdownState`; this only persists it.
 */
export async function writeLockdown(
  tx: Tx,
  state: LockdownState,
  updatedBy: string | null,
): Promise<void> {
  // `id` is minted here: raw SQL bypasses Drizzle's `$defaultFn(newId)`, and `"Setting"."id"` is
  // NOT NULL with no DB default. On CONFLICT the existing row keeps its own id (DO UPDATE ignores it).
  await tx.execute(sql`
    INSERT INTO "Setting" ("id", "key", "scope", "valueJson", "updatedBy")
    VALUES (${newId()}, ${LOCKDOWN_SETTING_KEY}, 'GLOBAL', CAST(${JSON.stringify(state)} AS jsonb), ${updatedBy})
    ON CONFLICT ("key", "scope") DO UPDATE SET
      "valueJson" = EXCLUDED."valueJson",
      "updatedBy" = EXCLUDED."updatedBy",
      "deletedAt" = NULL
  `);
}
