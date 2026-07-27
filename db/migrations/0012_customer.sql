-- Phase 5b §2.1 — the five customer/identity tables (canon §8.2 #23–#26, PRD §20.4.6):
-- "Customer", "Address", "Session", "Wishlist", "WishlistItem", their constraints, indexes,
-- deletedBy FKs and set_updated_at() triggers. Schema only — no auth, no session logic, no
-- OTP, no passkeys, no wishlist behaviour (phases 16, 30–31 and 41 own the writers).
--
-- Idempotent, like 0005/0009: CREATE TABLE/INDEX use IF NOT EXISTS; ADD CONSTRAINT is
-- wrapped in duplicate-guard DO blocks; triggers are DROP IF EXISTS + CREATE. Running this
-- file twice changes nothing.
-- DM-03: ids are minted in TypeScript (uuid v7) — no DB default on "id".
-- DM-01: "lifetimeValueMinor" is bigint minor units; every column in this file is an
-- integer, bigint, text, citext, char, boolean, uuid, jsonb, enum or timestamptz type —
-- nothing fractional.
-- DM-04: every FK is ON DELETE NO ACTION — nothing cascades, nothing hard-deletes.

-- Canon #24 — Orders snapshot addresses (DM-02): editing an Address never rewrites history.
CREATE TABLE IF NOT EXISTS "Address" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"customerId" uuid NOT NULL,
	"label" text NOT NULL,
	"name" text NOT NULL,
	"line1" text NOT NULL,
	"line2" text,
	"city" text NOT NULL,
	"stateOrProvince" text NOT NULL,
	"postalCode" text NOT NULL,
	"countryCode" char(2) NOT NULL,
	"phone" text,
	"isDefault" boolean NOT NULL,
	"isRecipientAddress" boolean NOT NULL
);
--> statement-breakpoint
-- Canon #23 — "email" is citext: Meera@example.com and meera@example.com are one customer.
-- The DPDP/GDPR erasure job anonymises PII in place ("anonymisedAt") and leaves the
-- financial record intact (DM-04). "acceptsMarketing" defaults false — never pre-ticked
-- (NN-01). "preferredCurrency" defaults 'INR' (D1).
CREATE TABLE IF NOT EXISTS "Customer" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"email" "citext" NOT NULL,
	"firstName" text,
	"lastName" text,
	"phone" text,
	"acceptsMarketing" boolean DEFAULT false NOT NULL,
	"marketingConsentAt" timestamp with time zone,
	"locale" text NOT NULL,
	"preferredCurrency" char(3) DEFAULT 'INR' NOT NULL,
	"defaultAddressId" uuid,
	"isTrade" boolean NOT NULL,
	"gstin" text,
	"lifetimeValueMinor" bigint NOT NULL,
	"lastOrderAt" timestamp with time zone,
	"anonymisedAt" timestamp with time zone,
	CONSTRAINT "uq_customer_email" UNIQUE("email")
);
--> statement-breakpoint
-- Canon #25 — the Session TABLE and nothing else (phase 5b §3): no token minting, no
-- hashing, no KDF. "tokenHash" holds a hash — the raw token is NEVER stored. "mode" is
-- text, deliberately NOT an enum (PRD §20.4.6 #25). "subjectId" is polymorphic (Customer
-- or AdminUser) — no FK, the Media.ownerId convention.
CREATE TABLE IF NOT EXISTS "Session" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"subjectType" "session_subject_type" NOT NULL,
	"subjectId" uuid NOT NULL,
	"tokenHash" text NOT NULL,
	"mode" text NOT NULL,
	"factorsJson" jsonb NOT NULL,
	"ip" text NOT NULL,
	"userAgent" text NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"revokedAt" timestamp with time zone,
	CONSTRAINT "uq_session_token_hash" UNIQUE("tokenHash")
);
--> statement-breakpoint
-- Canon #26 — one list per Customer at v1 (OQ-09); the shared list is noindex.
CREATE TABLE IF NOT EXISTS "Wishlist" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"customerId" uuid NOT NULL,
	"shareToken" text NOT NULL,
	"isPublic" boolean NOT NULL,
	CONSTRAINT "uq_wishlist_customer_id" UNIQUE("customerId"),
	CONSTRAINT "uq_wishlist_share_token" UNIQUE("shareToken")
);
--> statement-breakpoint
-- Canon #26 — a true entity with its own id, NOT a composite-PK join table (those are
-- ShipmentLine and CouponRedemption, 5c/5d). "Item" is canon's own name here.
CREATE TABLE IF NOT EXISTS "WishlistItem" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"wishlistId" uuid NOT NULL,
	"productId" uuid NOT NULL,
	"addedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"noteToSelf" text,
	CONSTRAINT "uq_wishlist_item_wishlist_id_product_id" UNIQUE("wishlistId","productId")
);
--> statement-breakpoint

