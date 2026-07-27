-- Phase 5c §2.1 — the six order-side tables (canon §8.2 #14, #15, #20, #21, #22;
-- PRD §20.4.5): "Order", "OrderLine", "Coupon", "CouponRedemption", "GiftNote", "GiftCard",
-- their constraints, indexes, deletedBy FKs and set_updated_at() triggers — plus the two
-- cross-table ALTERs at the end of the file ("Piece"."soldOrderLineId" → "OrderLine"."id"
-- and "Cart"."giftNoteId" → "GiftNote"."id").
--
-- SCHEMA ONLY — no order state machine (core/orders, later; the illegal transitions of
-- _context.md §4 are NOT enforced at the DB in 5c), no coupon logic or totals (phase 22),
-- no gift behaviour (phase 18 / OQ-14), no placement flow (phase 24), no NN-04 oversell
-- index on "OrderLine"("pieceId") — phase 25 owns that partial unique and the isVoided
-- trigger.
--
-- Idempotent, like 0012/0013: IF NOT EXISTS + duplicate-guard DO blocks + DROP TRIGGER IF
-- EXISTS. Running this file twice changes nothing.
-- DM-03: ids are minted in TypeScript (uuid v7) — no DB default on "id". "orderNumber" has
-- no DB default either: nextHumanCode(tx, 'ORDER') is its only sanctioned producer.
-- DM-01: every money column is bigint minor units; the ONLY fractional column in this file
-- is "OrderLine"."taxRatePct" numeric(5,2) — a rate, not money.
-- DM-04: every FK is ON DELETE NO ACTION — nothing cascades, nothing is hard-deleted;
-- deleting an "Order" that still has an "OrderLine" is refused.

