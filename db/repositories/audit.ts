import type { Tx as ActionTx } from '@repo/core/actions';
import { DomainError } from '@repo/core';
import { sql } from 'drizzle-orm';

import { ADMIN_ACTION_DENIED_ACTION } from './admin-audit';

/**
 * db/repositories/audit — the three `"AuditLog"` statements the write kernel needs (phase 32b).
 *
 * WHY IT IS `db/repositories/` AND NOT `db/repos/`: `db/repositories/` is what is on disk and
 * has been since phase 5 — twenty-odd files and twenty-odd `exports` entries in
 * `db/package.json` (the 32b prompt's note that phase 31 created `db/repos/` does not match the
 * tree, and the tree wins). A second, parallel repository tree would be the only real cost
 * available here, so there is one tree. **32c, 32d and 32e follow this.**
 *
 * Raw, readable SQL. Every identifier is double-quoted PascalCase/camelCase — the table is
 * `"AuditLog"`, the column is `"actorId"`; there is no snake_case table in this database.
 * Constraint and index NAMES are snake_case and unquoted (`uq_auditlog_dedupekey`).
 *
 * EVERY FUNCTION TAKES THE CALLER'S TRANSACTION AS ITS FIRST ARGUMENT AND NONE OF THEM OPENS
 * ITS OWN. The entity change and its ledger row are written in one transaction or neither is
 * (canon §6 rule 8), and a repository that opened its own connection would quietly break that.
 *
 * There is no `update…`, no `delete…` and no `truncate…` in this file, and there never will be:
 * `"AuditLog"` has no `UPDATE` and no `DELETE` grant for `bua_app`, and the
 * `audit_log_immutable()` trigger stops the owner too (`SEC-246`, migration 0003).
 *
 * Repositories return DOMAIN OBJECTS, never ORM rows (canon §8).
 */

/**
 * A transaction — or the pooled client, which can also `execute`.
 *
 * **Widened from `Tx` in 32c, deliberately and narrowly.** The gate's denial row (`SEC-228`) is
 * written on the pooled client, outside any transaction, because a denial has no mutation to be
 * atomic with; the entity-mutation rows still come from a real transaction, and `withAudit`'s
 * contract — one row, in the caller's transaction — is unchanged. A type cannot express "this is
 * a transaction" anyway: `Tx` was never a guarantee, only a shape.
 */
export type AuditExecutor = ActionTx;

/** Canon #35's two closed vocabularies, as the database spells them. */
export type AuditActorType = 'OWNER' | 'STAFF' | 'CUSTOMER' | 'SYSTEM';
export type AuditMode = 'CONSOLE' | 'STUDIO' | 'SYSTEM' | 'STOREFRONT';

/**
 * One ledger row, exactly as canon #35 lists it plus 32b's two keys. Every field is explicit —
 * there is no partial shape and no default, because "we forgot to record the actor" must be a
 * compiler error rather than a `NULL` nobody notices at 11pm.
 */
export type NewAuditRow = {
  /** The row's own uuid, minted by the caller so it can be returned before the INSERT lands. */
  readonly id: string;
  /** When the action happened (the server clock the mutation used). `createdAt` defaults. */
  readonly at: Date;
  readonly actorType: AuditActorType;
  /** The `AdminUser`/`Customer` uuid, or `null` for `SYSTEM` and for an anonymous visitor. */
  readonly actorId: string | null;
  readonly mode: AuditMode;
  readonly entityType: string;
  readonly entityId: string;
  readonly action: string;
  /** Already redacted and already money-serialised by `core/audit` — never raw caller input. */
  readonly beforeJson: unknown;
  readonly afterJson: unknown;
  readonly reason: string | null;
  readonly ip: string | null;
  readonly userAgent: string | null;
  /** Written by 32e's undo, and only by it. Null everywhere else. */
  readonly undoesAuditId: string | null;
  /** 05 §10.3's correlation value, or null. Unique per (`actorId`, `action`, key). */
  readonly idempotencyKey: string | null;
};

/** What `findByIdempotencyKey` hands back — the fields a replay needs to answer with. */
export type AuditRecord = {
  readonly id: string;
  readonly at: Date;
  readonly actorId: string | null;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly afterJson: unknown;
  readonly idempotencyKey: string | null;
};

/**
 * ONE `INSERT` into `"AuditLog"`, inside the caller's transaction. Returns the new `id`, which
 * 05 §10.3's `{ ok, entity, auditId }` response carries.
 *
 * The two enum columns are cast explicitly: a bound text parameter has no type, and Postgres
 * will not coerce it into `"actor_type"` / `"audit_mode"` on its own.
 */
