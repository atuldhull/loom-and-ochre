-- Phase 5a §2.2–§2.5, §2.7 — the seven ops/admin tables (canon §8.2 #33, #34, #36–#39, #43),
-- their constraints and indexes, the five human-code sequences (DM-03), the set_updated_at()
-- attachments, and the Setting launch-defaults seed. Schema and configuration only — no
-- business logic, no auth, no writers (phases 16, 23/24, 30–33, 48 own those).
--
-- AuditLog (canon #35) is deliberately NOT here: phase 3 built it, already canon-shaped.
-- Migration 0010 pins that reconciliation. The deletedBy → AdminUser FKs across every table
-- are migration 0011 ("AdminUser" must exist first — this file is what makes it exist).
--
-- Idempotent, like 0005/0006: CREATE TABLE/SEQUENCE/INDEX use IF NOT EXISTS; ADD CONSTRAINT
-- is wrapped in duplicate-guard DO blocks; the seed is ON CONFLICT DO NOTHING; triggers are
-- DROP IF EXISTS + CREATE. Running this file twice changes nothing.
-- DM-03: ids are minted in TypeScript (uuid v7) — no DB default on "id"; the seed below is
-- SQL-side and uses gen_random_uuid() explicitly.
-- DM-01: this file adds no *Minor column, and no column of any non-integer number type.

-- ── The five human-code sequences (DM-03: a customer never sees a UUID) ──────────────────
-- db/human-codes.ts `nextHumanCode()` is the ONLY sanctioned producer of a value from these;
-- the prefix comes from the 'humanCodePrefix' Setting row below, never a literal (D3).
-- A rolled-back transaction burns a number — the accepted cost of the sequence mechanism
-- DM-03 mandates (a counter table would be a row lock on every checkout).
-- edition_code_seq closes a phase-4 gap: Edition.editionCode existed with no generator.
-- Order.orderNumber, CommissionRequest.commissionRef and COA.coaNumber arrive in 5c/5d.
CREATE SEQUENCE IF NOT EXISTS "public"."coa_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "public"."commission_ref_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "public"."edition_code_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "public"."order_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 10001 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "public"."piece_code_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint

-- ── The seven tables. "AdminUser" first: "Setting"."updatedBy" references it. ─────────────
-- Canon #33 — D5: two independent gates. The googleSubject row alone grants NOTHING; the sub
-- must ALSO appear in the server-side ADMIN_GOOGLE_SUBJECT_ALLOWLIST. Staff roles dormant.
CREATE TABLE IF NOT EXISTS "AdminUser" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"googleSubject" text NOT NULL,
	"email" text NOT NULL,
	"displayName" text NOT NULL,
	"role" "admin_role" DEFAULT 'OWNER' NOT NULL,
	"isActive" boolean NOT NULL,
	"lastSignInAt" timestamp with time zone,
	"lastSignInIp" text,
	CONSTRAINT "uq_admin_user_google_subject" UNIQUE("googleSubject")
);
--> statement-breakpoint
-- Canon #34 — a WebAuthn passkey (mandatory second factor; ≥2 before a single-passkey
-- session is permitted, §13.4). "signCount" is WebAuthn's unsigned 32-bit counter — bigint
-- because its upper half does not fit a signed int4. Not a price; not a *Minor column.
CREATE TABLE IF NOT EXISTS "AdminCredential" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"adminUserId" uuid NOT NULL,
	"credentialId" text NOT NULL,
	"publicKey" text NOT NULL,
	"signCount" bigint NOT NULL,
	"transports" text[],
	"aaguid" text,
	"deviceLabel" text,
	"lastUsedAt" timestamp with time zone,
	"revokedAt" timestamp with time zone,
	CONSTRAINT "uq_admin_credential_credential_id" UNIQUE("credentialId")
);
--> statement-breakpoint
-- Canon #43 — replaces the RECOVERY_CODE_HASH_LIST env var (NN-07: she regenerates at 11pm
-- herself). "codeHash" is salted per row + peppered via a slow KDF (phase 30's code): NEVER
-- unique, NEVER indexed for lookup — redemption is a constant-time walk of the user's rows.
CREATE TABLE IF NOT EXISTS "AdminRecoveryCode" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"adminUserId" uuid NOT NULL,
	"codeHash" text NOT NULL,
	"usedAt" timestamp with time zone,
	"revokedAt" timestamp with time zone
);
--> statement-breakpoint
-- Canon #36 — D5: the owner is told, out-of-band, when the dangerous things happen.
-- "channel" is EMAIL | PHONE_CALL only (SMS/PUSH are dead — no vendor, §7.18.1 / RISK-01).
CREATE TABLE IF NOT EXISTS "AlertEvent" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"type" "alert_type" NOT NULL,
	"payloadJson" jsonb NOT NULL,
	"channel" "alert_channel" NOT NULL,
	"sentAt" timestamp with time zone,
	"acknowledgedAt" timestamp with time zone
);
--> statement-breakpoint
-- Canon #39 — DPDP/GDPR proof-of-consent. "subjectKey" is a customerId OR an anonymous id,
-- so text, no FK. "at" is when consent was expressed; "createdAt" is the row write.
CREATE TABLE IF NOT EXISTS "ConsentRecord" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"subjectKey" text NOT NULL,
	"purpose" "consent_purpose" NOT NULL,
	"granted" boolean NOT NULL,
	"source" text NOT NULL,
	"gpcSignalSeen" boolean NOT NULL,
	"policyVersion" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Canon #38 — NN-07: a tunable an owner might change is a Setting ROW, never an env var.
