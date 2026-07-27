-- 0023_admin_passkey_sessions.sql — phase 31a §2.1. THREE ADDITIVE CHANGES, all idempotent
-- (the 04a convention: this file re-runs with exit 0). Nothing is dropped, nothing is rewritten,
-- no canon column changes type, and no table is created — `AdminRecoveryCode`, `AdminCredential`,
-- `AdminUser` and `Session` all already exist (phases 5a/5b), and `AdminCredential` already
-- carries all five of the columns 31b–31d write (`signCount`, `lastUsedAt`, `deviceLabel`,
-- `aaguid`, `revokedAt`), so it is untouched here.
--
-- (1) `AdminUser.recoveryCodesAcknowledgedAt` — a CANON-COMPATIBLE EXTENSION of entity #33,
--     required by `ADM-021` / `PAGE-ADM-02`. Setup is not complete, and the Console stays a
--     wall, until Aarti has confirmed she wrote the ten codes down. The acknowledgement is a
--     fact about the ADMIN, not about any one code, so it cannot live on `AdminRecoveryCode`.
--     Nullable with no default: "she has not acknowledged them" is the honest starting state.
--
-- (2) `Session.city` — a CANON-COMPATIBLE EXTENSION of entity #25, required by `SEC-230`'s
--     device list. `ip` alone is not something a non-technical owner can recognise as "that was
--     me, from home, on Tuesday". Coarse by construction — a city name, never finer — resolved
--     from the request at sign-in and NULL whenever the host supplies none. It is display data
--     and is never read by any decision.
--
-- (3) `idx_admin_recovery_code_admin_user_id_used_at` — redemption reads this admin's UNUSED
--     rows and `SEC-218`'s cool-down projection reads `max("usedAt")` for this admin; both are
--     (adminUserId, usedAt). There is deliberately NO index on `codeHash` and there never will
--     be: a hash you can look up is a hash you can probe. Redemption walks the admin's live rows
--     and compares each in constant time.
--
-- NOT ADDED, deliberately: a `salt` column on `AdminRecoveryCode`. Canon #43's field list is
-- exact, and the per-row salt is encoded INSIDE `codeHash`
-- (`scrypt$N=16384,r=8,p=1$<saltHex>$<hashHex>`, see `packages/core/src/authz/recovery-code.ts`).
--
-- `Session.createdAt` (the device list's "first seen") already exists — it comes from
-- `universalColumns` — so no fourth column was needed.
--
-- Rolling back leaves the schema exactly as it was:
--     ALTER TABLE "AdminUser" DROP COLUMN IF EXISTS "recoveryCodesAcknowledgedAt";
--     ALTER TABLE "Session" DROP COLUMN IF EXISTS "city";
--     DROP INDEX IF EXISTS "idx_admin_recovery_code_admin_user_id_used_at";

ALTER TABLE "AdminUser" ADD COLUMN IF NOT EXISTS "recoveryCodesAcknowledgedAt" timestamp with time zone;--> statement-breakpoint

ALTER TABLE "Session" ADD COLUMN IF NOT EXISTS "city" text;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_admin_recovery_code_admin_user_id_used_at" ON "AdminRecoveryCode" USING btree ("adminUserId","usedAt");
