-- Phase 5a §2.1 — the two enum changes, ALONE in this file (DM-09: enums are extended only
-- by migration, and the extension is reported).
--
-- ⚠️ ALTER TYPE … ADD VALUE and the first USE of the new value cannot share a transaction
-- ("unsafe use of new value of enum type"). That is why this file carries NOTHING else:
-- 0009 creates "AlertEvent" (which uses alert_type / alert_channel) in its own migration.
--
-- 1. alert_channel — canon #36: AlertEvent.channel is EMAIL | PHONE_CALL only. PRD §20.4.2
--    never declared this type (§20.4.7 printed a dead EMAIL|SMS|PUSH inline); SMS and PUSH
--    are REMOVED in canon v2.1 — they had no vendor (Resend = email, Better Stack = phone
--    call; there is no SMS provider and no web-push mechanism in the locked stack).
DO $$
BEGIN
  CREATE TYPE "public"."alert_channel" AS ENUM('EMAIL', 'PHONE_CALL');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
-- 2. Canon #36 adds two alert_type values PRD §20.4.2's six-value list does not have:
--    RECOVERY_CODE_USED (canon #43 — recovery-code use always alerts the owner) and
--    KILL_SWITCH_USED. Appended, never reordered (DM-09).
ALTER TYPE "public"."alert_type" ADD VALUE IF NOT EXISTS 'RECOVERY_CODE_USED';--> statement-breakpoint
ALTER TYPE "public"."alert_type" ADD VALUE IF NOT EXISTS 'KILL_SWITCH_USED';
