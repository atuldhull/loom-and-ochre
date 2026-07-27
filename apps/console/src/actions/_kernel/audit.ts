import { newId } from '@repo/core';
import { redactAuditPayload } from '@repo/core/audit';
import {
  insertAuditRow,
  insertDenialRow,
  type AuditActorType,
  type AuditExecutor,
  type AuditMode,
} from '@repo/db/repositories/audit';

/**
 * actions/_kernel/audit — `withAudit()`. ONE append-only `AuditLog` row, written INSIDE THE
 * CALLER'S TRANSACTION (phase 32b §2.4).
 *
 * **This file is KERNEL, not an action.** It exports no server action, has no `'use server'`,
 * takes no cookie, opens no transaction and does not know what an action IS. 32c's
 * `defineAction` builds the entry and calls this inside `dbUnpooled.transaction(...)`; 32c's
 * `scripts/check-one-write-path.ts` exempts `actions/_kernel/**` for exactly that reason.
 * Keeping the seam this narrow is what stops the ledger from growing a second write path.
 *
 * WHY IT LIVES IN `apps/console`: `actions/` is not a repo-root directory in this tree — it is
 * `apps/<app>/src/actions`, and the admin write path is the Console's (`ADMIN_ACTION_REGISTRY`
 * and `_guard.ts` are already here). Zero admin code ships in the public bundle (canon §6
 * rule 7), so the kernel cannot live in a package the storefront barrel can reach.
 *
 * THE ONE RULE THIS FILE EXISTS FOR (canon §6 rule 8, DM-05): **if the audit write fails, the
 * mutation fails.** There is no `try`, no `catch`, no "best effort", no logging-and-continuing
 * anywhere below. The throw propagates, the caller's transaction rolls back, and the entity
 * change goes with it — because they were always in the same transaction.
 */

/** The audit modes canon #35 allows. `STOREFRONT` is the anonymous public write path. */
export type WithAuditMode = AuditMode;

/**
 * One ledger entry, plain and explicit. The caller supplies every field; nothing here is read
 * from a request, a cookie or a clock — a kernel that read its own clock could disagree with
 * the row it is describing.
 */
export type AuditEntry = {
  /** The server clock the mutation used. */
  readonly at: Date;
  readonly actorType: AuditActorType;
  /** The `AdminUser`/`Customer` uuid, or `null` for `SYSTEM` and for an anonymous visitor. */
  readonly actorId: string | null;
  readonly mode: WithAuditMode;
  /** The canon entity name, e.g. `'Product'`. */
  readonly entityType: string;
  /** The row's uuid, minted BEFORE the entity insert so the ledger can name it. */
  readonly entityId: string;
  /** `domain.verb` (canon §8), e.g. `'product.updatePrice'`. */
  readonly action: string;
  /** Redacted and money-serialised HERE, on the way in. Not the caller's discipline. */
  readonly beforeJson?: unknown;
  readonly afterJson?: unknown;
  readonly reason?: string | null;
  readonly ip?: string | null;
  readonly userAgent?: string | null;
  /**
   * 32e's undo writes this, pointing BACKWARDS at the row it reverses. Null everywhere else,
   * today and until 32e. There is no `isUndone` and there never will be: "has this been
   * undone?" is a projection (canon §6 rule 8).
   */
  readonly undoesAuditId?: string | null;
  /** 05 §10.3's correlation value, or null. Unique per (`actorId`, `action`, key). */
  readonly idempotencyKey?: string | null;
};

/** A denial entry. `deniedAction` is the action id that was refused; it is part of the key. */
export type DenialAuditEntry = Omit<AuditEntry, 'undoesAuditId' | 'idempotencyKey'> & {
  readonly deniedAction: string;
};

/**
 * Write ONE `AuditLog` row inside `tx` and return its id (05 §10.3's `{ ok, entity, auditId }`
 * carries it).
 *
 * `beforeJson`/`afterJson` go through `core/audit`'s field policy first (`SEC-248`): no token,
 * no session id, no passkey material, no credential, no recovery code, no pepper, no full PII
 * payload — and Money serialises as `{ minor: string, currency }`, never a float and never a
 * bare `bigint` (canon §6 rule 1). A redacted field is written as `'[redacted]'` and is still
 * PRESENT, because a missing key and a redacted key mean different things at 11pm.
 */
export async function withAudit(tx: AuditExecutor, entry: AuditEntry): Promise<string> {
  const id = newId();

  await insertAuditRow(tx, {
    id,
    at: entry.at,
    actorType: entry.actorType,
    actorId: entry.actorId,
    mode: entry.mode,
    entityType: entry.entityType,
    entityId: entry.entityId,
    action: entry.action,
    beforeJson: redactAuditPayload(entry.beforeJson),
    afterJson: redactAuditPayload(entry.afterJson),
    reason: entry.reason ?? null,
    ip: entry.ip ?? null,
    userAgent: entry.userAgent ?? null,
    undoesAuditId: entry.undoesAuditId ?? null,
    idempotencyKey: entry.idempotencyKey ?? null,
  });

  return id;
}

/**
 * `SEC-228` — write ONE denial row for this `(actorId, action, minute)`, or none at all if one
 * is already there. The collapse is the database's (`uq_auditlog_dedupekey` + `ON CONFLICT DO
 * NOTHING`), never a "check first, then insert".
 *
 * Returns nothing, deliberately: the caller must not care whether this particular attempt was
 * the one that landed, and a returned id would invite exactly that.
 *
 * **32c moved the gate's denial row onto this function** and retired phase 31b's
 * `hasDenialInWindow` check-first store — which was a race with itself under exactly the
 * concurrency that makes a flood a flood. The executor is `AuditExecutor` rather than a
 * transaction because a denial has no mutation to be atomic with; see the type's own note.
 */
export async function withDenialAudit(tx: AuditExecutor, entry: DenialAuditEntry): Promise<void> {
  await insertDenialRow(tx, {
    id: newId(),
    at: entry.at,
    actorType: entry.actorType,
    actorId: entry.actorId,
    mode: entry.mode,
    entityType: entry.entityType,
    entityId: entry.entityId,
    action: entry.action,
    deniedAction: entry.deniedAction,
    beforeJson: redactAuditPayload(entry.beforeJson),
    afterJson: redactAuditPayload(entry.afterJson),
    reason: entry.reason ?? null,
    ip: entry.ip ?? null,
    userAgent: entry.userAgent ?? null,
  });
}