export async function insertAuditRow(tx: AuditExecutor, row: NewAuditRow): Promise<{ id: string }> {
  await tx.execute(sql`
    INSERT INTO "AuditLog" (
      "id", "at", "actorType", "actorId", "mode", "entityType", "entityId", "action",
      "beforeJson", "afterJson", "reason", "ip", "userAgent", "undoesAuditId", "idempotencyKey"
    ) VALUES (
      ${row.id},
      ${row.at},
      CAST(${row.actorType} AS "actor_type"),
      ${row.actorId},
      CAST(${row.mode} AS "audit_mode"),
      ${row.entityType},
      ${row.entityId},
      ${row.action},
      ${toJsonParameter(row.beforeJson)},
      ${toJsonParameter(row.afterJson)},
      ${row.reason},
      ${row.ip},
      ${row.userAgent},
      ${row.undoesAuditId},
      ${row.idempotencyKey}
    )
  `);

  return { id: row.id };
}

/**
 * A denial arrived with no actor. `SEC-228`: an unauthenticated caller is COUNTED (a rate-limit
 * counter, which is bounded and prunable), never LOGGED — server actions are public endpoints
 * with enumerable ids, and retention here is forever with no `DELETE`.
 */
export class UnauthenticatedDenialNotLoggedError extends DomainError {
  constructor() {
    super(
      'UNAUTHENTICATED_DENIAL_NOT_LOGGED',
      'An unauthenticated denial is counted, never written to the ledger (SEC-228).',
    );
  }
}

/** What a denial records. The denied action's own id lives in `deniedAction`, never in `action`. */
export type NewDenialRow = Omit<NewAuditRow, 'idempotencyKey' | 'undoesAuditId'> & {
  /** The action id the caller was refused, e.g. `product.updatePrice`. Part of the dedupe key. */
  readonly deniedAction: string;
};

/**
 * `SEC-228` — the denial write. **10,000 identical denials in one minute collapse to ONE row.**
 *
 * The collapse is enforced by `uq_auditlog_dedupekey` plus `ON CONFLICT DO NOTHING`, and NOT by
 * an application-level "check first, then insert" — which is a race with itself under exactly
 * the concurrency that makes a flood a flood. `DO NOTHING` is not an `UPDATE`, so
 * `audit_log_immutable()` is never tripped by the conflict path.
 *
 * `SEC-254`'s growth bound depends on this: retention is forever and there is no `DELETE`, so a
 * stuck client that could write a row per request would be an unprunable denial-of-service
 * against our own ledger.
 *
 * The key is `denial:<actorId>:<deniedAction>:<minute>`. The actor and the action are bound
 * PARAMETERS rather than column references — a VALUES list cannot refer to the row it is
 * building — and the minute is `date_trunc('minute', "at")`, the row's OWN instant.
 *
 * **The minute comes from `row.at`, not from `now()`** (changed in 32c). Two reasons, and the
 * first is the important one: the row says it happened at `at`, so a dedupe window derived from
 * anything else would let two rows in the same recorded minute both land. The second is that
 * every clock on this path is already injected — the gate takes `now` as a dependency precisely
 * so a spec can cross a minute boundary without waiting sixty seconds — and a key derived from
 * the database's wall clock is the one value such a spec cannot move.
 *
 * An UNAUTHENTICATED caller writes NO row at all (`SEC-228`); that decision belongs to the
 * kernel (32c), so this function requires a non-null `actorId` and refuses otherwise.
 */
export async function insertDenialRow(tx: AuditExecutor, row: NewDenialRow): Promise<void> {
  if (row.actorId === null) {
    // SEC-228: "an anonymous stranger must not be able to make us write to our own ledger."
    // A null actor has no dedupe key, so a flood would be unbounded. Refuse in the repository
    // too, not only in the kernel — this is the layer that owns the ledger's growth bound.
    throw new UnauthenticatedDenialNotLoggedError();
  }

  await tx.execute(sql`
    INSERT INTO "AuditLog" (
      "id", "at", "actorType", "actorId", "mode", "entityType", "entityId", "action",
      "beforeJson", "afterJson", "reason", "ip", "userAgent", "dedupeKey"
    ) VALUES (
      ${row.id},
      ${row.at},
      CAST(${row.actorType} AS "actor_type"),
      ${row.actorId},
      CAST(${row.mode} AS "audit_mode"),
      ${row.entityType},
      ${row.entityId},
      ${row.action},
      ${toJsonParameter(row.beforeJson)},
      ${toJsonParameter(row.afterJson)},
      ${row.reason},
      ${row.ip},
      ${row.userAgent},
      'denial:' || CAST(${row.actorId} AS text)
        || ':' || CAST(${row.deniedAction} AS text)
        || ':' || CAST(date_trunc('minute', CAST(${row.at} AS timestamptz)) AS text)
    )
    ON CONFLICT DO NOTHING
  `);
}

