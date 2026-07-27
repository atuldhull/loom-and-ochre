-- 0024_auditlog_dedupe_idempotency.sql — phase 32b §2.1. TWO NULLABLE COLUMNS AND TWO PARTIAL
-- UNIQUE INDEXES on "AuditLog". Additive and idempotent (the 04a convention: this file re-runs
-- with exit 0). Nothing is dropped, nothing is rewritten, no existing column changes type, and
-- every existing row keeps working because both columns are NULL.
--
-- WHAT IS DELIBERATELY NOT HERE, and must never be added:
--   * The `audit_log_immutable()` trigger, the two triggers attached to "AuditLog", the
--     REVOKEs from migration 0003 and the `bua_app` role are UNTOUCHED. ADD COLUMN and CREATE
--     INDEX are DDL; the trigger fires on row UPDATE/DELETE and on TRUNCATE, so it does not
--     block this file. If a future migration thinks it must drop the trigger "just for the
--     migration", it has the wrong plan (canon §6 rule 8).
--   * No `isUndone`. It does not exist and it never will — an undo is a NEW row carrying
--     `undoesAuditId`, and "has this been undone?" is a projection, never a mutable flag.
--
-- (1) "dedupeKey" — SEC-228. A denial writes `denial:<actorId>:<action>:<minute>`; 10,000
--     identical denials inside one minute collapse to ONE row. The collapse is enforced by the
--     unique index plus `INSERT … ON CONFLICT DO NOTHING`, NOT by an application-level "check
--     first, then insert" — which is a race with itself under exactly the concurrency that
--     makes the flood happen. `DO NOTHING` is not an UPDATE, so the append-only trigger stands.
--
-- (2) "idempotencyKey" — 05 §10.3. Every action takes one and returns `{ ok, entity, auditId }`;
--     a replayed key returns the ORIGINAL result rather than doing the work twice. The index is
--     scoped by ("actorId", "action", key) DELIBERATELY: the key is a client-supplied
--     CORRELATION value, not a privilege. One caller must never be able to replay another
--     caller's action by guessing a key, and the same key used for a different action is a
--     different piece of work. (05 §10.3 outranks §24.2.3 where they disagree.)
--
-- Both indexes are PARTIAL (`WHERE … IS NOT NULL`) so that the millions of ordinary rows that
-- carry neither key cost nothing and never collide with each other on NULL.
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "dedupeKey" text;--> statement-breakpoint
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "idempotencyKey" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_auditlog_dedupekey
  ON "AuditLog" USING btree ("dedupeKey") WHERE "dedupeKey" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_auditlog_idempotencykey
  ON "AuditLog" USING btree ("actorId", "action", "idempotencyKey") WHERE "idempotencyKey" IS NOT NULL;
