-- 0019_pdp_buybox — phase 9a (availability projection and the capacity ledger).
-- Exactly the phase file §2.3's four items, reconciled against the tree:
--   1. UNIQUE ("productId", "variantSlug") on "ProductVariant" + a defensive backfill —
--      the column has existed since phase 4 (canon §8.2 #2), NOT NULL and seeded with real
--      slugs; phase 4 was told to leave the uniqueness rule to a later phase (4b §2's
--      flagged-not-built list). This is that phase.
--   2. "Product"."leadTimeWhy" text NULL — the AC-PDP-07 *why* line's column. NOT in canon
--      §8.2 #1: proposed canon addition, Lead-PM flag.
--   3. "InventoryItem"."batchSize" — NOT ADDED: phase 7B (0018) already built batchSize on
--      "Product" (the phase file's "only if phase 7 did not already add it" branch; two
--      batchSize columns is a phase failure). The tree wins.
--   4. "CapacityBooking" — PRD §11.5.5.1 (proposed entity X-22), created EARLY and READ-ONLY:
--      exactly the PRD column list, NO weekly-WIP CHECK/trigger, NO writer — phases 20/24/36
--      own those; phase 36 expects to find the table already here. Not universalColumns:
--      bookings are RELEASED ("releasedAt"), never soft-deleted (DM-04 — history is evidence),
--      so there is no updatedAt, no set_updated_at trigger and no deletedBy.
-- Plus the three Setting rows §2.2/§2.3 need (NN-07: a tunable is a Setting, never an env
-- var, never a literal in core/): deliveryBufferDays = 2, studioClosureDates = [] (an array
-- of {"from","to"} inclusive 'YYYY-MM-DD' ranges), mtoHorizonMonths = 3 (provisional, PRD
-- §11.5.2 step 3).
--
-- Idempotent: IF NOT EXISTS / duplicate_object guards throughout; the raw file re-runs with
-- exit 0 (the phase-4 convention).

DO $$ BEGIN
  CREATE TYPE "public"."capacity_booking_source" AS ENUM('ORDER', 'QUOTE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "CapacityBooking" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"orderLineId" uuid,
	"productId" uuid NOT NULL,
	"isoWeek" text NOT NULL,
	"isoMonth" text NOT NULL,
	"source" "capacity_booking_source" NOT NULL,
	"releasedAt" timestamp with time zone,
	-- One OrderLine, one booking, forever (PRD §11.5.5.1) — what makes phase 24's insert
	-- idempotent under a webhook replay or a double-submit. UNIQUE NULLs are distinct: open
	-- fixture/quote bookings with no line never collide.
	CONSTRAINT "uq_capacity_booking_order_line_id" UNIQUE("orderLineId")
);
--> statement-breakpoint
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "leadTimeWhy" text;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "CapacityBooking" ADD CONSTRAINT "fk_capacity_booking_order_line_id" FOREIGN KEY ("orderLineId") REFERENCES "public"."OrderLine"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "CapacityBooking" ADD CONSTRAINT "fk_capacity_booking_product_id" FOREIGN KEY ("productId") REFERENCES "public"."Product"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_capacity_booking_order_line_id" ON "CapacityBooking" USING btree ("orderLineId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_capacity_booking_product_id" ON "CapacityBooking" USING btree ("productId");--> statement-breakpoint
-- The one hot read this phase adds: open bookings per (product, month) — the buy box's
-- slotsRemaining count (§2.3). Partial: released bookings are history, not capacity.
CREATE INDEX IF NOT EXISTS "idx_capacity_booking_product_id_iso_month" ON "CapacityBooking" USING btree ("productId","isoMonth") WHERE "releasedAt" IS NULL;--> statement-breakpoint

-- The §2.3 backfill, defensive: "variantSlug" is NOT NULL since phase 4 and every seeded row
-- carries a real slug, so only a blank could ever exist. Blanks backfill from the variant's
-- title, kebab-cased; the isDefault variant's slug is 'default' (phase file §2.3 item 1).
UPDATE "ProductVariant"
SET "variantSlug" = CASE
  WHEN "isDefault" THEN 'default'
  ELSE trim(BOTH '-' FROM regexp_replace(lower("title"), '[^a-z0-9]+', '-', 'g'))
END
WHERE btrim("variantSlug") = '';--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "ProductVariant" ADD CONSTRAINT "uq_product_variant_product_id_variant_slug" UNIQUE("productId","variantSlug");
-- duplicate_table: ADD CONSTRAINT ... UNIQUE materialises as an index, so a re-run raises
-- 42P07, not duplicate_object.
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL; END $$;--> statement-breakpoint

-- NN-07: the delivery-promise tunables live in Setting (0009's seed carries neither key).
-- JSON value TYPES are load-bearing: numbers are JSON numbers; studioClosureDates is a JSON
-- array of inclusive civil-date ranges [{"from":"YYYY-MM-DD","to":"YYYY-MM-DD"}, ...] —
-- empty at launch; the owner records Diwali/illness closures in the Console (a later phase).
INSERT INTO "Setting" ("id", "key", "valueJson", "scope") VALUES
  (gen_random_uuid(), 'deliveryBufferDays',  '2'::jsonb,  'GLOBAL'),
  (gen_random_uuid(), 'studioClosureDates',  '[]'::jsonb, 'GLOBAL'),
  (gen_random_uuid(), 'mtoHorizonMonths',    '3'::jsonb,  'GLOBAL')
ON CONFLICT ("key", "scope") DO NOTHING;