-- "valueJson" is jsonb and the JSON type is load-bearing (see the seed at the bottom).
CREATE TABLE IF NOT EXISTS "Setting" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"key" text NOT NULL,
	"valueJson" jsonb NOT NULL,
	"scope" "setting_scope" NOT NULL,
	"updatedBy" uuid,
	CONSTRAINT "uq_setting_key_scope" UNIQUE("key","scope")
);
--> statement-breakpoint
-- Canon #37 — THE inbound-idempotency table (PRD §20.4.8: uq_webhook_event_external_event_id
-- is what stops a double refund from a replayed webhook). APPEND-ONLY like AuditLog: no
-- updatedAt, no soft-delete trio, no version, and no set_updated_at trigger (PRD §20.4.3).
CREATE TABLE IF NOT EXISTS "WebhookEvent" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"source" "webhook_source" NOT NULL,
	"externalEventId" text NOT NULL,
	"payloadJson" jsonb NOT NULL,
	"receivedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"processedAt" timestamp with time zone,
	"attempts" integer NOT NULL,
	"lastError" text,
	CONSTRAINT "uq_webhook_event_external_event_id" UNIQUE("externalEventId")
);
--> statement-breakpoint

-- ── FKs (every FK indexed; nothing cascades, nothing hard-deletes — DM-04) ───────────────
DO $$
BEGIN
  ALTER TABLE "AdminCredential" ADD CONSTRAINT "fk_admin_credential_admin_user_id" FOREIGN KEY ("adminUserId") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "AdminRecoveryCode" ADD CONSTRAINT "fk_admin_recovery_code_admin_user_id" FOREIGN KEY ("adminUserId") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Setting" ADD CONSTRAINT "fk_setting_updated_by" FOREIGN KEY ("updatedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_admin_credential_admin_user_id" ON "AdminCredential" USING btree ("adminUserId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_admin_recovery_code_admin_user_id" ON "AdminRecoveryCode" USING btree ("adminUserId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_alert_event_type_created_at" ON "AlertEvent" USING btree ("type","createdAt");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_consent_record_subject_key_purpose" ON "ConsentRecord" USING btree ("subjectKey","purpose");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_setting_updated_by" ON "Setting" USING btree ("updatedBy");--> statement-breakpoint

-- ── DM-06: attach phase 3's set_updated_at() to every new table with an "updatedAt" ──────
-- (all seven except "WebhookEvent" — append-only, PRD §20.4.3). Naming per phase 4:
-- trg_set_updated_at_<table_snake>.
DROP TRIGGER IF EXISTS trg_set_updated_at_admin_user ON "AdminUser";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_admin_user
  BEFORE UPDATE ON "AdminUser"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_admin_credential ON "AdminCredential";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_admin_credential
  BEFORE UPDATE ON "AdminCredential"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_admin_recovery_code ON "AdminRecoveryCode";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_admin_recovery_code
  BEFORE UPDATE ON "AdminRecoveryCode"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_alert_event ON "AlertEvent";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_alert_event
  BEFORE UPDATE ON "AlertEvent"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_consent_record ON "ConsentRecord";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_consent_record
  BEFORE UPDATE ON "ConsentRecord"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_setting ON "Setting";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_setting
  BEFORE UPDATE ON "Setting"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

-- ── The Setting launch defaults (phase 5a §2.7) — configuration, not sample content ──────
-- NN-07: a tunable is a Setting, never an env var. The JSON type of "valueJson" is
-- load-bearing: numbers are JSON numbers, maintenanceMode is a JSON boolean, humanCodePrefix
-- is a JSON string, and the two [BLOCKED] rows are JSON null. "updatedBy" stays NULL — no
-- AdminUser row exists yet. Idempotent via ON CONFLICT on uq_setting_key_scope.
INSERT INTO "Setting" ("id", "key", "valueJson", "scope") VALUES
  (gen_random_uuid(), 'humanCodePrefix',         '"LO"'::jsonb,  'GLOBAL'), -- D3: the brand name is a placeholder — never hard-code "LO" in logic
  (gen_random_uuid(), 'returnWindowDays',        '14'::jsonb,    'GLOBAL'),
  (gen_random_uuid(), 'commissionDepositPercent','50'::jsonb,    'GLOBAL'),
  (gen_random_uuid(), 'reservationMinutes',      '20'::jsonb,    'GLOBAL'),
  (gen_random_uuid(), 'cartExpiryDays',          '30'::jsonb,    'GLOBAL'),
  (gen_random_uuid(), 'priceGuardSwingPercent',  '50'::jsonb,    'GLOBAL'),
  (gen_random_uuid(), 'defaultLeadTimeDays',     'null'::jsonb,  'GLOBAL'), -- no canon value exists; the Console requires Aarti to set it (assumption, flagged)
  (gen_random_uuid(), 'insuranceProvider',       'null'::jsonb,  'GLOBAL'), -- [BLOCKED: OQ-21] — no insurer is named; required before international shipping (ADM-102)
  (gen_random_uuid(), 'maintenanceMode',         'false'::jsonb, 'GLOBAL'),
  (gen_random_uuid(), 'euResponsiblePerson',     'null'::jsonb,  'GLOBAL'), -- [BLOCKED: OQ-04]
  (gen_random_uuid(), 'capacitySlotsPerMonth',   'null'::jsonb,  'GLOBAL')  -- [BLOCKED: OQ-13]
ON CONFLICT ("key", "scope") DO NOTHING;