-- Canon #20 — no permanent site-wide discounts (NN-01): the five allowed purposes are the
-- enum. "percent" and "valueMinor" are BOTH nullable (percent for PERCENT, valueMinor for
-- FIXED); there is deliberately NO cross-field CHECK tying "type" to which one is set — it
-- is not in canon or the PRD (flagged in the phase report, not built).
CREATE TABLE IF NOT EXISTS "Coupon" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"code" "citext" NOT NULL,
	"type" "coupon_type" NOT NULL,
	"percent" integer,
	"valueMinor" bigint,
	"appliesTo" "coupon_applies_to" NOT NULL,
	"minSubtotalMinor" bigint,
	"usageLimit" integer,
	"perCustomerLimit" integer,
	"startsAt" timestamp with time zone,
	"endsAt" timestamp with time zone,
	"purpose" "coupon_purpose" NOT NULL,
	CONSTRAINT "uq_coupon_code" UNIQUE("code"),
	-- NULL passes BETWEEN — a FIXED/FREE_SHIPPING coupon carries no percent, legally.
	CONSTRAINT "chk_coupon_percent_range" CHECK ("percent" BETWEEN 1 AND 100)
);
--> statement-breakpoint
-- Canon #20 / PRD §20.4.3 — a JOIN TABLE: createdAt only, NO id, NO soft-delete columns.
-- The composite PK (couponId, orderId) IS PRD §20.4.5 #20's UNIQUE (couponId, orderId).
CREATE TABLE IF NOT EXISTS "CouponRedemption" (
	"couponId" uuid NOT NULL,
	"orderId" uuid NOT NULL,
	"customerId" uuid,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "CouponRedemption_couponId_orderId_pk" PRIMARY KEY("couponId","orderId")
);
--> statement-breakpoint
-- Canon #21 — [BLOCKED: OQ-14]: the TABLE exists, the flows may be WON'T for v1. NO
-- behaviour is built behind it. "codeHash" is a hash — the plaintext code is NEVER stored.
CREATE TABLE IF NOT EXISTS "GiftCard" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"codeHash" text NOT NULL,
	"initialValueMinor" bigint NOT NULL,
	"balanceMinor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"purchaserCustomerId" uuid,
	"recipientEmail" text,
	"deliverAt" timestamp with time zone,
	"expiresAt" timestamp with time zone,
	"giftNoteId" uuid,
	CONSTRAINT "uq_gift_card_code_hash" UNIQUE("codeHash")
);
--> statement-breakpoint
-- Canon #22 — 1:1 with a Cart, an Order or a GiftCard. isHandwritten and
-- hidePricesOnPackingSlip are "always true" as a BUSINESS rule — the writer (phase 18)
-- enforces the values; canon spells no CHECK, so the DB does not.
CREATE TABLE IF NOT EXISTS "GiftNote" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"message" text NOT NULL,
	"fromName" text,
	"toName" text,
	"cardDesignId" uuid,
	"isHandwritten" boolean NOT NULL,
	"hidePricesOnPackingSlip" boolean NOT NULL,
	CONSTRAINT "chk_gift_note_message_length" CHECK (length("message") <= 300)
);
--> statement-breakpoint
-- Canon #14 — the immutable record of a purchase, on three independent axes: status,
-- paymentStatus, fulfillmentStatus. Renders entirely from its own snapshots (DM-02).
-- "commissionRequestId" has NO FK here: CommissionRequest is phase 5d's table and the two
-- form a cycle — both FKs land by ALTER in 0016 after both tables exist.
CREATE TABLE IF NOT EXISTS "Order" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"orderNumber" text NOT NULL,
	"customerId" uuid,
	"email" "citext" NOT NULL,
	"status" "order_status" NOT NULL,
	"paymentStatus" "payment_status" NOT NULL,
	"fulfillmentStatus" "fulfillment_status" NOT NULL,
	"currency" char(3) NOT NULL,
	"subtotalMinor" bigint NOT NULL,
	"shippingMinor" bigint NOT NULL,
	"taxMinor" bigint NOT NULL,
	"discountMinor" bigint NOT NULL,
	"totalMinor" bigint NOT NULL,
	"taxBreakdownJson" jsonb NOT NULL,
	"gstin" text,
	"placeOfSupply" text,
	-- DM-02: an Order never joins to a live Product (or Address) to render itself.
	"billingAddressSnapshotJson" jsonb NOT NULL,
	"shippingAddressSnapshotJson" jsonb NOT NULL,
	"isGift" boolean NOT NULL,
	"giftNoteId" uuid,
	"orderNote" text,
	"promisedShipDate" date,
	"promisedDeliveryFrom" date,
	"promisedDeliveryTo" date,
	"queuePosition" integer,
	"holdReason" "hold_reason",
	"cancellationReason" text,
	"commissionRequestId" uuid,
	"channel" "order_channel" NOT NULL,
	"placedAt" timestamp with time zone,
	"completedAt" timestamp with time zone,
	CONSTRAINT "uq_order_order_number" UNIQUE("orderNumber"),
	-- A fully discounted ₹0 order is legal; a negative one never is.
	CONSTRAINT "chk_order_total_minor_non_negative" CHECK ("totalMinor" >= 0),
	-- Canon §6.1: an ON_HOLD order always tells the customer why; same for a cancellation.
	CONSTRAINT "chk_order_on_hold_has_reason" CHECK ("status" <> 'ON_HOLD' OR "holdReason" IS NOT NULL),
	CONSTRAINT "chk_order_cancelled_has_reason" CHECK ("status" <> 'CANCELLED' OR "cancellationReason" IS NOT NULL)
);
--> statement-breakpoint
-- Canon #15 — the snapshot table (DM-02): all twelve snapshot columns NOT NULL. Four of
-- them (unitPriceMinor, currency, taxRatePct, taxAmountMinor) do not end in Snapshot —
-- canon DM-02's own spelling, deliberate. "variantId" is a reference for REPORTING ONLY.
-- "isVoided" is denormalised and TRIGGER-MAINTAINED (DM-07a) — the trigger AND the partial
-- unique index on ("pieceId") WHERE "pieceId" IS NOT NULL AND "isVoided" = false are
-- phase 25's, deliberately absent here.
CREATE TABLE IF NOT EXISTS "OrderLine" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"orderId" uuid NOT NULL,
	"variantId" uuid NOT NULL,
	"pieceId" uuid,
	"titleSnapshot" text NOT NULL,
	"skuSnapshot" text NOT NULL,
	"productSlugSnapshot" text NOT NULL,
	"mediaUrlSnapshot" text NOT NULL,
	"unitPriceMinor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	-- A rate, not money — one of the only two numeric columns in the whole of phase 5.
	"taxRatePct" numeric(5, 2) NOT NULL,
	"taxAmountMinor" bigint NOT NULL,
	"availabilityTypeSnapshot" "availability_type" NOT NULL,
	"leadTimeDaysSnapshot" integer NOT NULL,
	"hsCodeSnapshot" text NOT NULL,
	"countryOfOriginSnapshot" char(2) NOT NULL,
	"quantity" integer NOT NULL,
	"fulfillmentStatus" "fulfillment_status" NOT NULL,
	"personalisationText" text,
	"isFinalSale" boolean NOT NULL,
	"isVoided" boolean DEFAULT false NOT NULL,
	-- §14.6 step 10 / PRD §20.4.8: zero and negative prices are refused at the database.
	CONSTRAINT "chk_order_line_unit_price_minor_positive" CHECK ("unitPriceMinor" > 0),
	CONSTRAINT "chk_order_line_quantity_positive" CHECK ("quantity" > 0)
);
--> statement-breakpoint

