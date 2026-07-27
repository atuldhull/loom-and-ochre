-- Phase 3 §2.2.3 — the AuditLog (DM-05). Append-only: no updatedAt, no soft-delete columns,
-- no version, and NO isUndone — an undo is a NEW row carrying "undoesAuditId"; "has this been
-- undone?" is a projection, never a mutable flag (canon §6 rule 8; PRD §20.4.7's printed
-- `isUndone` is an erratum — setting it would be an UPDATE on an append-only table).
--
-- "at" is when the action happened (supplied by the caller); "createdAt" is when the row was
-- written. "undoesAuditId" is a self-reference with NO FK — a self-FK on an append-only table
-- buys nothing and complicates the DPDP/GDPR erasure job.
CREATE TABLE IF NOT EXISTS "AuditLog" (
  "id" uuid PRIMARY KEY NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "at" timestamptz NOT NULL DEFAULT now(),
  "actorType" "actor_type" NOT NULL,
  "actorId" uuid,
  "mode" "audit_mode" NOT NULL,
  "entityType" text NOT NULL,
  "entityId" uuid NOT NULL,
  "action" text NOT NULL,
  "beforeJson" jsonb,
  "afterJson" jsonb,
  "reason" text,
  "ip" text,
  "userAgent" text,
  "undoesAuditId" uuid
);

CREATE INDEX IF NOT EXISTS "AuditLog_entity_idx" ON "AuditLog" ("entityType", "entityId", "at");
CREATE INDEX IF NOT EXISTS "AuditLog_actor_idx" ON "AuditLog" ("actorId", "at");
CREATE INDEX IF NOT EXISTS "AuditLog_action_idx" ON "AuditLog" ("action", "at");
CREATE INDEX IF NOT EXISTS "AuditLog_undoes_idx" ON "AuditLog" ("undoesAuditId");