/**
 * 05 §10.3 — the read that lets 32c's kernel return the ORIGINAL result on a replay instead of
 * doing the work twice.
 *
 * Scoped by (`actorId`, `action`, key) deliberately: the key is a client-supplied CORRELATION
 * value, not a privilege, and one caller must never be able to reach another caller's row by
 * guessing one. The index `uq_auditlog_idempotencykey` has exactly this shape, so this read is
 * a single index lookup.
 */
export async function findByIdempotencyKey(
  tx: AuditExecutor,
  lookup: { readonly actorId: string; readonly action: string; readonly idempotencyKey: string },
): Promise<AuditRecord | null> {
  const result = await tx.execute(sql`
    SELECT "id", "at", "actorId", "action", "entityType", "entityId", "afterJson", "idempotencyKey"
    FROM "AuditLog"
    WHERE "actorId" = ${lookup.actorId}
      AND "action" = ${lookup.action}
      AND "idempotencyKey" = ${lookup.idempotencyKey}
    LIMIT 1
  `);

  // The driver returns `text`/`uuid` as strings and `timestamptz` as a Date; the shape is
  // spelled out here rather than inferred so that a column rename is a compile error.
  type Row = {
    id: string;
    at: Date | string;
    actorId: string | null;
    action: string;
    entityType: string;
    entityId: string;
    afterJson: unknown;
    idempotencyKey: string | null;
  };
  const rows = result.rows as unknown as ReadonlyArray<Row>;
  const found = rows[0];
  if (found === undefined) return null;

  return {
    id: found.id,
    at: found.at instanceof Date ? found.at : new Date(found.at),
    actorId: found.actorId,
    action: found.action,
    entityType: found.entityType,
    entityId: found.entityId,
    afterJson: found.afterJson ?? null,
    idempotencyKey: found.idempotencyKey,
  };
}

/** What `findLatestForEntity` hands back: who last touched this row, and when. */
export type AuditAttribution = {
  readonly at: Date;
  readonly actorId: string | null;
  readonly action: string;
  readonly userAgent: string | null;
};

/**
 * `FR-ADMIN-035` / §24.3.13 — the newest ledger row for one entity, so a `STALE_VERSION` refusal
 * can say **who** changed it and **when** rather than just "somebody did".
 *
 * `ORDER BY "at" DESC, "createdAt" DESC` because two rows can share an `at` (the same
 * transaction's clock reading) and the tie-break must still be deterministic. Read-only, like
 * everything else in this file.
 */
export async function findLatestForEntity(
  tx: AuditExecutor,
  lookup: { readonly entityType: string; readonly entityId: string },
): Promise<AuditAttribution | null> {
  const result = await tx.execute(sql`
    SELECT "at", "actorId", "action", "userAgent"
    FROM "AuditLog"
    WHERE "entityType" = ${lookup.entityType} AND "entityId" = ${lookup.entityId}
    ORDER BY "at" DESC, "createdAt" DESC
    LIMIT 1
  `);

  type Row = { at: Date | string; actorId: string | null; action: string; userAgent: string | null };
  const rows = result.rows as unknown as readonly Row[];
  const found = rows[0];
  if (found === undefined) return null;

  return {
    at: found.at instanceof Date ? found.at : new Date(found.at),
    actorId: found.actorId,
    action: found.action,
    userAgent: found.userAgent,
  };
}

/**
 * Phase 33e — the newest ledger row for one entity, WIDE enough for the alert composer: the
 * `before`/`after` payloads (33c stored the money + the `deltaSentence`), the actor, the `mode`
 * (STUDIO vs CONSOLE), and the `ip`/`userAgent` that name the DEVICE an owner alert must show.
 *
 * Distinct from `findLatestForEntity` above, which returns the thin `AuditAttribution` a
 * `STALE_VERSION` refusal needs — a wider SELECT there would change every caller's shape. Same
 * deterministic `ORDER BY "at" DESC, "createdAt" DESC`. Read-only, transaction-first, like the rest.
 */
export type LatestAuditForAlert = {
  readonly id: string;
  readonly beforeJson: unknown;
  readonly afterJson: unknown;
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly actorId: string | null;
  readonly mode: string;
};

