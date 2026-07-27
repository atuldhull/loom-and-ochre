-- Phase 5d §2.4 — the Order ↔ CommissionRequest cycle, closed. Both tables exist now
-- (Order since 0014, CommissionRequest since 0016), so all three FKs land here by ALTER
-- TABLE — a cycle cannot be expressed with .references() in both directions in Drizzle
-- without a circular import, so all three are SQL-only (pointing comments live in
-- db/schema/orders.ts and db/schema/engagement.ts).
--
-- The three constraint names are the phase file's AC 9 strings, VERBATIM — they deviate
-- from the snake scheme exactly like 5c's fk_piece_soldorderlineid / fk_cart_giftnoteid
-- (the AC is a command someone runs; the name must match it).
--
-- Idempotent: duplicate-guard DO blocks + IF (NOT) EXISTS. Running this file twice changes
-- nothing. DM-04: all three are ON DELETE NO ACTION — nothing cascades.

-- 5c left "Order"."commissionRequestId" a bare uuid because CommissionRequest did not
-- exist — the debt is paid here.
DO $$
BEGIN
  ALTER TABLE "Order" ADD CONSTRAINT "fk_order_commissionrequestid" FOREIGN KEY ("commissionRequestId") REFERENCES "public"."CommissionRequest"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
-- Every FK gets a same-suffix index (phase 4's rule). 0014's idx_order_commission_request_id
-- covered this column under the query-index name; it is replaced by the FK-derived name so
-- the column keeps exactly ONE index — same definition, new name.
CREATE INDEX IF NOT EXISTS "idx_order_commissionrequestid" ON "Order" USING btree ("commissionRequestId");--> statement-breakpoint
DROP INDEX IF EXISTS "idx_order_commission_request_id";--> statement-breakpoint

-- A CommissionRequest spawns 0..2 Orders — the 50% deposit and the balance (canon #29,
-- AMENDMENT-01: both are paid on the gateway's hosted page; NO payment path is built here).
DO $$
BEGIN
  ALTER TABLE "CommissionRequest" ADD CONSTRAINT "fk_commissionrequest_depositorderid" FOREIGN KEY ("depositOrderId") REFERENCES "public"."Order"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_commissionrequest_depositorderid" ON "CommissionRequest" USING btree ("depositOrderId");--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "CommissionRequest" ADD CONSTRAINT "fk_commissionrequest_balanceorderid" FOREIGN KEY ("balanceOrderId") REFERENCES "public"."Order"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_commissionrequest_balanceorderid" ON "CommissionRequest" USING btree ("balanceOrderId");