-- ── FKs (every FK indexed; nothing cascades — DM-04) ─────────────────────────────────────
-- "Customer" ↔ "Address" is a deliberate circular pair: "defaultAddressId" is nullable, so
-- there is no chicken-and-egg at insert time.
DO $$
BEGIN
  ALTER TABLE "Address" ADD CONSTRAINT "fk_address_customer_id" FOREIGN KEY ("customerId") REFERENCES "public"."Customer"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Customer" ADD CONSTRAINT "fk_customer_default_address_id" FOREIGN KEY ("defaultAddressId") REFERENCES "public"."Address"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Wishlist" ADD CONSTRAINT "fk_wishlist_customer_id" FOREIGN KEY ("customerId") REFERENCES "public"."Customer"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "WishlistItem" ADD CONSTRAINT "fk_wishlist_item_wishlist_id" FOREIGN KEY ("wishlistId") REFERENCES "public"."Wishlist"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "WishlistItem" ADD CONSTRAINT "fk_wishlist_item_product_id" FOREIGN KEY ("productId") REFERENCES "public"."Product"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_address_customer_id" ON "Address" USING btree ("customerId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_customer_default_address_id" ON "Customer" USING btree ("defaultAddressId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_session_subject_type_subject_id" ON "Session" USING btree ("subjectType","subjectId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_session_expires_at" ON "Session" USING btree ("expiresAt");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_wishlist_customer_id" ON "Wishlist" USING btree ("customerId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_wishlist_item_wishlist_id" ON "WishlistItem" USING btree ("wishlistId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_wishlist_item_product_id" ON "WishlistItem" USING btree ("productId");--> statement-breakpoint

-- ── The partial unique (SQL-only — not mirrored in Drizzle, phase 4's convention) ─────────
-- Phase 5b §2.3: a customer has at most one default address. Two isDefault=false rows are
-- legal — the predicate is the point.
CREATE UNIQUE INDEX IF NOT EXISTS "uq_address_customerid_default" ON "Address" USING btree ("customerId") WHERE "isDefault";--> statement-breakpoint

-- ── deletedBy → "AdminUser"."id" on all five tables (DM-04; the 0011 convention: new
--    tables declare their own fk_<table>_deleted_by in their own migration) ───────────────
DO $$
BEGIN
  ALTER TABLE "Address" ADD CONSTRAINT "fk_address_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Customer" ADD CONSTRAINT "fk_customer_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Session" ADD CONSTRAINT "fk_session_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Wishlist" ADD CONSTRAINT "fk_wishlist_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "WishlistItem" ADD CONSTRAINT "fk_wishlist_item_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_address_deleted_by" ON "Address" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_customer_deleted_by" ON "Customer" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_session_deleted_by" ON "Session" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_wishlist_deleted_by" ON "Wishlist" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_wishlist_item_deleted_by" ON "WishlistItem" USING btree ("deletedBy");--> statement-breakpoint

-- ── DM-06: attach phase 3's set_updated_at() to all five tables ──────────────────────────
DROP TRIGGER IF EXISTS trg_set_updated_at_address ON "Address";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_address
  BEFORE UPDATE ON "Address"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_customer ON "Customer";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_customer
  BEFORE UPDATE ON "Customer"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_session ON "Session";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_session
  BEFORE UPDATE ON "Session"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_wishlist ON "Wishlist";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_wishlist
  BEFORE UPDATE ON "Wishlist"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_wishlist_item ON "WishlistItem";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_wishlist_item
  BEFORE UPDATE ON "WishlistItem"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
