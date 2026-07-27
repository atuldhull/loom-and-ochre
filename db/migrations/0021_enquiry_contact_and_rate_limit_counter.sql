-- 0021_enquiry_contact_and_rate_limit_counter.sql — phase 14e §2B/§2C: the ONE migration of
-- this sub-phase. It does two things and nothing else.
--
-- (1) THE CANON GAP — AN ESCALATION ON CANON §8.2 #30.
--     Canon #30 lists `EnquiryMessage` as exactly:
--         id · threadType · threadId · direction · authorType · bodyText · mediaIds[] ·
--         sentAt · readAt
--     There is no email, no name, no topic and no product reference. A GUEST has no `Customer`
--     row, so the address they typed into the contact form would be LOST: the confirmation
--     promises "Aarti will reply to {email}" (§5.1.24, FLOW-12) and the phase-38 inbox would
--     have nobody to reply to. That is a gap in the canon, not a licence to improvise — so the
--     most boring, most reversible option is taken ONCE, here, so phase 38 inherits a shape
--     rather than undoing one (_context.md §9).
--     FIVE NULLABLE COLUMNS. No new enum type (canon's enum list is closed and 14e may not
--     touch it — `topic` is TYPED TEXT). No column is made NOT NULL. Every existing row stays
--     valid, so this is safe to run on a live table, and rolling it back with the five
--     `DROP COLUMN`s at the bottom of this comment leaves the table exactly as it was:
--         ALTER TABLE "EnquiryMessage"
--           DROP CONSTRAINT IF EXISTS "fk_enquiry_message_product_id",
--           DROP COLUMN IF EXISTS "senderEmail", DROP COLUMN IF EXISTS "senderName",
--           DROP COLUMN IF EXISTS "topic",       DROP COLUMN IF EXISTS "productId",
--           DROP COLUMN IF EXISTS "orderRefText";
--         DROP TABLE IF EXISTS "RateLimitCounter";
--
--     `senderEmail` is citext (the phase file names the type): `A@b.com` and `a@b.com` are one
--     address, and the fifth citext column in the schema is not a new convention.
--     `orderRefText` is TEXT, not an FK, and is never resolved at submit time (FLOW-12 A1 — a
--     "that email doesn't match the order" message would be an enumeration oracle).
--     `productId` IS an FK: it is attached SERVER-SIDE from the PDP context (FLOW-12.4), so a
--     dangling value would be our bug, not a visitor's input.
--
-- (2) THE RATE-LIMIT FALLBACK COUNTER (§19.11.1's fail-closed rule for writes).
--     Redis is the fast path; if it is unreachable the limiter falls back to THIS table; if
--     both are down the write is REFUSED, never waved through. `bucketKey` holds an IP or the
--     SHA-256 of a lowercased address — never an address in plaintext (constraint 5).
--     `bua_app` inherits SELECT/INSERT/UPDATE (never DELETE) from ALTER DEFAULT PRIVILEGES,
--     which is exactly what the ON CONFLICT upsert needs.
--
-- Idempotent (the 04a convention): the raw file re-runs via psql with exit 0.

CREATE TABLE IF NOT EXISTS "RateLimitCounter" (
	"bucketKey" text NOT NULL,
	"windowStart" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_rate_limit_counter" PRIMARY KEY("bucketKey","windowStart")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_rate_limit_counter_window_start" ON "RateLimitCounter" USING btree ("windowStart");--> statement-breakpoint

ALTER TABLE "EnquiryMessage" ADD COLUMN IF NOT EXISTS "senderEmail" "citext";--> statement-breakpoint
ALTER TABLE "EnquiryMessage" ADD COLUMN IF NOT EXISTS "senderName" text;--> statement-breakpoint
ALTER TABLE "EnquiryMessage" ADD COLUMN IF NOT EXISTS "topic" text;--> statement-breakpoint
ALTER TABLE "EnquiryMessage" ADD COLUMN IF NOT EXISTS "productId" uuid;--> statement-breakpoint
ALTER TABLE "EnquiryMessage" ADD COLUMN IF NOT EXISTS "orderRefText" text;--> statement-breakpoint

DO $$ BEGIN
	ALTER TABLE "EnquiryMessage" ADD CONSTRAINT "fk_enquiry_message_product_id" FOREIGN KEY ("productId") REFERENCES "public"."Product"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
	WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_enquiry_message_product_id" ON "EnquiryMessage" USING btree ("productId");
