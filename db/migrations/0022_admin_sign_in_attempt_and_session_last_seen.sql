-- 0022_admin_sign_in_attempt_and_session_last_seen.sql — phase 30b §2.2. Two ADDITIVE changes,
-- both idempotent (the 04a convention: this file re-runs with exit 0). Nothing is dropped,
-- nothing is rewritten, no canon column changes type.
--
-- (1) `Session.lastSeenAt` — a CANON-COMPATIBLE EXTENSION of entity #25, required by
--     `SEC-ADM-03`. The admin session has TWO clocks: an absolute 8 h ceiling (`expiresAt`,
--     already here) and a 60 min IDLE timeout. The idle one is stored as a LAST-SEEN INSTANT,
--     not as a second `idleExpiresAt` column, because two expiry columns are two clocks to keep
--     in step and one of them eventually lies. `DEFAULT now()` makes the column safe to add to a
--     live table: every existing row is simply "seen when the migration ran". Phases 30d and 31
--     expect this exact name.
--
-- (2) `AdminSignInAttempt` — the Postgres tier of the fail-closed admin sign-in limiter
--     (`SEC-235`…`SEC-238`). An OPERATIONAL COUNTER, not a canon §8.2 entity: it is prunable,
--     it carries no business meaning, and it is not, and never becomes, an audit record.
--     The UNIQUE on ("bucketKey","windowStartedAt") is the ON CONFLICT target — without it the
--     increment is a read-then-write and the limit is a suggestion.
--     `bua_app` inherits SELECT/INSERT/UPDATE (never DELETE) from ALTER DEFAULT PRIVILEGES,
--     which is exactly what the upsert needs and nothing more.
--
-- Rolling back leaves the schema exactly as it was:
--     ALTER TABLE "Session" DROP COLUMN IF EXISTS "lastSeenAt";
--     DROP TABLE IF EXISTS "AdminSignInAttempt";

CREATE TABLE IF NOT EXISTS "AdminSignInAttempt" (
	"id" uuid PRIMARY KEY NOT NULL,
	"bucketKey" text NOT NULL,
	"windowStartedAt" timestamp with time zone NOT NULL,
	"count" integer NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

DO $$ BEGIN
	ALTER TABLE "AdminSignInAttempt" ADD CONSTRAINT "uq_admin_sign_in_attempt_bucket_key_window_started_at" UNIQUE("bucketKey","windowStartedAt");
EXCEPTION
	WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint

ALTER TABLE "Session" ADD COLUMN IF NOT EXISTS "lastSeenAt" timestamp with time zone DEFAULT now() NOT NULL;
