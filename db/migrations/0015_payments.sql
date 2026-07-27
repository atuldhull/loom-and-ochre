-- Phase 5c §2.1 — "Payment" and "Refund" (canon §8.2 #16/#17, PRD §20.4.5, AMENDMENT-01),
-- their constraints, indexes, deletedBy FKs, set_updated_at() triggers, and the over-refund
-- trigger trg_refund_not_exceeding_payment.
--
-- SCHEMA ONLY — no gateway client, no Razorpay, no Stripe, no adapters/, no checkout
-- session, no webhook handler, no jobs/payment-verify.ts, no refund call (NFR-SEC-270/272;
-- phases 23/24/25/26 build the flow). This file gives them the two tables and the two
-- NOT NULL idempotency keys, and stops.
--
-- DM-11: a retry that cannot reuse its key must not be made. Both keys are text NOT NULL,
-- server-generated, and persisted BEFORE the first gateway call.
-- DM-01: every money column is bigint minor units; the ONLY fractional column in this file
-- is "Payment"."fxRate" numeric(18,8) — a rate, not money.
-- DM-04: every FK is ON DELETE NO ACTION — a "Refund" is never hard-deleted from under its
-- "Payment", nor a "Payment" from under its "Order".
-- NO PAN, EVER. NO CVV. No card-number fragment of any kind is a column here.
--
-- Idempotent, like 0014: IF NOT EXISTS + duplicate-guard DO blocks + CREATE OR REPLACE
-- FUNCTION + DROP TRIGGER IF EXISTS. Running this file twice changes nothing.

-- Canon #16 — n:1 Order. The gateway is chosen server-side from Order.currency and reached
-- by a full 303 redirect (AMENDMENT-01); no UI, email or state machine ever branches on
-- "gateway". "capturedAt" is written ONLY after a server-side verified capture (NFR-SEC-272).
CREATE TABLE IF NOT EXISTS "Payment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"orderId" uuid NOT NULL,
	"gateway" "payment_gateway" NOT NULL,
	"gatewayIntentId" text NOT NULL,
	"gatewayPaymentId" text,
	"kind" "payment_kind" NOT NULL,
	-- payment_method contains COD — [BLOCKED: OQ-05]: modelled, not enabled, nothing built for it.
	"method" "payment_method" NOT NULL,
	"amountMinor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"status" "payment_status" NOT NULL,
	-- A rate, not money — one of the only two numeric columns in the whole of phase 5.
	"fxRate" numeric(18, 8),
	"settlementCurrency" char(3) NOT NULL,
	"idempotencyKey" text NOT NULL,
	"authorizedAt" timestamp with time zone,
	"capturedAt" timestamp with time zone,
	"failureCode" text,
	-- DM-11: the capture/void dedupe — a retried capture reuses its key or is not made.
	CONSTRAINT "uq_payment_orderid_idempotencykey" UNIQUE("orderId","idempotencyKey"),
	CONSTRAINT "uq_payment_gateway_gateway_intent_id" UNIQUE("gateway","gatewayIntentId"),
	CONSTRAINT "chk_payment_amount_minor_positive" CHECK ("amountMinor" > 0)
);
--> statement-breakpoint
-- Canon #17 — n:1 Payment. A double refund is, financially, the mirror image of NN-04 (and
-- the easier mistake to make): the oversell auto-refund (AMENDMENT-01 §3/§7.4) writes this
-- row, key first, BEFORE the gateway call. "status" is payment_status — there is NO
-- refund_status type, deliberately.
CREATE TABLE IF NOT EXISTS "Refund" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"orderId" uuid NOT NULL,
	"paymentId" uuid NOT NULL,
	"amountMinor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"reason" text NOT NULL,
	"gatewayRefundId" text,
	"status" "payment_status" NOT NULL,
	"initiatedBy" uuid NOT NULL,
	"idempotencyKey" text NOT NULL,
	-- DM-11: the refund dedupe — a retried refund step reuses its key or is not made.
	CONSTRAINT "uq_refund_orderid_paymentid_idempotencykey" UNIQUE("orderId","paymentId","idempotencyKey"),
	CONSTRAINT "chk_refund_amount_minor_positive" CHECK ("amountMinor" > 0)
);
--> statement-breakpoint

-- ── FKs (every FK indexed; nothing cascades — DM-04) ─────────────────────────────────────
DO $$
BEGIN
  ALTER TABLE "Payment" ADD CONSTRAINT "fk_payment_order_id" FOREIGN KEY ("orderId") REFERENCES "public"."Order"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Refund" ADD CONSTRAINT "fk_refund_order_id" FOREIGN KEY ("orderId") REFERENCES "public"."Order"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Refund" ADD CONSTRAINT "fk_refund_payment_id" FOREIGN KEY ("paymentId") REFERENCES "public"."Payment"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