-- ── FKs (every FK indexed; nothing cascades — DM-04) ─────────────────────────────────────
DO $$
BEGIN
  ALTER TABLE "CouponRedemption" ADD CONSTRAINT "fk_coupon_redemption_coupon_id" FOREIGN KEY ("couponId") REFERENCES "public"."Coupon"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "CouponRedemption" ADD CONSTRAINT "fk_coupon_redemption_order_id" FOREIGN KEY ("orderId") REFERENCES "public"."Order"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "CouponRedemption" ADD CONSTRAINT "fk_coupon_redemption_customer_id" FOREIGN KEY ("customerId") REFERENCES "public"."Customer"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "GiftCard" ADD CONSTRAINT "fk_gift_card_purchaser_customer_id" FOREIGN KEY ("purchaserCustomerId") REFERENCES "public"."Customer"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "GiftCard" ADD CONSTRAINT "fk_gift_card_gift_note_id" FOREIGN KEY ("giftNoteId") REFERENCES "public"."GiftNote"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Order" ADD CONSTRAINT "fk_order_customer_id" FOREIGN KEY ("customerId") REFERENCES "public"."Customer"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Order" ADD CONSTRAINT "fk_order_gift_note_id" FOREIGN KEY ("giftNoteId") REFERENCES "public"."GiftNote"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "OrderLine" ADD CONSTRAINT "fk_order_line_order_id" FOREIGN KEY ("orderId") REFERENCES "public"."Order"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "OrderLine" ADD CONSTRAINT "fk_order_line_variant_id" FOREIGN KEY ("variantId") REFERENCES "public"."ProductVariant"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "OrderLine" ADD CONSTRAINT "fk_order_line_piece_id" FOREIGN KEY ("pieceId") REFERENCES "public"."Piece"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_coupon_redemption_coupon_id" ON "CouponRedemption" USING btree ("couponId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_coupon_redemption_order_id" ON "CouponRedemption" USING btree ("orderId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_coupon_redemption_customer_id" ON "CouponRedemption" USING btree ("customerId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_gift_card_purchaser_customer_id" ON "GiftCard" USING btree ("purchaserCustomerId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_gift_card_gift_note_id" ON "GiftCard" USING btree ("giftNoteId");--> statement-breakpoint
