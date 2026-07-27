-- Phase 5a §2.6 — the AuditLog reconciliation to canon #35 / DM-05.
--
-- Canon v2.1 DELETES `isUndone` and `undoneByAuditId` (PRD §20.4.7 still prints them): a
-- mutable flag on an append-only table is an UPDATE against a table with no UPDATE grant —
-- the two requirements were mutually exclusive, and granting UPDATE would have destroyed the
-- tamper-evidence D5 rests on. An undo is a NEW row carrying `undoesAuditId`; "has this been
-- undone?" is a READ-MODEL PROJECTION (does a row exist whose undoesAuditId = this id?).
--
-- STATE OF THE TREE: phase 3 already built the canon shape — migration 0002 created
-- "AuditLog" WITH "undoesAuditId", WITHOUT "isUndone"/"undoneByAuditId", and with the index
-- "AuditLog_undoes_idx" on the column (it called PRD §20.4.7's printed pair an erratum). The
-- phase-5a prompt's premise that "phase 3 built the PRD shape" does not match the tree, and
-- the tree wins. Every statement below is therefore a GUARDED NO-OP on this database; the
-- file exists to pin the reconciliation in the journal, and to perform it in earnest on any
-- database that somehow carries the PRD shape.
--
-- Deliberately preserved phase-3 decisions (do not "fix" these):
--   * "undoesAuditId" has NO foreign key — a self-FK on an append-only table buys nothing
--     and complicates the DPDP/GDPR erasure job (0002's comment). The prompt's inline
--     REFERENCES is not added: same column, same semantics, no constraint.
--   * The index is "AuditLog_undoes_idx" (0002's name, alongside AuditLog_entity_idx etc.).
--     Creating a second index idx_auditlog_undoesauditid over the same column would be a
--     duplicate index, not a reconciliation.
--
-- DDL here is NOT blocked by audit_log_immutable() (it fires on row UPDATE/DELETE and
-- TRUNCATE). The trigger, the REVOKEs and the bua_app role are untouched — verified after
-- migration by tests/db/audit-log-still-append-only.test.ts.
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "undoesAuditId" uuid;--> statement-breakpoint
ALTER TABLE "AuditLog" DROP COLUMN IF EXISTS "isUndone";--> statement-breakpoint
ALTER TABLE "AuditLog" DROP COLUMN IF EXISTS "undoneByAuditId";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "AuditLog_undoes_idx" ON "AuditLog" USING btree ("undoesAuditId");
