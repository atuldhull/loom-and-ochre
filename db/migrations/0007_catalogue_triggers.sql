-- Phase 4c — the five catalogue triggers (DM-08 and the cross-table rules; canon §8.1
-- DM-04/DM-07/DM-08/DM-13, §8.2 #41 (D1)/#42, §4.1, §5.1). DM-07: the database is the last
-- line of defence — every rule in this file is refused by Postgres with the app switched off.
--
-- Drizzle cannot express a trigger, so this migration has NO schema-file mirror;
-- db/schema/catalogue.ts carries the pointing comment. Idempotent: CREATE OR REPLACE
-- FUNCTION + DROP TRIGGER IF EXISTS before every CREATE TRIGGER — a second run changes
-- nothing.
--
-- Every RAISE begins with a stable, greppable token (the tests assert on it — it is an API):
--   DM08_PIECE_REQUIRES_ONE_OF_A_KIND · DM_PRODUCT_CATEGORY_MUST_BE_LEAF
--   DM13_EDITION_NUMBER_OUT_OF_RANGE · DM_PRODUCT_NEEDS_VARIANT · D1_VARIANT_NEEDS_INR_PRICE
--
-- Soft delete is everywhere (DM-04): every "does a Piece / a variant / an INR price exist?"
-- below means a NON-DELETED one — "deletedAt" IS NULL. Getting this wrong is how a
-- soft-deleted Piece freezes a Product forever.

-- ---------------------------------------------------------------------------------------
-- 1. trg_piece_requires_one_of_a_kind — DM-08, the headline of this phase.
--    A Piece is a one-of-one physical object: it may exist only while its Product is
--    ONE_OF_A_KIND, or SOLD_ARCHIVED after the sale (canon §5.1 — the Piece STAYS when it
--    sells). One function, two attachments, one token:
--      - "Piece" INSERT/UPDATE: resolve variantId -> productId -> availabilityType, refuse
--        unless it is one of the two.
--      - "Product" UPDATE OF "availabilityType": refuse moving AWAY from the two while a
--        non-deleted Piece hangs off the Product. ONE_OF_A_KIND <-> SOLD_ARCHIVED both stay
--        legal — that is the sale path and its explicit, audited reversal (canon §5.1
--        re-listing).
CREATE OR REPLACE FUNCTION piece_requires_one_of_a_kind() RETURNS trigger AS $$
DECLARE
  found_product_id uuid;
  found_availability "availability_type";
BEGIN
  IF TG_TABLE_NAME = 'Piece' THEN
    -- DM-04: a soft-deleted Piece hangs off nothing. Enforcing here would freeze a
    -- legitimately deleted row (e.g. writing its deleteReason) after its Product has
    -- legally moved on. Restoring a Piece ("deletedAt" back to NULL) re-enters the check.
    IF NEW."deletedAt" IS NOT NULL THEN
      RETURN NEW;
    END IF;

    SELECT "Product"."id", "Product"."availabilityType"
      INTO found_product_id, found_availability
      FROM "ProductVariant"
      JOIN "Product" ON "Product"."id" = "ProductVariant"."productId"
     WHERE "ProductVariant"."id" = NEW."variantId";

    -- No such variant: stay silent and let fk_piece_variant_id report the real problem.
    IF found_product_id IS NULL THEN
      RETURN NEW;
    END IF;

    IF found_availability NOT IN ('ONE_OF_A_KIND', 'SOLD_ARCHIVED') THEN
      RAISE EXCEPTION 'DM08_PIECE_REQUIRES_ONE_OF_A_KIND: Piece may only exist for ONE_OF_A_KIND or SOLD_ARCHIVED products (DM-08); Product % is %', found_product_id, found_availability;
    END IF;

    RETURN NEW;
  END IF;

  -- "Product", UPDATE OF "availabilityType": moving BETWEEN the two Piece-legal values is
  -- always allowed; moving away is refused while a non-deleted Piece exists. The join to
  -- "ProductVariant" is resolution, not an existence check — the Piece row being live is
  -- what says the physical object exists (DM-04).
  IF NEW."availabilityType" IN ('ONE_OF_A_KIND', 'SOLD_ARCHIVED') THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM "Piece"
      JOIN "ProductVariant" ON "ProductVariant"."id" = "Piece"."variantId"
     WHERE "ProductVariant"."productId" = NEW."id"
       AND "Piece"."deletedAt" IS NULL
  ) THEN
    RAISE EXCEPTION 'DM08_PIECE_REQUIRES_ONE_OF_A_KIND: Product % cannot move to % while a non-deleted Piece exists (DM-08); a Piece-bearing Product is ONE_OF_A_KIND or SOLD_ARCHIVED', NEW."id", NEW."availabilityType";
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "trg_piece_requires_one_of_a_kind" ON "Piece";
CREATE TRIGGER "trg_piece_requires_one_of_a_kind"
  BEFORE INSERT OR UPDATE ON "Piece"
  FOR EACH ROW EXECUTE FUNCTION piece_requires_one_of_a_kind();