export async function findLatestForAlert(
  tx: AuditExecutor,
  lookup: { readonly entityType: string; readonly entityId: string },
): Promise<LatestAuditForAlert | null> {
  const result = await tx.execute(sql`
    SELECT "id", "beforeJson", "afterJson", "ip", "userAgent", "actorId", "mode"
    FROM "AuditLog"
    WHERE "entityType" = ${lookup.entityType} AND "entityId" = ${lookup.entityId}
    ORDER BY "at" DESC, "createdAt" DESC
    LIMIT 1
  `);

  type Row = {
    id: string;
    beforeJson: unknown;
    afterJson: unknown;
    ip: string | null;
    userAgent: string | null;
    actorId: string | null;
    mode: string;
  };
  const found = (result.rows as unknown as readonly Row[])[0];
  if (found === undefined) return null;

  return {
    id: found.id,
    beforeJson: found.beforeJson ?? null,
    afterJson: found.afterJson ?? null,
    ip: found.ip,
    userAgent: found.userAgent,
    actorId: found.actorId,
    mode: found.mode,
  };
}

/**
 * Phase 32e — **`isUndone` is a PROJECTION, never a mutable flag** (`_context.md` §6 rule 8, the
 * canon correction over §24.4.1's `UPDATE`-the-original): a row is undone iff its id appears as
 * some later row's `undoesAuditId`. `"AuditLog"` has an index on `(undoesAuditId)`; there is no
 * `isUndone` column and there never will be.
 */
export async function isUndone(tx: AuditExecutor, auditId: string): Promise<boolean> {
  const result = await tx.execute(sql`
    SELECT EXISTS (SELECT 1 FROM "AuditLog" WHERE "undoesAuditId" = ${auditId}) AS "undone"
  `);
  return Boolean((result.rows as unknown as readonly { undone: boolean }[])[0]?.undone);
}

/** The original row an undo reverses: enough to inherit the guard, scope-check, and swap payloads. */
export type OriginalAuditRow = {
  readonly id: string;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly actorId: string | null;
  readonly beforeJson: unknown;
  readonly afterJson: unknown;
};

/** Read one `AuditLog` row by id, or `null`. The caller decides disclosure — this is just the read. */
export async function readAuditRowById(
  tx: AuditExecutor,
  auditId: string,
): Promise<OriginalAuditRow | null> {
  const result = await tx.execute(sql`
    SELECT "id", "action", "entityType", "entityId", "actorId", "beforeJson", "afterJson"
    FROM "AuditLog" WHERE "id" = ${auditId} LIMIT 1
  `);
  const row = (
    result.rows as unknown as readonly {
      id: string;
      action: string;
      entityType: string;
      entityId: string;
      actorId: string | null;
      beforeJson: unknown;
      afterJson: unknown;
    }[]
  )[0];
  if (row === undefined) return null;
  return {
    id: row.id,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    actorId: row.actorId,
    beforeJson: row.beforeJson ?? null,
    afterJson: row.afterJson ?? null,
  };
}

/** One row of the `Recent activity` feed (phase 34c §2.6). Read-only, display + the undo boundary. */
export type RecentActivityRow = {
  readonly id: string;
  readonly at: Date;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly reason: string | null;
  /** Set only on an undo row — used to hide rows that are themselves undoes if a caller wishes. */
  readonly undoesAuditId: string | null;
};

/**
 * The newest `limit` ledger rows for the `Recent activity` section (phase 34c §2.6). Read-only,
 * like everything else in this file — the SCREEN decides each row's undo affordance (ADM-003) from
 * `getAction(action)`; this read only hands up the rows in newest-first order. Denial rows
 * (`admin.actionDenied`) are excluded: they are the gate's own bookkeeping, not the owner's
 * activity. The deterministic `ORDER BY "at" DESC, "createdAt" DESC` matches the rest of the file.
 */
export async function listRecentActivity(
  tx: AuditExecutor,
  limit: number,
): Promise<readonly RecentActivityRow[]> {
  const result = await tx.execute(sql`
    SELECT "id", "at", "action", "entityType", "entityId", "reason", "undoesAuditId"
    FROM "AuditLog"
    WHERE "action" <> ${ADMIN_ACTION_DENIED_ACTION}
    ORDER BY "at" DESC, "createdAt" DESC
    LIMIT ${limit}
  `);
  type Row = {
    id: string;
    at: Date | string;
    action: string;
    entityType: string;
    entityId: string;
    reason: string | null;
    undoesAuditId: string | null;
  };
  const rows = result.rows as unknown as readonly Row[];
  return rows.map((row) => ({
    id: row.id,
    at: row.at instanceof Date ? row.at : new Date(row.at),
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    reason: row.reason,
    undoesAuditId: row.undoesAuditId,
  }));
}

/**
 * `jsonb` wants a JSON TEXT parameter, not a JS object: the driver would bind a plain object as
 * a record and Postgres would refuse it. `null` stays SQL NULL — "there was no before" is an
 * honest NULL and must not become the four characters `null`.
 */
function toJsonParameter(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return JSON.stringify(value);
}
