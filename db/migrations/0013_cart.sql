-- Phase 5b §2.1 — the three cart tables (canon §8.2 #11–#13, PRD §20.4.5): "Cart",
-- "CartLine", "Reservation", their constraints, indexes, deletedBy FKs and set_updated_at()
-- triggers. "Customer" already exists (0012) — "Cart"."customerId" references it.
--
-- Schema only — NO cart logic (phases 17/18), NO coupons (phase 22) and NO reservation
-- engine: no FOR UPDATE, no decrement, no expiry sweep, no re-anchoring to
-- sessionExpiresAt + reservationGraceMinutes (AMENDMENT-01 §6). Phase 20 owns every line of
-- that; this file gives it the tables and the partial unique index it will lean on.
--
-- Idempotent, like 0012: IF NOT EXISTS + duplicate-guard DO blocks + DROP TRIGGER IF
-- EXISTS. Running this file twice changes nothing.
-- DM-03: ids are minted in TypeScript (uuid v7) — no DB default on "id".
-- DM-01: "unitPriceMinorAtAdd" is bigint minor units; every column in this file is an
-- integer, bigint, text, citext, char, boolean, uuid, enum or timestamptz type — nothing
-- fractional.
-- DM-04: every FK is ON DELETE NO ACTION — nothing cascades; deleting a "Cart" that still
-- has a "CartLine" or a "Reservation" is refused.

-- Canon #11 — "token" is the opaque HttpOnly cookie value: deliberately uuid, never
-- rendered, never in a URL (phase 5b §2.2). NULL "customerId" ⇒ GUEST — guest checkout is
-- never blocked, never nagged. Totals are recomputed server-side on every read.
-- "giftNoteId" has NO FK here: GiftNote is phase 5c's table; 5c's migration owes this
-- column its fk_cart_gift_note_id.
CREATE TABLE IF NOT EXISTS "Cart" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"token" uuid NOT NULL,
	"customerId" uuid,
	"currency" char(3) NOT NULL,
	"isGift" boolean NOT NULL,
	"giftNoteId" uuid,
	"couponCode" "citext",
	"expiresAt" timestamp with time zone NOT NULL,
	CONSTRAINT "uq_cart_token" UNIQUE("token")
);
--> statement-breakpoint
-- Canon #12 — "unitPriceMinorAtAdd" is for change detection ONLY; the authoritative price
-- is re-read at checkout (§14.6 step 9). "personalisationText" is [BLOCKED: OQ-12] — the
-- column exists, no behaviour does. "quantity" > 0 at the DB; forcing it to 1 for
-- ONE_OF_A_KIND is phase 17's cart logic.
CREATE TABLE IF NOT EXISTS "CartLine" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"cartId" uuid NOT NULL,
	"variantId" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"unitPriceMinorAtAdd" bigint NOT NULL,
	"personalisationText" text,
	"lineAvailabilityType" "availability_type" NOT NULL,
	CONSTRAINT "chk_cartline_quantity_positive" CHECK ("quantity" > 0)
);
--> statement-breakpoint
-- Canon #13, AMENDMENT-01 §6 — created at CHECKOUT START (+20 min), never at add-to-cart;
-- re-anchored at hand-off (max 35 min from the redirect). The lifetimes live in the engine
-- (phase 20) and in Setting rows, not in this DDL. Expiry is belt-and-braces: an Inngest
-- job AND a WHERE "expiresAt" > now() read guard — never one or the other.
CREATE TABLE IF NOT EXISTS "Reservation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"cartId" uuid NOT NULL,
	"variantId" uuid NOT NULL,
	"pieceId" uuid,
	"quantity" integer NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"status" "reservation_status" NOT NULL
);
--> statement-breakpoint

-- ── FKs (every FK indexed; nothing cascades — DM-04) ─────────────────────────────────────
DO $$
BEGIN
  ALTER TABLE "Cart" ADD CONSTRAINT "fk_cart_customer_id" FOREIGN KEY ("customerId") REFERENCES "public"."Customer"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "CartLine" ADD CONSTRAINT "fk_cart_line_cart_id" FOREIGN KEY ("cartId") REFERENCES "public"."Cart"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "CartLine" ADD CONSTRAINT "fk_cart_line_variant_id" FOREIGN KEY ("variantId") REFERENCES "public"."ProductVariant"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Reservation" ADD CONSTRAINT "fk_reservation_cart_id" FOREIGN KEY ("cartId") REFERENCES "public"."Cart"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Reservation" ADD CONSTRAINT "fk_reservation_variant_id" FOREIGN KEY ("variantId") REFERENCES "public"."ProductVariant"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Reservation" ADD CONSTRAINT "fk_reservation_piece_id" FOREIGN KEY ("pieceId") REFERENCES "public"."Piece"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cart_customer_id" ON "Cart" USING btree ("customerId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cart_expires_at" ON "Cart" USING btree ("expiresAt");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cart_line_cart_id" ON "CartLine" USING btree ("cartId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cart_line_variant_id" ON "CartLine" USING btree ("variantId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_reservation_cart_id" ON "Reservation" USING btree ("cartId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_reservation_variant_id" ON "Reservation" USING btree ("variantId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_reservation_piece_id" ON "Reservation" USING btree ("pieceId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_reservation_expires_at_status" ON "Reservation" USING btree ("expiresAt","status");--> statement-breakpoint

-- ── The partial unique (SQL-only — not mirrored in Drizzle, phase 4's convention) ─────────
-- NN-04: one live Reservation per Piece is the last line of defence — the guard the whole
-- reservation engine (phase 20) leans on. A second ACTIVE row on the same "pieceId" is a
-- 23505; a CONSUMED/EXPIRED/RELEASED row on the same "pieceId" is legal — the predicate is
-- the point. NULL "pieceId" rows (non-one-of-a-kind lines) never collide.
CREATE UNIQUE INDEX IF NOT EXISTS "uq_reservation_pieceid_active" ON "Reservation" USING btree ("pieceId") WHERE "status" = 'ACTIVE';--> statement-breakpoint

-- ── deletedBy → "AdminUser"."id" on all three tables (DM-04; the 0011 convention) ─────────
DO $$
BEGIN
  ALTER TABLE "Cart" ADD CONSTRAINT "fk_cart_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "CartLine" ADD CONSTRAINT "fk_cart_line_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Reservation" ADD CONSTRAINT "fk_reservation_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cart_deleted_by" ON "Cart" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cart_line_deleted_by" ON "CartLine" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_reservation_deleted_by" ON "Reservation" USING btree ("deletedBy");--> statement-breakpoint

-- ── DM-06: attach phase 3's set_updated_at() to all three tables ─────────────────────────
DROP TRIGGER IF EXISTS trg_set_updated_at_cart ON "Cart";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_cart
  BEFORE UPDATE ON "Cart"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_cart_line ON "CartLine";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_cart_line
  BEFORE UPDATE ON "CartLine"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_set_updated_at_reservation ON "Reservation";--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_reservation
  BEFORE UPDATE ON "Reservation"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