-- Every refund has a named admin actor (D5) — 5a's AdminUser.
DO $$
BEGIN
  ALTER TABLE "Refund" ADD CONSTRAINT "fk_refund_initiated_by" FOREIGN KEY ("initiatedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_payment_order_id" ON "Payment" USING btree ("orderId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_refund_order_id" ON "Refund" USING btree ("orderId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_refund_payment_id" ON "Refund" USING btree ("paymentId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_refund_initiated_by" ON "Refund" USING btree ("initiatedBy");--> statement-breakpoint

-- ── deletedBy → "AdminUser"."id" (DM-04; the 0011 convention) ─────────────────────────────
DO $$
BEGIN
  ALTER TABLE "Payment" ADD CONSTRAINT "fk_payment_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Refund" ADD CONSTRAINT "fk_refund_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_payment_deleted_by" ON "Payment" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_refund_deleted_by" ON "Refund" USING btree ("deletedBy");--> statement-breakpoint

-- ── DM-06: attach phase 3's set_updated_at() ──────────────────────────────────────────────
DROP TRIGGER IF EXISTS trg_set_updated_at_payment ON "Payment";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_payment
  BEFORE UPDATE ON "Payment"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_refund ON "Refund";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_refund
  BEFORE UPDATE ON "Refund"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

-- ---------------------------------------------------------------------------------------
-- trg_refund_not_exceeding_payment — PRD §20.4.5 #17: the sum of a Payment's refunds may
-- never exceed that Payment's "amountMinor". No cleverness in the money path (_context.md
-- §10): long, obvious SQL.
--
-- What counts towards the sum (and what does not):
--   - a Refund whose "status" is FAILED or EXPIRED moved no money — it does NOT count;
--   - a soft-deleted Refund ("deletedAt" IS NOT NULL) does NOT count (DM-04);
--   - everything else — UNPAID/pending through PAID/REFUNDED — DOES count: a refund that
--     MIGHT settle must reserve its slice of the payment, or two in-flight refunds could
--     both pass and together overdraw it.
--
-- The UPDATE double-count trap: on UPDATE the row being updated is ALREADY in the table,
-- so the sum excludes it by "id" ("Refund"."id" <> NEW."id") and adds NEW's values back —
-- otherwise editing a legal ₹100 refund to ₹150 against a ₹150 payment would sum
-- 100 + 150 = 250 and wrongly refuse. On INSERT the same predicate is harmless: NEW."id"
-- is not in the table yet, so it excludes nothing.
--
-- The RAISE token is an API (tests grep it): REFUND_EXCEEDS_PAYMENT. Do not reword it.
CREATE OR REPLACE FUNCTION refund_not_exceeding_payment() RETURNS trigger AS $$
DECLARE
  payment_amount_minor bigint;
  counted_refunds_minor bigint;
BEGIN
  SELECT "amountMinor"
    INTO payment_amount_minor
    FROM "Payment"
   WHERE "id" = NEW."paymentId";

  -- No such Payment: stay silent and let fk_refund_payment_id report the real problem
  -- (one rule per guard — phase 4c's convention).
  IF payment_amount_minor IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(SUM("amountMinor"), 0)
    INTO counted_refunds_minor
    FROM "Refund"
   WHERE "paymentId" = NEW."paymentId"
     AND "id" <> NEW."id"                        -- never count the row being updated twice
     AND "status" NOT IN ('FAILED', 'EXPIRED')   -- these moved no money
     AND "deletedAt" IS NULL;                    -- DM-04: a soft-deleted Refund does not exist

  -- Add the NEW row itself, under the same counting rules.
  IF NEW."status" NOT IN ('FAILED', 'EXPIRED') AND NEW."deletedAt" IS NULL THEN
    counted_refunds_minor := counted_refunds_minor + NEW."amountMinor";
  END IF;

  IF counted_refunds_minor > payment_amount_minor THEN
    RAISE EXCEPTION 'REFUND_EXCEEDS_PAYMENT: the sum of refunds may not exceed the payment (DM-11, PRD §20.4.5 #17)';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_refund_not_exceeding_payment ON "Refund";--> statement-breakpoint
CREATE TRIGGER trg_refund_not_exceeding_payment
  BEFORE INSERT OR UPDATE ON "Refund"
  FOR EACH ROW EXECUTE FUNCTION refund_not_exceeding_payment();