-- idx_order_customer_id is the mechanical FK index (every fk_* has a same-suffix idx_*);
-- idx_order_customer_id_placed_at is PRD §20.4.5 #14's own query index — both, on purpose.
CREATE INDEX IF NOT EXISTS "idx_order_customer_id" ON "Order" USING btree ("customerId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_order_customer_id_placed_at" ON "Order" USING btree ("customerId","placedAt");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_order_gift_note_id" ON "Order" USING btree ("giftNoteId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_order_status" ON "Order" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_order_payment_status" ON "Order" USING btree ("paymentStatus");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_order_fulfillment_status" ON "Order" USING btree ("fulfillmentStatus");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_order_commission_request_id" ON "Order" USING btree ("commissionRequestId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_order_email" ON "Order" USING btree ("email");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_order_line_order_id" ON "OrderLine" USING btree ("orderId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_order_line_variant_id" ON "OrderLine" USING btree ("variantId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_order_line_piece_id" ON "OrderLine" USING btree ("pieceId");--> statement-breakpoint

-- ── deletedBy → "AdminUser"."id" on the five soft-deletable tables (DM-04; the 0011
--    convention — CouponRedemption is a join table and has no deletedBy) ──────────────────
DO $$
BEGIN
  ALTER TABLE "Coupon" ADD CONSTRAINT "fk_coupon_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "GiftCard" ADD CONSTRAINT "fk_gift_card_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "GiftNote" ADD CONSTRAINT "fk_gift_note_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Order" ADD CONSTRAINT "fk_order_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "OrderLine" ADD CONSTRAINT "fk_order_line_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_coupon_deleted_by" ON "Coupon" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_gift_card_deleted_by" ON "GiftCard" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_gift_note_deleted_by" ON "GiftNote" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_order_deleted_by" ON "Order" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_order_line_deleted_by" ON "OrderLine" USING btree ("deletedBy");--> statement-breakpoint

-- ── DM-06: attach phase 3's set_updated_at() to every new table except the join table ─────
DROP TRIGGER IF EXISTS trg_set_updated_at_coupon ON "Coupon";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_coupon
  BEFORE UPDATE ON "Coupon"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_gift_card ON "GiftCard";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_gift_card
  BEFORE UPDATE ON "GiftCard"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_gift_note ON "GiftNote";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_gift_note
  BEFORE UPDATE ON "GiftNote"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_order ON "Order";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_order
  BEFORE UPDATE ON "Order"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_order_line ON "OrderLine";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_order_line
  BEFORE UPDATE ON "OrderLine"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

-- ── The two cross-table ALTERs (phase 5c §2.4) ────────────────────────────────────────────
-- Phase 4 created "Piece"."soldOrderLineId" as a bare uuid with the partial unique index
-- uq_piece_sold_order_line_id (NN-04 GUARD 2, DM-07b). The FK lands NOW that OrderLine
-- exists; the index is NOT touched — it must survive this migration exactly as 0006 built
-- it. The FK name is the phase file's, verbatim (it deviates from the snake scheme, like
-- 5b's chk_cartline_quantity_positive).
DO $$
BEGIN
  ALTER TABLE "Piece" ADD CONSTRAINT "fk_piece_soldorderlineid" FOREIGN KEY ("soldOrderLineId") REFERENCES "public"."OrderLine"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_piece_soldorderlineid" ON "Piece" USING btree ("soldOrderLineId");--> statement-breakpoint
-- 5b left "Cart"."giftNoteId" a bare uuid because GiftNote did not exist — the debt is paid
-- here. SQL-only: cart.ts keeps the bare uuid so cart.ts never imports orders.ts.
DO $$
BEGIN
  ALTER TABLE "Cart" ADD CONSTRAINT "fk_cart_giftnoteid" FOREIGN KEY ("giftNoteId") REFERENCES "public"."GiftNote"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cart_giftnoteid" ON "Cart" USING btree ("giftNoteId");
