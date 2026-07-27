-- Phase 4a — the 13 catalogue tables (canon §8.2 #1–#10, #41, #42; PRD §20.4.4 as amended
-- by DM-12/DM-13). Tables, columns, defaults, PKs, the named FKs and their indexes, and the
-- set_updated_at() attachments — NOTHING else. Every CHECK, UNIQUE, partial unique, non-FK
-- index and business trigger is 4b/4c's, deliberately.
--
-- Canon-over-PRD amendments built here (phase prompt §1):
--   * Product.basePriceMinor / Product.currency are GONE — price lives only on VariantPrice
--     (DM-12; an INR row is mandatory, enforced in a later sub-phase).
--   * ProductVariant.priceMinor / compareAtPriceMinor / currency are GONE (DM-12).
--   * Product.editionSize is GONE — it lives on Edition; Product carries editionId +
--     editionNumber (DM-13).
-- Deliberately absent columns: Product.searchVector (search phase), Product.embedding
-- (phase 10). Deliberately absent FKs: Piece.coaId, Piece.soldOrderLineId (COA and OrderLine
-- are phase 5 — phase 5 adds the FKs), Media.ownerId (polymorphic, never an FK), deletedBy
-- (AdminUser is phase 5).
-- DM-03: ids are minted in TypeScript (uuid v7) — no DB default on "id".
-- DM-01: every *Minor column is bigint. "customsValueUsdMinor" carries its currency in its
-- name (customs declarations are USD-denominated) — deliberately no sibling currency column.
-- The one non-integer column in this file, "hoursToMake" (precision 5, scale 1), is hours,
-- not a price — it is the single permitted hit of the phase's DM-01 type grep.

CREATE TABLE IF NOT EXISTS "Edition" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"editionCode" text NOT NULL,
	"title" text NOT NULL,
	"editionSize" integer NOT NULL
);

CREATE TABLE IF NOT EXISTS "Piece" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"variantId" uuid NOT NULL,
	"pieceCode" text NOT NULL,
	"uniqueDimensionsMmJson" jsonb NOT NULL,
	"uniqueNotes" text,
	"madeOn" date,
	"photographedOn" date,
	"coaId" uuid,
	"soldOrderLineId" uuid
);

CREATE TABLE IF NOT EXISTS "Product" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"slug" "citext" NOT NULL,
	"title" text NOT NULL,
	"subtitle" text,
	"descriptionHtml" text,
	"storyHtml" text,
	"availabilityType" "availability_type" NOT NULL,
	"categoryId" uuid NOT NULL,
	"leadTimeDays" integer NOT NULL,
	"capacitySlotsPerMonth" integer,
	"releaseDate" date,
	"restockPolicy" "restock_policy" DEFAULT 'NEVER' NOT NULL,
	"editionId" uuid,
	"editionNumber" integer,
	"hoursToMake" numeric(5, 1),
	"provenanceItemsJson" jsonb,
	"ageGradingMonthsMin" integer,
	"hasSmallParts" boolean,
	"safetyCertificationJson" jsonb,
	"hsCode" text NOT NULL,
	"countryOfOrigin" char(2) NOT NULL,
	"materialsDeclaration" text NOT NULL,
	"isHandmadeDeclaration" boolean NOT NULL,
	"netWeightGrams" integer NOT NULL,
	"customsValueUsdMinor" bigint NOT NULL,
	"siblingOfProductId" uuid,
	"isGiftable" boolean DEFAULT true NOT NULL,
	"isPersonalisable" boolean DEFAULT false NOT NULL,
	"seoTitle" text,
	"seoDescription" text,
	"status" "product_status" DEFAULT 'DRAFT' NOT NULL,
	"publishedAt" timestamp with time zone,
	"soldAt" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "ProductVariant" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"productId" uuid NOT NULL,
	"sku" "citext" NOT NULL,
	"variantSlug" text NOT NULL,
	"title" text NOT NULL,
	"optionValuesJson" jsonb,
	"weightGrams" integer NOT NULL,
	"dimensionsMmJson" jsonb NOT NULL,
	"gtin" text,
	"position" integer NOT NULL,
	"isDefault" boolean NOT NULL
);