DROP TRIGGER IF EXISTS "trg_piece_requires_one_of_a_kind" ON "Product";
CREATE TRIGGER "trg_piece_requires_one_of_a_kind"
  BEFORE UPDATE OF "availabilityType" ON "Product"
  FOR EACH ROW EXECUTE FUNCTION piece_requires_one_of_a_kind();

-- ---------------------------------------------------------------------------------------
-- 2. trg_product_category_is_leaf — canon §4.1: exactly one LEAF Category per Product;
--    the tree is exactly two levels, so a leaf is exactly depth 2. Scoped to INSERT and
--    UPDATE OF "categoryId": re-checking on every unrelated UPDATE would let a later
--    Category restructure freeze a Product's own soft delete.
CREATE OR REPLACE FUNCTION product_category_is_leaf() RETURNS trigger AS $$
DECLARE
  found_depth integer;
BEGIN
  SELECT "Category"."depth" INTO found_depth
    FROM "Category"
   WHERE "Category"."id" = NEW."categoryId";

  -- No such Category: stay silent and let fk_product_category_id report the real problem.
  IF found_depth IS NULL THEN
    RETURN NEW;
  END IF;

  IF found_depth <> 2 THEN
    RAISE EXCEPTION 'DM_PRODUCT_CATEGORY_MUST_BE_LEAF: Product % must sit on a leaf (depth-2) Category; Category % has depth % (canon 4.1)', NEW."id", NEW."categoryId", found_depth;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "trg_product_category_is_leaf" ON "Product";
CREATE TRIGGER "trg_product_category_is_leaf"
  BEFORE INSERT OR UPDATE OF "categoryId" ON "Product"
  FOR EACH ROW EXECUTE FUNCTION product_category_is_leaf();

-- ---------------------------------------------------------------------------------------
-- 3. trg_edition_number_within_size — DM-13: an edition of 12 cannot have a No. 13.
--    "editionSize" lives ONLY on "Edition" (never a scalar on Product), so this is a
--    cross-table rule a CHECK cannot express. Scoped to INSERT and UPDATE OF the two
--    edition columns; 4b's chk_product_edition_both_or_neither guarantees the pair.
--    (The editionSize-is-immutable-once-published guard is the publish gate's — a later
--    phase, deliberately not here.)
CREATE OR REPLACE FUNCTION edition_number_within_size() RETURNS trigger AS $$
DECLARE
  found_edition_size integer;
BEGIN
  IF NEW."editionId" IS NULL OR NEW."editionNumber" IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT "Edition"."editionSize" INTO found_edition_size
    FROM "Edition"
   WHERE "Edition"."id" = NEW."editionId";

  -- No such Edition: stay silent and let fk_product_edition_id report the real problem.
  IF found_edition_size IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW."editionNumber" > found_edition_size THEN
    RAISE EXCEPTION 'DM13_EDITION_NUMBER_OUT_OF_RANGE: editionNumber % exceeds editionSize % of Edition % (DM-13)', NEW."editionNumber", found_edition_size, NEW."editionId";
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "trg_edition_number_within_size" ON "Product";
CREATE TRIGGER "trg_edition_number_within_size"
  BEFORE INSERT OR UPDATE OF "editionId", "editionNumber" ON "Product"
  FOR EACH ROW EXECUTE FUNCTION edition_number_within_size();

