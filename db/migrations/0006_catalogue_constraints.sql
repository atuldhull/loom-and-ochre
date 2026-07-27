-- Phase 4b — the catalogue CHECKs, UNIQUEs and the query indexes (canon §8.1 DM-01…DM-14,
-- §8.2 #1–#10/#41/#42, §4.1, §4.2, §5.1; PRD §18.12 Q-1…Q-6, Q-19). DM-07: the database is
-- the last line of defence — every rule in this file is refused by Postgres with the app
-- switched off. No triggers here (4c's), no seed data (phase 6's), no write paths (phase 5's).
--
-- Naming, one scheme, greppable: chk_<table>_<rule> · uq_<table>_<cols> · idx_<table>_<cols>.
-- Everything except three objects is mirrored in db/schema/*.ts; the SQL below is the source
-- of truth, the Drizzle declaration the mirror (phase 4b §1). SQL-only, commented in their
-- schema files: chk_product_lead_time (a CASE CHECK), uq_piece_sold_order_line_id and
-- uq_product_variant_product_id_is_default (partial uniques with a WHERE).
--
-- Idempotent, like 0005: constraints are wrapped in duplicate-guard DO blocks (a re-added
-- UNIQUE raises duplicate_table — it is a relation — and a re-added CHECK duplicate_object;
-- both are caught); indexes use IF NOT EXISTS. Running this file twice changes nothing.

-- The read indexes PRD §18.12 names for Q-1…Q-6 and Q-19 (the remaining ones — unique slug
-- lookups, the InventoryItem 1:1, the ProductTag facet index — are unique constraints below
-- or already exist from 4a).
CREATE INDEX IF NOT EXISTS "idx_product_availability_type" ON "Product" USING btree ("availabilityType");
CREATE INDEX IF NOT EXISTS "idx_product_category_id_status_published_at" ON "Product" USING btree ("categoryId","status","publishedAt" DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS "idx_product_status_published_at" ON "Product" USING btree ("status","publishedAt") WHERE "status" = 'PUBLISHED' AND "deletedAt" IS NULL;
CREATE INDEX IF NOT EXISTS "idx_product_variant_product_id_position" ON "ProductVariant" USING btree ("productId","position");
-- Not an FK index and not a §18.12 read index: the price-lookup index a currency-scoped scan
-- (the derived price-band tag, canon §4.2) leans on (phase 4b §2.3).
CREATE INDEX IF NOT EXISTS "idx_variant_price_currency_price_minor" ON "VariantPrice" USING btree ("currency","priceMinor");
CREATE INDEX IF NOT EXISTS "idx_media_owner_type_owner_id_position" ON "Media" USING btree ("ownerType","ownerId","position");
CREATE INDEX IF NOT EXISTS "idx_collection_member_collection_id_position" ON "CollectionMember" USING btree ("collectionId","position");

-- The UNIQUEs. NULLS DISTINCT (the default) is correct for (editionId, editionNumber):
-- un-editioned Products all carry (NULL, NULL) and never collide (DM-13).
DO $$
BEGIN
  ALTER TABLE "Edition" ADD CONSTRAINT "uq_edition_edition_code" UNIQUE("editionCode");
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "Piece" ADD CONSTRAINT "uq_piece_piece_code" UNIQUE("pieceCode");
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  -- DM-08: Product : Variant : InventoryItem : Piece = 1 : 1 : 1 : 1.
  ALTER TABLE "Piece" ADD CONSTRAINT "uq_piece_variant_id" UNIQUE("variantId");
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "Product" ADD CONSTRAINT "uq_product_slug" UNIQUE("slug");
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "Product" ADD CONSTRAINT "uq_product_edition_id_edition_number" UNIQUE("editionId","editionNumber");
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  -- citext: a case-differing duplicate SKU is a duplicate.
  ALTER TABLE "ProductVariant" ADD CONSTRAINT "uq_product_variant_sku" UNIQUE("sku");
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  -- DM-12: a price in a currency either exists as ONE row, or does not exist.
  ALTER TABLE "VariantPrice" ADD CONSTRAINT "uq_variant_price_variant_id_currency" UNIQUE("variantId","currency");
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "InventoryItem" ADD CONSTRAINT "uq_inventory_item_variant_id" UNIQUE("variantId");
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "Redirect" ADD CONSTRAINT "uq_redirect_from_path" UNIQUE("fromPath");
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "Category" ADD CONSTRAINT "uq_category_slug" UNIQUE("slug");
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "Collection" ADD CONSTRAINT "uq_collection_slug" UNIQUE("slug");
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "Tag" ADD CONSTRAINT "uq_tag_type_slug" UNIQUE("type","slug");
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL;
END $$;

-- The CHECKs.
DO $$
BEGIN
  ALTER TABLE "Edition" ADD CONSTRAINT "chk_edition_size_positive" CHECK ("editionSize" > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "Product" ADD CONSTRAINT "chk_product_net_weight_grams_positive" CHECK ("netWeightGrams" > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "Product" ADD CONSTRAINT "chk_product_customs_value_usd_minor_positive" CHECK ("customsValueUsdMinor" > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  -- DM-13: editionId and editionNumber are both null or both set.
  ALTER TABLE "Product" ADD CONSTRAINT "chk_product_edition_both_or_neither" CHECK (("editionId" IS NULL) = ("editionNumber" IS NULL));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  -- Canon §5.1 — ONE-DIRECTIONAL on purpose, like chk_product_pre_order_release_date below:
  -- a MADE_TO_ORDER that sells out becomes SOLD_ARCHIVED while KEEPING its capacity, and a
  -- PRE_ORDER becomes LIMITED_STOCK at release while KEEPING its releaseDate. PRD §20.4.4's
  -- "null otherwise" would make both legal transitions impossible (phase 4b §2.2).
  ALTER TABLE "Product" ADD CONSTRAINT "chk_product_made_to_order_capacity" CHECK ("availabilityType" <> 'MADE_TO_ORDER' OR "capacitySlotsPerMonth" IS NOT NULL);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "Product" ADD CONSTRAINT "chk_product_pre_order_release_date" CHECK ("availabilityType" <> 'PRE_ORDER' OR "releaseDate" IS NOT NULL);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  -- Canon §5.1, all five branches (phase 4b §2.2). "leadTimeDays" is NOT NULL, so the CASE
  -- always lands on a branch. SOLD_ARCHIVED accepts >= 0: lead time is n/a once sold and the
  -- row keeps whatever it had — the ONE_OF_A_KIND → SOLD_ARCHIVED sale must never be refused
  -- by this CHECK.
  ALTER TABLE "Product" ADD CONSTRAINT "chk_product_lead_time" CHECK (
    CASE "availabilityType"
      WHEN 'ONE_OF_A_KIND' THEN "leadTimeDays" BETWEEN 1 AND 3
      WHEN 'LIMITED_STOCK' THEN "leadTimeDays" BETWEEN 1 AND 3
      WHEN 'MADE_TO_ORDER' THEN "leadTimeDays" BETWEEN 7 AND 45
      WHEN 'PRE_ORDER'     THEN "leadTimeDays" = 0
      WHEN 'SOLD_ARCHIVED' THEN "leadTimeDays" >= 0
    END
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  -- NN-12 / canon §14.6 step 10: zero and negative prices are refused at the DATABASE.
  ALTER TABLE "VariantPrice" ADD CONSTRAINT "chk_variant_price_price_minor_positive" CHECK ("priceMinor" > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "VariantPrice" ADD CONSTRAINT "chk_variant_price_compare_at_price_minor_positive" CHECK ("compareAtPriceMinor" IS NULL OR "compareAtPriceMinor" > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "VariantPrice" ADD CONSTRAINT "chk_variant_price_cost_floor_minor_positive" CHECK ("costFloorMinor" IS NULL OR "costFloorMinor" > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  -- D1: the v1 currency domain is closed — INR | USD | GBP | EUR.
  ALTER TABLE "VariantPrice" ADD CONSTRAINT "chk_variant_price_currency_v1_domain" CHECK ("currency" IN ('INR', 'USD', 'GBP', 'EUR'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  -- DM-07: CHECK (quantity >= 0) is what the FOR UPDATE decrement (phase 5) leans on.
  ALTER TABLE "InventoryItem" ADD CONSTRAINT "chk_inventory_item_quantity_non_negative" CHECK ("quantity" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "InventoryItem" ADD CONSTRAINT "chk_inventory_item_reserved_quantity_non_negative" CHECK ("reservedQuantity" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "InventoryItem" ADD CONSTRAINT "chk_inventory_item_reserved_within_quantity" CHECK ("reservedQuantity" <= "quantity");
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  -- NN-03: alt text is a genuine human sentence; '' and 'photo' are refused by the DB.
  ALTER TABLE "Media" ADD CONSTRAINT "chk_media_alt_text_min_length" CHECK (length(trim("altText")) >= 10);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  -- Canon §4.1: exactly two levels.
  ALTER TABLE "Category" ADD CONSTRAINT "chk_category_depth" CHECK ("depth" IN (1, 2));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  -- An L1 is exactly a parentless row; a leaf always has a parent.
  ALTER TABLE "Category" ADD CONSTRAINT "chk_category_root_iff_no_parent" CHECK (("depth" = 1) = ("parentId" IS NULL));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- The two partial uniques (SQL-only; their schema files carry the pointing comment).
--
-- GUARD 2 of NN-04 (DM-07b) — built NOW, before OrderLine exists and while the column carries
-- no FK: a Piece can be sold once. Phase 5 adds the FK and MUST find this already here. A
-- violation at order placement means PIECE_SOLD (DM-07c) — a business outcome, never a 500.
CREATE UNIQUE INDEX IF NOT EXISTS "uq_piece_sold_order_line_id" ON "Piece" ("soldOrderLineId") WHERE "soldOrderLineId" IS NOT NULL;
-- One default variant per Product. The predicate is exactly what PRD §20.4.4 prints —
-- deliberately no `AND "deletedAt" IS NULL` (phase 4b §2.1).
CREATE UNIQUE INDEX IF NOT EXISTS "uq_product_variant_product_id_is_default" ON "ProductVariant" ("productId") WHERE "isDefault";