CREATE TABLE IF NOT EXISTS "VariantPrice" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"variantId" uuid NOT NULL,
	"currency" char(3) NOT NULL,
	"priceMinor" bigint NOT NULL,
	"compareAtPriceMinor" bigint,
	"costFloorMinor" bigint
);

CREATE TABLE IF NOT EXISTS "InventoryItem" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"variantId" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"reservedQuantity" integer NOT NULL,
	"location" text DEFAULT 'STUDIO' NOT NULL,
	"trackInventory" boolean DEFAULT true NOT NULL
);

CREATE TABLE IF NOT EXISTS "Media" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"cloudinaryPublicId" text NOT NULL,
	"ownerType" "media_owner_type" NOT NULL,
	"ownerId" uuid NOT NULL,
	"role" "media_role" NOT NULL,
	"altText" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"dominantHex" char(7),
	"zoomAssetPublicId" text,
	"position" integer NOT NULL,
	"isVideo" boolean NOT NULL,
	"videoDurationSec" integer
);

CREATE TABLE IF NOT EXISTS "Redirect" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"fromPath" text NOT NULL,
	"toPath" text NOT NULL,
	"statusCode" integer DEFAULT 301 NOT NULL,
	"reason" text NOT NULL
);

CREATE TABLE IF NOT EXISTS "Category" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"parentId" uuid,
	"depth" integer NOT NULL,
	"position" integer NOT NULL,
	"seoTitle" text,
	"seoDescription" text,
	"heroMediaId" uuid
);

CREATE TABLE IF NOT EXISTS "Collection" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"heroMediaId" uuid,
	"startsAt" timestamp with time zone,
	"endsAt" timestamp with time zone,
	"isFeatured" boolean NOT NULL,
	"robots" text NOT NULL,
	"seoTitle" text,
	"seoDescription" text
);

CREATE TABLE IF NOT EXISTS "CollectionMember" (
	"collectionId" uuid NOT NULL,
	"productId" uuid NOT NULL,
	"position" integer NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "CollectionMember_collectionId_productId_pk" PRIMARY KEY("collectionId","productId")
);

CREATE TABLE IF NOT EXISTS "ProductTag" (
	"productId" uuid NOT NULL,
	"tagId" uuid NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ProductTag_productId_tagId_pk" PRIMARY KEY("productId","tagId")
);

CREATE TABLE IF NOT EXISTS "Tag" (
	"id" uuid PRIMARY KEY NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"deletedAt" timestamp with time zone,
	"deletedBy" uuid,
	"deleteReason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"type" "tag_type" NOT NULL,
	"slug" text NOT NULL,
	"label" text NOT NULL,
	"isDerived" boolean NOT NULL
);

DO $$
BEGIN
  ALTER TABLE "Piece" ADD CONSTRAINT "fk_piece_variant_id" FOREIGN KEY ("variantId") REFERENCES "public"."ProductVariant"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "Product" ADD CONSTRAINT "fk_product_category_id" FOREIGN KEY ("categoryId") REFERENCES "public"."Category"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "Product" ADD CONSTRAINT "fk_product_edition_id" FOREIGN KEY ("editionId") REFERENCES "public"."Edition"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "Product" ADD CONSTRAINT "fk_product_sibling_of_product_id" FOREIGN KEY ("siblingOfProductId") REFERENCES "public"."Product"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "ProductVariant" ADD CONSTRAINT "fk_product_variant_product_id" FOREIGN KEY ("productId") REFERENCES "public"."Product"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "VariantPrice" ADD CONSTRAINT "fk_variant_price_variant_id" FOREIGN KEY ("variantId") REFERENCES "public"."ProductVariant"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "InventoryItem" ADD CONSTRAINT "fk_inventory_item_variant_id" FOREIGN KEY ("variantId") REFERENCES "public"."ProductVariant"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "Category" ADD CONSTRAINT "fk_category_parent_id" FOREIGN KEY ("parentId") REFERENCES "public"."Category"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "Category" ADD CONSTRAINT "fk_category_hero_media_id" FOREIGN KEY ("heroMediaId") REFERENCES "public"."Media"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "Collection" ADD CONSTRAINT "fk_collection_hero_media_id" FOREIGN KEY ("heroMediaId") REFERENCES "public"."Media"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "CollectionMember" ADD CONSTRAINT "fk_collection_member_collection_id" FOREIGN KEY ("collectionId") REFERENCES "public"."Collection"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "CollectionMember" ADD CONSTRAINT "fk_collection_member_product_id" FOREIGN KEY ("productId") REFERENCES "public"."Product"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "ProductTag" ADD CONSTRAINT "fk_product_tag_product_id" FOREIGN KEY ("productId") REFERENCES "public"."Product"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER TABLE "ProductTag" ADD CONSTRAINT "fk_product_tag_tag_id" FOREIGN KEY ("tagId") REFERENCES "public"."Tag"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