-- ---------------------------------------------------------------------------------------
-- 4. trg_product_has_a_variant — canon §8.2 #2: every non-deleted Product has >= 1
--    non-deleted ProductVariant, even a hidden "Default". A CONSTRAINT TRIGGER, DEFERRABLE
--    INITIALLY DEFERRED: the rule holds at COMMIT, so a Product and its first variant can
--    be inserted in either order inside one transaction. Attached to BOTH tables —
--    without the "ProductVariant" leg, soft-deleting a live Product's only variant would
--    sail straight through (phase 4c §2.4).
CREATE OR REPLACE FUNCTION product_has_a_variant() RETURNS trigger AS $$
DECLARE
  checked_product_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'Product' THEN
    checked_product_id := NEW."id";
  ELSE
    -- "ProductVariant", UPDATE or DELETE: the Product that may just have lost this variant.
    -- (An UPDATE that re-parents the variant can only ADD to the new Product — OLD is the
    -- side at risk.)
    checked_product_id := OLD."productId";
  END IF;

  -- Deferred to COMMIT: re-read CURRENT state, never the row image that queued the event.
  -- A Product soft-deleted later in the same transaction (or hard-deleted by cleanup)
  -- needs no variant — that is what lets a whole-Product soft delete through (DM-04).
  IF NOT EXISTS (
    SELECT 1 FROM "Product"
     WHERE "Product"."id" = checked_product_id AND "Product"."deletedAt" IS NULL
  ) THEN
    RETURN NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM "ProductVariant"
     WHERE "ProductVariant"."productId" = checked_product_id
       AND "ProductVariant"."deletedAt" IS NULL
  ) THEN
    RAISE EXCEPTION 'DM_PRODUCT_NEEDS_VARIANT: Product % has no non-deleted ProductVariant at COMMIT; every live Product carries at least one, even a hidden Default (canon 8.2 #2)', checked_product_id;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "trg_product_has_a_variant" ON "Product";
CREATE CONSTRAINT TRIGGER "trg_product_has_a_variant"
  AFTER INSERT OR UPDATE ON "Product"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION product_has_a_variant();

DROP TRIGGER IF EXISTS "trg_product_has_a_variant" ON "ProductVariant";
CREATE CONSTRAINT TRIGGER "trg_product_has_a_variant"
  AFTER UPDATE OR DELETE ON "ProductVariant"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION product_has_a_variant();

-- ---------------------------------------------------------------------------------------
-- 5. trg_variant_has_inr_price — D1 / canon §8.2 #41: INR is the default display and
--    settlement currency, so the INR VariantPrice row is MANDATORY for every non-deleted
--    variant. Same deferred CONSTRAINT TRIGGER shape as #4, attached to BOTH tables so
--    removing (or soft-deleting) the last INR row is refused too. A USD-only variant does
--    not save.
CREATE OR REPLACE FUNCTION variant_has_inr_price() RETURNS trigger AS $$
DECLARE
  checked_variant_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'ProductVariant' THEN
    checked_variant_id := NEW."id";
  ELSE
    -- "VariantPrice", UPDATE or DELETE: the variant that may just have lost its INR row.
    checked_variant_id := OLD."variantId";
  END IF;

  -- Deferred to COMMIT: a variant soft-deleted (or hard-deleted) in the same transaction
  -- needs no price — that is what lets a whole-Product soft delete through (DM-04).
  IF NOT EXISTS (
    SELECT 1 FROM "ProductVariant"
     WHERE "ProductVariant"."id" = checked_variant_id
       AND "ProductVariant"."deletedAt" IS NULL
  ) THEN
    RETURN NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM "VariantPrice"
     WHERE "VariantPrice"."variantId" = checked_variant_id
       AND "VariantPrice"."currency" = 'INR'
       AND "VariantPrice"."deletedAt" IS NULL
  ) THEN
    RAISE EXCEPTION 'D1_VARIANT_NEEDS_INR_PRICE: ProductVariant % has no non-deleted INR VariantPrice at COMMIT; the INR row is mandatory for every variant (D1, canon 8.2 #41)', checked_variant_id;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "trg_variant_has_inr_price" ON "ProductVariant";
CREATE CONSTRAINT TRIGGER "trg_variant_has_inr_price"
  AFTER INSERT OR UPDATE ON "ProductVariant"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION variant_has_inr_price();

DROP TRIGGER IF EXISTS "trg_variant_has_inr_price" ON "VariantPrice";
CREATE CONSTRAINT TRIGGER "trg_variant_has_inr_price"
  AFTER UPDATE OR DELETE ON "VariantPrice"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION variant_has_inr_price();
