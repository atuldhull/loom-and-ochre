-- Phase 5a §2.8 — the deletedBy → "AdminUser"."id" FK backfill (DM-04: delete = deletedAt +
-- deletedBy + deleteReason; deletedBy is WHO, and now that "AdminUser" exists it is an
-- enforced reference). Phase 4 left deletedBy a bare uuid ("AdminUser is phase 5"); this
-- file resolves that note on all 11 soft-deletable phase-4 tables (the two join tables,
-- "ProductTag" and "CollectionMember", carry createdAt only — no deletedBy, no FK) and on
-- the 6 soft-deletable phase-5a tables ("WebhookEvent" is append-only — no deletedBy).
-- "AuditLog" is append-only too and carries no deletedBy.
--
-- Raw SQL ONLY, deliberately not mirrored in Drizzle: declaring these in
-- db/schema/_columns.ts would make _columns.ts import admin.ts, and every schema module
-- imports _columns.ts — a circular import (_columns.ts carries the pointing comment).
-- Tables created in 5b/5c/5d declare their own fk_<table>_deleted_by in their own migration.
--
-- Every FK gets an index; ON DELETE NO ACTION — nothing cascades, nothing hard-deletes.
-- Idempotent: duplicate-guard DO blocks + IF NOT EXISTS, like 0005/0006.

DO $$
BEGIN
  ALTER TABLE "AdminCredential" ADD CONSTRAINT "fk_admin_credential_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "AdminRecoveryCode" ADD CONSTRAINT "fk_admin_recovery_code_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
-- Self-referential on purpose: deactivating (soft-deleting) one AdminUser is done by another
-- AdminUser — or by herself; either way the actor is an admin.
DO $$
BEGIN
  ALTER TABLE "AdminUser" ADD CONSTRAINT "fk_admin_user_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "AlertEvent" ADD CONSTRAINT "fk_alert_event_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Category" ADD CONSTRAINT "fk_category_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Collection" ADD CONSTRAINT "fk_collection_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "ConsentRecord" ADD CONSTRAINT "fk_consent_record_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Edition" ADD CONSTRAINT "fk_edition_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "InventoryItem" ADD CONSTRAINT "fk_inventory_item_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Media" ADD CONSTRAINT "fk_media_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Piece" ADD CONSTRAINT "fk_piece_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Product" ADD CONSTRAINT "fk_product_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "ProductVariant" ADD CONSTRAINT "fk_product_variant_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Redirect" ADD CONSTRAINT "fk_redirect_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Setting" ADD CONSTRAINT "fk_setting_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "Tag" ADD CONSTRAINT "fk_tag_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "VariantPrice" ADD CONSTRAINT "fk_variant_price_deleted_by" FOREIGN KEY ("deletedBy") REFERENCES "public"."AdminUser"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_admin_credential_deleted_by" ON "AdminCredential" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_admin_recovery_code_deleted_by" ON "AdminRecoveryCode" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_admin_user_deleted_by" ON "AdminUser" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_alert_event_deleted_by" ON "AlertEvent" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_category_deleted_by" ON "Category" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_collection_deleted_by" ON "Collection" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_consent_record_deleted_by" ON "ConsentRecord" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_edition_deleted_by" ON "Edition" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_inventory_item_deleted_by" ON "InventoryItem" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_media_deleted_by" ON "Media" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_piece_deleted_by" ON "Piece" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_product_deleted_by" ON "Product" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_product_variant_deleted_by" ON "ProductVariant" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_redirect_deleted_by" ON "Redirect" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_setting_deleted_by" ON "Setting" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tag_deleted_by" ON "Tag" USING btree ("deletedBy");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_variant_price_deleted_by" ON "VariantPrice" USING btree ("deletedBy");
