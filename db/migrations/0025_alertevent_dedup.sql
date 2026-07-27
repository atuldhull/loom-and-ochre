-- 0025_alertevent_dedup.sql — phase 33d §2.3/2.5. Additive + idempotent (the 04a convention: this
-- file re-runs with exit 0). TWO NULLABLE COLUMNS AND ONE PARTIAL UNIQUE INDEX on "AlertEvent".
-- Nothing is dropped, nothing is rewritten, no existing column changes type.
--
-- WHY THIS IS SAFE FOR THE ROWS ALREADY IN THERE: phases 24a/31b/31d/32c/32d/33c have been writing
-- "AlertEvent" rows with sentAt=null for the delivery machine 33d finally builds. Both new columns
-- are NULL on every one of them, and the index is PARTIAL (`WHERE "dedupeKey" IS NOT NULL`), so the
-- existing rows cost nothing and never collide on NULL.
--
--   * "entityId" — the row the alert is ABOUT (the SEC-252 dedup key, and the join 33e's template
--     uses to render before/after). Nullable: a login-burst alert is about no single entity.
--   * "dedupeKey" — SEC-252. The app writes `alert:<type>:<entityId|none>:<channel>:<minute>` and a
--     flood collapses to ONE row per (type, entityId, channel, minute) via this unique index plus
--     INSERT … ON CONFLICT DO NOTHING — never an application-level check-then-insert, which races
--     with itself under exactly the concurrency that makes a flood a flood (the same mechanism as
--     "AuditLog"."dedupeKey", migration 0024). `channel` is in the key because AlertEvent.channel is
--     NOT NULL and one alert on two channels is two rows (phase 31d's recovery alert), so a key
--     without it would reject a legitimate second row. (SEC-252's printed (type,entityId,minute) is
--     a canon-vs-schema wording gap — reported.)
ALTER TABLE "AlertEvent" ADD COLUMN IF NOT EXISTS "entityId" uuid;--> statement-breakpoint
ALTER TABLE "AlertEvent" ADD COLUMN IF NOT EXISTS "dedupeKey" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_alertevent_dedupekey
  ON "AlertEvent" USING btree ("dedupeKey") WHERE "dedupeKey" IS NOT NULL;
