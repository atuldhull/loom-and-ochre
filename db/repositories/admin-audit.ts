import type { db } from '../client';
import { auditLog } from '../schema/audit-log';
import type { ActorType, AuditMode } from '../schema/enums';

/**
 * The ONE `AuditLog` statement the admin origin has (phase 30e §2.3).
 *
 * `AuditLog` is APPEND-ONLY (canon §6 rule 8; migration 0003 revokes UPDATE and DELETE from the
 * app role and a trigger stops the owner). The `Executor` type below grants `insert` and nothing
 * else, so this file cannot express an update or a delete even by accident.
 *
 * THERE IS NO DEFAULT INSTANCE — `../client` binds itself to `@repo/env`, and the console must
 * not need the storefront's secrets to boot. The caller passes an executor (a pooled client, or
 * a transaction) built from its own env parse.
 *
 * **The row shape below carries no email, no ID token, no `state`, no code and no session
 * token** — phase 30e constraint 7. It cannot: there is no field for one.
 */

/** A pooled drizzle client, or a transaction. `import type` — no runtime import. */
export type Executor = Pick<typeof db, 'insert'>;

export type AdminAuditRow = {
  /** When the action happened. `createdAt` is when the row was written. */
  readonly at: Date;
  readonly actorType: ActorType;
  /** The `AdminUser.id`, or `null` for a `SYSTEM` actor. */
  readonly actorId: string | null;
  readonly mode: AuditMode;
  readonly entityType: string;
  /** `uuid NOT NULL` (canon entity 35). See the nil-UUID note in the console's `audit.ts`. */
  readonly entityId: string;
  readonly action: string;
  readonly afterJson: Readonly<Record<string, unknown>> | null;
  readonly ip: string | null;
  readonly userAgent: string | null;
};

export type AdminAuditStore = {
  insert(row: AdminAuditRow): Promise<void>;
};

/**
 * The one `action` value every gate denial is written under.
 *
 * The denied action's own name lives in `afterJson.action` and in the dedupe key rather than in
 * `action`, following the `admin.signInRejected` precedent phase 30e set: `action` names WHAT
 * HAPPENED to the ledger's reader, and what happened is that a call was refused. Keeping the
 * attempted name in the column would make an allowed `product.updatePrice` and a refused one the
 * same row shape, distinguishable only by reading the payload.
 *
 * **`createAdminDenialAuditStore` / `hasDenialInWindow` used to live here and were RETIRED in
 * 32c.** They collapsed 10,000 denials a minute into one row with a `SELECT` followed by an
 * `INSERT` — a race with itself under exactly the concurrency that makes a flood a flood, and
 * phase 31b flagged it as such. 32b shipped `uq_auditlog_dedupekey`, so the collapse is now the
 * DATABASE's (`insertDenialRow` + `ON CONFLICT DO NOTHING` in `repositories/audit.ts`). Two
 * mechanisms for one rule would mean two answers; there is one.
 */
export const ADMIN_ACTION_DENIED_ACTION = 'admin.actionDenied';

export function createAdminAuditStore(database: Executor): AdminAuditStore {
  return {
    async insert(row: AdminAuditRow): Promise<void> {
      await database.insert(auditLog).values({
        at: row.at,
        actorType: row.actorType,
        actorId: row.actorId,
        mode: row.mode,
        entityType: row.entityType,
        entityId: row.entityId,
        action: row.action,
        // Nothing existed before a sign-in attempt, so there is nothing to record as "before".
        beforeJson: null,
        afterJson: row.afterJson,
        reason: null,
        ip: row.ip,
        userAgent: row.userAgent,
      });
    },
  };
}