CREATE INDEX IF NOT EXISTS "idx_piece_variant_id" ON "Piece" USING btree ("variantId");
CREATE INDEX IF NOT EXISTS "idx_product_category_id" ON "Product" USING btree ("categoryId");
CREATE INDEX IF NOT EXISTS "idx_product_edition_id" ON "Product" USING btree ("editionId");
CREATE INDEX IF NOT EXISTS "idx_product_sibling_of_product_id" ON "Product" USING btree ("siblingOfProductId");
CREATE INDEX IF NOT EXISTS "idx_product_variant_product_id" ON "ProductVariant" USING btree ("productId");
CREATE INDEX IF NOT EXISTS "idx_variant_price_variant_id" ON "VariantPrice" USING btree ("variantId");
CREATE INDEX IF NOT EXISTS "idx_inventory_item_variant_id" ON "InventoryItem" USING btree ("variantId");
CREATE INDEX IF NOT EXISTS "idx_category_parent_id" ON "Category" USING btree ("parentId");
CREATE INDEX IF NOT EXISTS "idx_category_hero_media_id" ON "Category" USING btree ("heroMediaId");
CREATE INDEX IF NOT EXISTS "idx_collection_hero_media_id" ON "Collection" USING btree ("heroMediaId");
CREATE INDEX IF NOT EXISTS "idx_collection_member_collection_id" ON "CollectionMember" USING btree ("collectionId");
CREATE INDEX IF NOT EXISTS "idx_collection_member_product_id" ON "CollectionMember" USING btree ("productId");
CREATE INDEX IF NOT EXISTS "idx_product_tag_product_id" ON "ProductTag" USING btree ("productId");
CREATE INDEX IF NOT EXISTS "idx_product_tag_tag_id" ON "ProductTag" USING btree ("tagId");

-- DM-06: attach phase 3's set_updated_at() (created, unattached, in 0003) to every table
-- that has "updatedAt" — the 11 entity tables. ProductTag and CollectionMember are join
-- tables (createdAt only) and get no trigger.
DROP TRIGGER IF EXISTS trg_set_updated_at_edition ON "Edition";
CREATE TRIGGER trg_set_updated_at_edition
  BEFORE UPDATE ON "Edition"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_set_updated_at_piece ON "Piece";
CREATE TRIGGER trg_set_updated_at_piece
  BEFORE UPDATE ON "Piece"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_set_updated_at_product ON "Product";
CREATE TRIGGER trg_set_updated_at_product
  BEFORE UPDATE ON "Product"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_set_updated_at_product_variant ON "ProductVariant";
CREATE TRIGGER trg_set_updated_at_product_variant
  BEFORE UPDATE ON "ProductVariant"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_set_updated_at_variant_price ON "VariantPrice";
CREATE TRIGGER trg_set_updated_at_variant_price
  BEFORE UPDATE ON "VariantPrice"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_set_updated_at_inventory_item ON "InventoryItem";
CREATE TRIGGER trg_set_updated_at_inventory_item
  BEFORE UPDATE ON "InventoryItem"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_set_updated_at_media ON "Media";
CREATE TRIGGER trg_set_updated_at_media
  BEFORE UPDATE ON "Media"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_set_updated_at_redirect ON "Redirect";
CREATE TRIGGER trg_set_updated_at_redirect
  BEFORE UPDATE ON "Redirect"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_set_updated_at_category ON "Category";
CREATE TRIGGER trg_set_updated_at_category
  BEFORE UPDATE ON "Category"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_set_updated_at_collection ON "Collection";
CREATE TRIGGER trg_set_updated_at_collection
  BEFORE UPDATE ON "Collection"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_set_updated_at_tag ON "Tag";
CREATE TRIGGER trg_set_updated_at_tag
  BEFORE UPDATE ON "Tag"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
