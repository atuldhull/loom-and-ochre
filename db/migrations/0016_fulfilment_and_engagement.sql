-- Phase 5d §2.1 — the last nine tables of phase 5 (canon §8.2 #18, #19, #27, #28, #29,
-- #30, #31, #32; PRD §20.4.5–20.4.6): "Shipment", "ShipmentLine", "Return",
-- "ProductionUpdate", "COA", "WaitlistEntry", "Review", "EnquiryMessage",
-- "CommissionRequest" — their constraints, indexes, deletedBy FKs and set_updated_at()
-- triggers — plus the cross-table ALTER at the end of the file
-- ("Piece"."coaId" → "COA"."id", phase 4's debt).
--
-- SCHEMA ONLY — no fulfilment logic (phases 21/29), no returns/RMA flow (phase 25), no
-- commission state machine (core/commissions, phases 38/43 — not one of
-- commission_status's fourteen transitions is validated at the DB here), no review
-- moderation (phase 41), no waitlist notification job (phase 42), no enquiry threading
-- (phase 27), no COA document generation (phase 28).
--
-- Idempotent, like 0012–0015: IF NOT EXISTS + duplicate-guard DO blocks + DROP TRIGGER IF
-- EXISTS. Running this file twice changes nothing.
-- DM-03: ids are minted in TypeScript (uuid v7) — no DB default on "id". "commissionRef"
-- and "coaNumber" have no DB default either: nextHumanCode(tx, 'COMMISSION' | 'COA') is
-- their only sanctioned producer.
-- DM-01: every *Minor column is bigint minor units ("insuredValueMinor",
-- "quotedPriceMinor", "extraRevisionPriceMinor"); this file adds NO fractional column at all.
-- DM-04: every FK is ON DELETE NO ACTION — nothing cascades, nothing is hard-deleted;
-- deleting a "Shipment" that still has a "ShipmentLine" is refused.

-- Canon #29 — the bespoke brief. NOT an AvailabilityType (canon §5.4). "commissionRef" is
-- text (LO-C-0031), never a uuid. The quote-time fields are nullable — a SUBMITTED request
-- has no quote yet. "extraRevisionPriceMinor" is [BLOCKED: OQ-07] — column only, no
-- behaviour. "depositOrderId"/"balanceOrderId" have NO FK here: the Order ↔
-- CommissionRequest cycle lands by ALTER in 0017 after both tables exist.
CREATE TABLE IF NOT EXISTS "CommissionRequest" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"commissionRef" text NOT NULL,
	"customerId" uuid,
	"email" text NOT NULL,
	"status" "commission_status" NOT NULL,
	"refProductId" uuid,
	"intendedUse" text,
	"sizeBrief" text,
	"colourBrief" text,
	-- uuid[] exactly as canon prints them — polymorphic-uuid convention, no FK, no
	-- invented join table (phase 5d §2.2).
	"roomPhotoMediaIds" uuid[],
	"referenceMediaIds" uuid[],
	"budgetBand" text,
	"neededByDate" date,
	"quotedPriceMinor" bigint,
	"currency" char(3),
	"quotedLeadTimeDays" integer,
	"queuePosition" integer,
	"revisionsIncluded" integer NOT NULL,
	"revisionsRemaining" integer NOT NULL,
	"extraRevisionPriceMinor" bigint,
	"depositOrderId" uuid,
	"balanceOrderId" uuid,
	"isFinalSale" boolean NOT NULL,
	CONSTRAINT "uq_commission_request_commission_ref" UNIQUE("commissionRef")
);
--> statement-breakpoint
-- Canon #30 — the thread the owner replies to from Console AND Studio Mode (D4/SM-01).
-- "threadId" is polymorphic (COMMISSION ⇒ CommissionRequest.id) — no FK, like Media.ownerId.
CREATE TABLE IF NOT EXISTS "EnquiryMessage" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"threadType" "enquiry_thread_type" NOT NULL,
	"threadId" uuid NOT NULL,
	"direction" "enquiry_direction" NOT NULL,
	"authorType" "enquiry_author_type" NOT NULL,
	"bodyText" text NOT NULL,
	"mediaIds" uuid[],
	"sentAt" timestamp with time zone NOT NULL,
	"readAt" timestamp with time zone
);
--> statement-breakpoint
-- Canon #28 — verified purchase REQUIRED ("orderId" NOT NULL); UNIQUE (orderId, productId)
-- is PRD §20.4.8's "two reviews from one purchase" stopper. Low ratings are displayed,
-- never suppressed (NN-10) — moderation is phase 41's.
CREATE TABLE IF NOT EXISTS "Review" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"productId" uuid NOT NULL,
	"customerId" uuid NOT NULL,
	"orderId" uuid NOT NULL,
	"rating" integer NOT NULL,
	"title" text,
	"body" text,
	"photoMediaIds" uuid[],
	"status" "review_status" NOT NULL,
	"publishedAt" timestamp with time zone,
	"artisanReplyHtml" text,
	"repliedAt" timestamp with time zone,
	CONSTRAINT "uq_review_order_id_product_id" UNIQUE("orderId","productId"),
	CONSTRAINT "chk_review_rating_range" CHECK ("rating" BETWEEN 1 AND 5)
);
--> statement-breakpoint
-- Canon #27 — our replacement for fake scarcity (NN-02). The partial unique below allows
-- the same (email, productId, type) to re-join AFTER being notified.
CREATE TABLE IF NOT EXISTS "WaitlistEntry" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"email" text NOT NULL,
	"customerId" uuid,
	"productId" uuid,
	"collectionId" uuid,
	"type" "waitlist_type" NOT NULL,
	"consentSource" text NOT NULL,
	"notifiedAt" timestamp with time zone,
	"convertedOrderId" uuid
);
--> statement-breakpoint
-- Canon #32 — 1:1 Piece; one certificate per Piece, one number ever. "Mandatory for every
-- ONE_OF_A_KIND Piece" is a later phase's publish/fulfilment gate, NOT a constraint here.
-- "coaNumber" is text (LO-COA-0007), never a uuid, no DB default.
CREATE TABLE IF NOT EXISTS "COA" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"pieceId" uuid NOT NULL,
	"coaNumber" text NOT NULL,
	"pdfAssetId" text,
	"issuedAt" timestamp with time zone,
	"signedBy" text,
	"orderId" uuid,
	CONSTRAINT "uq_coa_piece_id" UNIQUE("pieceId"),
	CONSTRAINT "uq_coa_coa_number" UNIQUE("coaNumber")
);
--> statement-breakpoint
-- Canon #31 — what stops long lead times becoming cancellations. The 30|60|90 cadence is
-- locked at the DB.
CREATE TABLE IF NOT EXISTS "ProductionUpdate" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"orderId" uuid NOT NULL,
	"orderLineId" uuid,
	"commissionRequestId" uuid,
	"percentComplete" integer NOT NULL,
	"note" text,
	"mediaIds" uuid[],
	"sentAt" timestamp with time zone NOT NULL,
	CONSTRAINT "chk_production_update_percent_complete" CHECK ("percentComplete" IN (30, 60, 90))
);
--> statement-breakpoint
-- Canon #19 — "orderLineIds"/"photoMediaIds" are uuid[] exactly as canon prints them.
-- "returnShippingPaidBy" is TEXT, NOT an enum (PRD §20.4.5 #19 — do not create a type).
CREATE TABLE IF NOT EXISTS "Return" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"orderId" uuid NOT NULL,
	"orderLineIds" uuid[] NOT NULL,
	"reason" "return_reason" NOT NULL,
	"status" "return_status" NOT NULL,
	"photoMediaIds" uuid[],
	"resolution" "return_resolution",
	"returnShippingPaidBy" text NOT NULL,
	"openedAt" timestamp with time zone NOT NULL
);
--> statement-breakpoint
-- Canon #18 — n:1 Order; a mixed in-stock + MTO Order ships in two parcels by default.
-- Every piece is insured ("insuredValueMinor" NOT NULL — bigint minor units, DM-01).
-- Canon/PRD define NO status column on Shipment, so there is no idx_shipment_status.
CREATE TABLE IF NOT EXISTS "Shipment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"orderId" uuid NOT NULL,
	"carrier" text NOT NULL,
	"service" text NOT NULL,
	"trackingNumber" text,
	"trackingUrl" text,
	"shippedAt" timestamp with time zone,
	"deliveredAt" timestamp with time zone,
	"insuredValueMinor" bigint NOT NULL,
	"parcelWeightGrams" integer NOT NULL,
	"customsDeclarationJson" jsonb
);
--> statement-breakpoint
-- Canon #18 / PRD §20.4.3 — a JOIN TABLE: createdAt only, NO id, NO soft-delete columns.
-- It does NOT cascade from "Shipment" (DM-04).
CREATE TABLE IF NOT EXISTS "ShipmentLine" (
	"shipmentId" uuid NOT NULL,
	"orderLineId" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ShipmentLine_shipmentId_orderLineId_pk" PRIMARY KEY("shipmentId","orderLineId"),
	CONSTRAINT "chk_shipment_line_quantity_positive" CHECK ("quantity" > 0)
);
--> statement-breakpoint

