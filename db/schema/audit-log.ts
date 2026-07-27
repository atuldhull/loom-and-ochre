import { sql } from 'drizzle-orm';
import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { appendOnlyColumns } from './_columns';
import { actorType, auditMode } from './enums';

/**
 * DM-05: every mutating action writes one row here, inside the same transaction, and the
 * database itself refuses UPDATE/DELETE/TRUNCATE (migration 0003: grants for the app role,
 * a trigger for the owner). If the audit write fails, the mutation fails.
 *
 * No `updatedAt`, no soft-delete columns, no `version`, and — deliberately — no `isUndone`:
 * an undo is a NEW row carrying `undoesAuditId`; "has this been undone?" is a projection,
 * never a mutable flag (canon §6 rule 8; PRD §20.4.7's printed `isUndone` is an erratum —
 * setting it would be an UPDATE on an append-only table).
 *
 * `undoesAuditId` is a self-reference WITHOUT an FK: a self-FK on an append-only table buys
 * nothing and complicates the DPDP/GDPR erasure job.
 */
export const auditLog = pgTable(
  'AuditLog',
  {
    ...appendOnlyColumns,
    // When the action happened, supplied by the caller; createdAt is when the row was written.
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    actorType: actorType('actorType').notNull(),
    actorId: uuid('actorId'),
    mode: auditMode('mode').notNull(),
    entityType: text('entityType').notNull(),
    entityId: uuid('entityId').notNull(),
    action: text('action').notNull(),
    beforeJson: jsonb('beforeJson'),
    afterJson: jsonb('afterJson'),
    reason: text('reason'),
    ip: text('ip'),
    userAgent: text('userAgent'),
    undoesAuditId: uuid('undoesAuditId'),

    /**
     * `SEC-228` — the denial collapse key. `denial:<actorId>:<action>:<minute>`, written by
     * `insertDenialRow` with `ON CONFLICT DO NOTHING`, so 10,000 identical denials inside one
     * minute become ONE row. NULL on every ordinary row: the partial unique index below only
     * constrains the rows that carry one.
     */
    dedupeKey: text('dedupeKey'),

    /**
     * 05 §10.3 — the caller-supplied correlation value that makes a replayed action return the
     * original result instead of doing the work twice. NULL until a caller supplies one.
     */
    idempotencyKey: text('idempotencyKey'),
  },
  (table) => [
    index('AuditLog_entity_idx').on(table.entityType, table.entityId, table.at),
    index('AuditLog_actor_idx').on(table.actorId, table.at),
    index('AuditLog_action_idx').on(table.action, table.at),
    index('AuditLog_undoes_idx').on(table.undoesAuditId),

    // SEC-228: the collapse is enforced HERE, by the database, not by an application-level
    // "check first, then insert" — which is a race with itself under concurrency.
    uniqueIndex('uq_auditlog_dedupekey')
      .on(table.dedupeKey)
      .where(sql`${table.dedupeKey} IS NOT NULL`),

    // 05 §10.3: scoped by (actorId, action, key) DELIBERATELY. The key is a client-supplied
    // correlation value, not a privilege — one caller must never be able to replay another's,
    // and the same key used for a different action is a different piece of work.
    uniqueIndex('uq_auditlog_idempotencykey')
      .on(table.actorId, table.action, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
  ],
);
