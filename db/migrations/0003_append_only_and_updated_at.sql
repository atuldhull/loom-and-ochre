-- Phase 3 §2.2.4 — the two database-level guards every later phase depends on.
--
-- 1. set_updated_at(): the DM-06 trigger function. Attached to NOTHING in this phase —
--    AuditLog has no updatedAt. Phases 4–5 attach it to every business table.
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW."updatedAt" = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 2. audit_log_immutable(): DM-05 — the DB is the last line of defence, not the app.
--    The trigger binds the TABLE OWNER too; that is the point, and it is why the trigger is
--    not optional: today the application connects to Neon as the owner role, so grants alone
--    would protect nothing.
CREATE OR REPLACE FUNCTION audit_log_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'AUDIT_LOG_APPEND_ONLY: the audit log is append-only (DM-05). An undo is a NEW row.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_no_update_delete ON "AuditLog";
CREATE TRIGGER audit_log_no_update_delete
  BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();

DROP TRIGGER IF EXISTS audit_log_no_truncate ON "AuditLog";
CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON "AuditLog"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_immutable();

-- 3. The application role and its grants. bua_app is NOLOGIN: it is a permission set, not a
--    login — the app still connects as the owner today; switching the connection is a later
--    ops task (§2.2.4). CREATE ROLE has no IF NOT EXISTS, so test pg_roles first.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'bua_app') THEN
    CREATE ROLE bua_app NOLOGIN;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO bua_app;
GRANT SELECT, INSERT ON "AuditLog" TO bua_app;
REVOKE UPDATE, DELETE, TRUNCATE ON "AuditLog" FROM PUBLIC, bua_app;

-- Every table Phases 4–5 create inherits the rule. DELETE and TRUNCATE are never in this
-- list, for any table, ever (DM-04: no human hard-deletes anything).
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE ON TABLES TO bua_app;

-- So the tests can SET ROLE bua_app and RESET ROLE. Dynamic because GRANT's role_specification
-- grammar and a DO block's execution context disagree about CURRENT_USER across PG versions.
DO $$
BEGIN
  EXECUTE format('GRANT bua_app TO %I', current_user);
END $$;