-- ── FKs (every FK indexed; nothing cascades — DM-04) ─────────────────────────────────────
DO $$
BEGIN
  ALTER TABLE "CommissionRequest" ADD CONSTRAINT "fk_commission_request_customer_id" FOREIGN KEY ("customerId") REFERENCES "public"."Customer"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "CommissionRequest" ADD CONSTRAINT "fk_commission_request_ref_product_id" FOREIGN KEY ("refProductId") REFERENCES "public"."Product"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Review" ADD CONSTRAINT "fk_review_product_id" FOREIGN KEY ("productId") REFERENCES "public"."Product"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Review" ADD CONSTRAINT "fk_review_customer_id" FOREIGN KEY ("customerId") REFERENCES "public"."Customer"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Review" ADD CONSTRAINT "fk_review_order_id" FOREIGN KEY ("orderId") REFERENCES "public"."Order"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "fk_waitlist_entry_customer_id" FOREIGN KEY ("customerId") REFERENCES "public"."Customer"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "fk_waitlist_entry_product_id" FOREIGN KEY ("productId") REFERENCES "public"."Product"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "fk_waitlist_entry_collection_id" FOREIGN KEY ("collectionId") REFERENCES "public"."Collection"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "fk_waitlist_entry_converted_order_id" FOREIGN KEY ("convertedOrderId") REFERENCES "public"."Order"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "COA" ADD CONSTRAINT "fk_coa_piece_id" FOREIGN KEY ("pieceId") REFERENCES "public"."Piece"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "COA" ADD CONSTRAINT "fk_coa_order_id" FOREIGN KEY ("orderId") REFERENCES "public"."Order"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "ProductionUpdate" ADD CONSTRAINT "fk_production_update_order_id" FOREIGN KEY ("orderId") REFERENCES "public"."Order"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "ProductionUpdate" ADD CONSTRAINT "fk_production_update_order_line_id" FOREIGN KEY ("orderLineId") REFERENCES "public"."OrderLine"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "ProductionUpdate" ADD CONSTRAINT "fk_production_update_commission_request_id" FOREIGN KEY ("commissionRequestId") REFERENCES "public"."CommissionRequest"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Return" ADD CONSTRAINT "fk_return_order_id" FOREIGN KEY ("orderId") REFERENCES "public"."Order"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Shipment" ADD CONSTRAINT "fk_shipment_order_id" FOREIGN KEY ("orderId") REFERENCES "public"."Order"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "ShipmentLine" ADD CONSTRAINT "fk_shipment_line_shipment_id" FOREIGN KEY ("shipmentId") REFERENCES "public"."Shipment"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "ShipmentLine" ADD CONSTRAINT "fk_shipment_line_order_line_id" FOREIGN KEY ("orderLineId") REFERENCES "public"."OrderLine"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_commission_request_customer_id" ON "CommissionRequest" USING btree ("customerId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_commission_request_ref_product_id" ON "CommissionRequest" USING btree ("refProductId");--> statement-breakpoint
-- The Console queue reads by state; the customer looks herself up by email (§2.3).
CREATE INDEX IF NOT EXISTS "idx_commission_request_status" ON "CommissionRequest" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_commission_request_email" ON "CommissionRequest" USING btree ("email");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_enquiry_message_thread_type_thread_id_sent_at" ON "EnquiryMessage" USING btree ("threadType","threadId","sentAt");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_review_product_id" ON "Review" USING btree ("productId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_review_customer_id" ON "Review" USING btree ("customerId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_review_order_id" ON "Review" USING btree ("orderId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_review_product_id_status_published_at" ON "Review" USING btree ("productId","status","publishedAt");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_waitlist_entry_customer_id" ON "WaitlistEntry" USING btree ("customerId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_waitlist_entry_product_id" ON "WaitlistEntry" USING btree ("productId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_waitlist_entry_collection_id" ON "WaitlistEntry" USING btree ("collectionId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_waitlist_entry_converted_order_id" ON "WaitlistEntry" USING btree ("convertedOrderId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_waitlist_entry_product_id_type_notified_at" ON "WaitlistEntry" USING btree ("productId","type","notifiedAt");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_coa_piece_id" ON "COA" USING btree ("pieceId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_coa_order_id" ON "COA" USING btree ("orderId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_production_update_order_id" ON "ProductionUpdate" USING btree ("orderId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_production_update_order_line_id" ON "ProductionUpdate" USING btree ("orderLineId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_production_update_commission_request_id" ON "ProductionUpdate" USING btree ("commissionRequestId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_production_update_created_at" ON "ProductionUpdate" USING btree ("createdAt");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_return_order_id" ON "Return" USING btree ("orderId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_return_status" ON "Return" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_shipment_order_id" ON "Shipment" USING btree ("orderId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_shipment_line_shipment_id" ON "ShipmentLine" USING btree ("shipmentId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_shipment_line_order_line_id" ON "ShipmentLine" USING btree ("orderLineId");--> statement-breakpoint

-- ── The waitlist partial unique (phase 5d §2.3 — PRD §20.4.6 #27) ─────────────────────────
-- SQL-only, NOT mirrored in Drizzle (phase 4's convention for partial uniques): the same
-- (email, productId, type) may hold at most ONE un-notified entry; once notifiedAt is set,
-- the triple may join again — the partial predicate is the point.
CREATE UNIQUE INDEX IF NOT EXISTS "uq_waitlist_entry_email_product_id_type"
  ON "WaitlistEntry" ("email","productId","type") WHERE "notifiedAt" IS NULL;--> statement-breakpoint

-- ── deletedBy → "AdminUser"."id" on the eight soft-deletable tables (DM-04; the 0011
--    convention — ShipmentLine is a join table and has no deletedBy) ──────────────────────
DO $$
BEGIN
  ALTER TABLE "COA" ADD CONSTRAINT "fk_coa_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "CommissionRequest" ADD CONSTRAINT "fk_commission_request_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "EnquiryMessage" ADD CONSTRAINT "fk_enquiry_message_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "ProductionUpdate" ADD CONSTRAINT "fk_production_update_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Return" ADD CONSTRAINT "fk_return_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Review" ADD CONSTRAINT "fk_review_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Shipment" ADD CONSTRAINT "fk_shipment_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "fk_waitlist_entry_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_coa_deleted_by" ON "COA" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_commission_request_deleted_by" ON "CommissionRequest" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_enquiry_message_deleted_by" ON "EnquiryMessage" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_production_update_deleted_by" ON "ProductionUpdate" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_return_deleted_by" ON "Return" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_review_deleted_by" ON "Review" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_shipment_deleted_by" ON "Shipment" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_waitlist_entry_deleted_by" ON "WaitlistEntry" USING btree ("deletedBy");--> statement-breakpoint

-- ── DM-06: attach phase 3's set_updated_at() to every new table except the join table ─────
DROP TRIGGER IF EXISTS trg_set_updated_at_coa ON "COA";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_coa
  BEFORE UPDATE ON "COA"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_commission_request ON "CommissionRequest";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_commission_request
  BEFORE UPDATE ON "CommissionRequest"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_enquiry_message ON "EnquiryMessage";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_enquiry_message
  BEFORE UPDATE ON "EnquiryMessage"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_production_update ON "ProductionUpdate";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_production_update
  BEFORE UPDATE ON "ProductionUpdate"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_return ON "Return";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_return
  BEFORE UPDATE ON "Return"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_review ON "Review";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_review
  BEFORE UPDATE ON "Review"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_shipment ON "Shipment";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_shipment
  BEFORE UPDATE ON "Shipment"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_waitlist_entry ON "WaitlistEntry";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_waitlist_entry
  BEFORE UPDATE ON "WaitlistEntry"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

-- ── The cross-table ALTER (phase 5d §2.4) ─────────────────────────────────────────────────
-- Phase 4 created "Piece"."coaId" as a bare uuid because COA did not exist. The FK lands
-- NOW. The name is the phase file's, verbatim (it deviates from the snake scheme, like
-- fk_piece_soldorderlineid). Phase 4's partial unique uq_piece_sold_order_line_id (NN-04
-- GUARD 2, 0006) is NOT touched — it must survive this migration exactly as 0006 built it.
DO $$
BEGIN
  ALTER TABLE "Piece" ADD CONSTRAINT "fk_piece_coaid" FOREIGN KEY ("coaId") REFERENCES "public"."COA"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_piece_coaid" ON "Piece" USING btree ("coaId");
