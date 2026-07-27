-- 0027_toy_safety_and_media_upload.sql — phase 35a. Additive + idempotent (the 04a/04c
-- convention: this file re-runs with exit 0; guards are IF NOT EXISTS / DO $$ … duplicate_object
-- / DROP … IF EXISTS). Every identifier is double-quoted (Postgres folds unquoted to lower case).
--
-- DM-07: the database is the last line of defence — every CHECK here refuses with the app off.
-- Enum values are SCREAMING_SNAKE_CASE (canon §4 beats PRD §6.10.2's kebab-case).
--
-- What this migration does:
--   1. "ProductToySafety" — the 1:1 child-safety record (§2.1). A child-safety fact gets ONE home.
--   2. "MediaUpload" — the resumable-upload staging table (§2.2).
--   3. "OrderLine"."notSuitableUnder3Snapshot" (§2.3) and "Media"."originalFilename" (§2.5).
--   4. Backfill the two wrongly-named toy columns into "ProductToySafety", then DROP them (§2.4a).
--   5. Relax the six customs columns to NULL-able so a DRAFT is insertable (§2.4b, ADM-058/SM-07).
--   6. Recreate trg_variant_has_inr_price to EXEMPT a DRAFT Product's variants (§2.4c).
--   7. Tighten "Media"."altText" from >= 10 to >= 15 (§2.4d, ADM-095).
--
-- New-table grants: bua_app inherits SELECT/INSERT/UPDATE (never DELETE) via the ALTER DEFAULT
-- PRIVILEGES set in 0003 — new tables created by this migration's role need no explicit GRANT.

-- ---------------------------------------------------------------------------------------
-- 1. "ProductToySafety" — 1:1 with Product (PRD §6.10.2, canon §4.5 TSG-01/TSG-03, OQ-15).
--    productId is BOTH the primary key AND the FK to "Product"."id" (a shared-PK 1:1 table):
--    a Product has at most one row, and its ABSENCE — or a NULL field — both mean "not
--    recorded yet". Required by the 35c publish gate (NOT by the DB) before a `toys`-leaf
--    Product may publish. The surrogate `id` of universalColumns is dropped (productId IS the
--    identity); the rest is kept so expectedVersion (SM-12) and DM-04 soft delete work.
--
--    fillMaterial / eyeType are NULL-able (a deliberate phase-35a correction of the parent
--    brief): §6.10.2 makes them PUBLISH-GATE items, and a NOT NULL would force the backfill
--    below to FABRICATE a child-safety fact for a toy that never declared one. Value CHECK
--    holds only when the column is present; the 35c publish gate is the enforcer.
--    hasLoosePartsDeclaration stays NOT NULL — a row exists only once a declaration is made.
CREATE TABLE IF NOT EXISTS "ProductToySafety" (
  "productId" uuid PRIMARY KEY,
  "ageSuitabilityMonths" integer,          -- min age in months suitable FROM; 36 = not under 3; NULL = unrecorded
  "hasLoosePartsDeclaration" boolean NOT NULL,
  "fillMaterial" text,                     -- NULL until recorded — value CHECK only when present
  "eyeType" text,                          -- NULL until recorded — value CHECK only when present
  "notUnder3DeclinedReason" text,
  "certificationDecision" text,            -- CERTIFIED | NOT_CERTIFIED_INDIA_ONLY (OQ-15)
  "certificateReference" text,
  "certificateMediaId" uuid,               -- FK → "Media"."id" (added below)
  "decisionReason" text,
  "decidedByAdminUserId" uuid,             -- FK → "AdminUser"."id" (added below)
  "decidedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  "deletedAt" timestamptz,
  "deletedBy" uuid,                        -- FK → "AdminUser"."id" (added below)
  "deleteReason" text,
  "version" integer NOT NULL DEFAULT 1,    -- SM-12 optimistic concurrency (expectedVersion)
  -- §6.10.2 / canon §4.5: closed SCREAMING_SNAKE_CASE domains; the value rule holds only when
  -- the (nullable) column is present.
  CONSTRAINT "chk_product_toy_safety_fill_material"
    CHECK ("fillMaterial" IS NULL OR "fillMaterial" IN ('POLYESTER_FILL', 'WOOL_FILL', 'COTTON_FILL', 'NONE')),
  CONSTRAINT "chk_product_toy_safety_eye_type"
    CHECK ("eyeType" IS NULL OR "eyeType" IN ('EMBROIDERED', 'SAFETY_PLASTIC', 'NONE')),
  CONSTRAINT "chk_product_toy_safety_certification_decision"
    CHECK ("certificationDecision" IS NULL OR "certificationDecision" IN ('CERTIFIED', 'NOT_CERTIFIED_INDIA_ONLY')),
  -- §6.10.2: safety-plastic eyes are refused below 36 months — and a NULL age is NOT a pass.
  CONSTRAINT "chk_product_toy_safety_plastic_eyes_need_age"
    CHECK ("eyeType" <> 'SAFETY_PLASTIC' OR ("ageSuitabilityMonths" IS NOT NULL AND "ageSuitabilityMonths" >= 36)),
  -- A CERTIFIED decision needs a non-empty reference OR a certificate Media row.
  CONSTRAINT "chk_product_toy_safety_certified_needs_evidence"
    CHECK ("certificationDecision" <> 'CERTIFIED'
           OR (COALESCE(length(trim("certificateReference")), 0) > 0 OR "certificateMediaId" IS NOT NULL)),
  -- A NOT_CERTIFIED_INDIA_ONLY decision needs a non-empty decisionReason.
  CONSTRAINT "chk_product_toy_safety_not_certified_needs_reason"
    CHECK ("certificationDecision" <> 'NOT_CERTIFIED_INDIA_ONLY'
           OR COALESCE(length(trim("decisionReason")), 0) > 0)
);
--> statement-breakpoint

-- ProductToySafety FKs (SQL-only — declaring them in Drizzle would pull an import cycle into
-- catalogue.ts; the phase-4 convention for cross-table FKs). Each guarded for re-runnability.
DO $$ BEGIN
  ALTER TABLE "ProductToySafety" ADD CONSTRAINT "fk_product_toy_safety_product_id"
    FOREIGN KEY ("productId") REFERENCES "Product"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ProductToySafety" ADD CONSTRAINT "fk_product_toy_safety_certificate_media_id"
    FOREIGN KEY ("certificateMediaId") REFERENCES "Media"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ProductToySafety" ADD CONSTRAINT "fk_product_toy_safety_decided_by_admin_user_id"
    FOREIGN KEY ("decidedByAdminUserId") REFERENCES "AdminUser"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ProductToySafety" ADD CONSTRAINT "fk_product_toy_safety_deleted_by"
    FOREIGN KEY ("deletedBy") REFERENCES "AdminUser"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint

-- An index on every FK column (the fk_* → idx_* rule). productId is the PK (already uniquely
-- indexed); the plain idx_ is added too so the exhaustive idx_* namespace test stays mechanical.
CREATE INDEX IF NOT EXISTS "idx_product_toy_safety_product_id" ON "ProductToySafety" ("productId");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_product_toy_safety_certificate_media_id" ON "ProductToySafety" ("certificateMediaId");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_product_toy_safety_decided_by_admin_user_id" ON "ProductToySafety" ("decidedByAdminUserId");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_product_toy_safety_deleted_by" ON "ProductToySafety" ("deletedBy");
--> statement-breakpoint

-- DM-06: updatedAt is trigger-maintained by phase 3's set_updated_at() (naming scheme
-- trg_set_updated_at_<table_snake>).
DROP TRIGGER IF EXISTS trg_set_updated_at_product_toy_safety ON "ProductToySafety";
--> statement-breakpoint
CREATE TRIGGER trg_set_updated_at_product_toy_safety
  BEFORE UPDATE ON "ProductToySafety"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------
-- 2. "MediaUpload" — the staging table for the resumable upload queue (§2.2). Append-only
--    shape (id + createdAt, no soft-delete, no version) — scratch space, pruneable. A staged
--    upload is NOT a Media row: 35e's media.upload turns it into one only once alt text passes
--    validation (NN-03). UNIQUE (productId, clientQueueId): a reload replays the queue and must
--    not enqueue a second row for the same file.
CREATE TABLE IF NOT EXISTS "MediaUpload" (
  "id" uuid PRIMARY KEY,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "productId" uuid NOT NULL,
  "clientQueueId" text NOT NULL,
  "cloudinaryPublicId" text,
  "originalFilename" text NOT NULL,
  "bytes" integer NOT NULL,
  "width" integer NOT NULL,
  "height" integer NOT NULL,
  "dominantHex" char(7),
  "status" text NOT NULL,
  "errorMessage" text,
  CONSTRAINT "uq_media_upload_product_id_client_queue_id" UNIQUE ("productId", "clientQueueId"),
  CONSTRAINT "chk_media_upload_status" CHECK ("status" IN ('PENDING', 'UPLOADING', 'UPLOADED', 'FAILED'))
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "MediaUpload" ADD CONSTRAINT "fk_media_upload_product_id"
    FOREIGN KEY ("productId") REFERENCES "Product"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_media_upload_product_id" ON "MediaUpload" ("productId");
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------
-- 3. "OrderLine"."notSuitableUnder3Snapshot" (§2.3, DM-02) and "Media"."originalFilename"
--    (§2.5, ADM-095). Both additive; nothing in 35a writes either. `false` is correct for
--    every pre-existing OrderLine; originalFilename stays NULL on every pre-existing Media row
--    (never backfilled with a guess — a NULL simply SKIPS the filename rule in 35b).
ALTER TABLE "OrderLine" ADD COLUMN IF NOT EXISTS "notSuitableUnder3Snapshot" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "Media" ADD COLUMN IF NOT EXISTS "originalFilename" text;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------
-- 4. Backfill the two wrongly-named toy columns into "ProductToySafety", then DROP the three
--    (§2.4a). Phase 4 put ageGradingMonthsMin / hasSmallParts / safetyCertificationJson on
--    "Product" under the wrong names; the PRD names live on "ProductToySafety" now. The whole
--    step is guarded on the OLD columns still existing, so the file re-runs with exit 0.
--
--    Only GENUINE toy data is moved: a Product with a recorded age, a true small-parts flag or
--    a certification JSON. A dormant painting (hasSmallParts = false, age NULL, cert NULL —
--    AMENDMENT-02's paintings-first catalogue) is NOT a toy and gets NO row.
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'Product' AND column_name = 'ageGradingMonthsMin'
  ) THEN
    INSERT INTO "ProductToySafety" (
      "productId", "ageSuitabilityMonths", "hasLoosePartsDeclaration",
      "certificationDecision", "decisionReason"
    )
    SELECT
      "id",
      "ageGradingMonthsMin",                                   -- ageSuitabilityMonths ← ageGradingMonthsMin
      COALESCE("hasSmallParts", false),                        -- hasLoosePartsDeclaration ← COALESCE(hasSmallParts, false)
      CASE WHEN "safetyCertificationJson"->>'standard' = 'NOT_CERTIFIED'
           THEN 'NOT_CERTIFIED_INDIA_ONLY' ELSE NULL END,
      CASE WHEN "safetyCertificationJson"->>'standard' = 'NOT_CERTIFIED'
           -- The CHECK requires a non-empty reason; use the JSON's own if it carries one, else
           -- the honest one-liner (OQ-15 is still open — no compliance answer is invented here).
           THEN COALESCE(NULLIF(trim("safetyCertificationJson"->>'reason'), ''),
                         'Not certified to a formal toy-safety standard; sold within India only (OQ-15 pending).')
           ELSE NULL END
    FROM "Product"
    WHERE "ageGradingMonthsMin" IS NOT NULL
       OR "hasSmallParts" = true
       OR "safetyCertificationJson" IS NOT NULL
    ON CONFLICT ("productId") DO NOTHING;

    ALTER TABLE "Product" DROP COLUMN "ageGradingMonthsMin";
    ALTER TABLE "Product" DROP COLUMN "hasSmallParts";
    ALTER TABLE "Product" DROP COLUMN "safetyCertificationJson";
  END IF;
END $$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------
-- 5. Relax the six customs columns to NULL-able (§2.4b). ADM-058 requires customs BEFORE
--    PUBLISH, not before insert; a DRAFT is created from the first keystroke and customs never
--    autosaves (SM-07). The 35c publish gate becomes the enforcer (ADM-060 #7). DROP NOT NULL
--    is idempotent. The two "> 0" CHECKs become "IS NULL OR > 0" so a DRAFT with no customs
--    value is legal while a fabricated 0 is still refused.
ALTER TABLE "Product" ALTER COLUMN "hsCode" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "Product" ALTER COLUMN "countryOfOrigin" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "Product" ALTER COLUMN "materialsDeclaration" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "Product" ALTER COLUMN "isHandmadeDeclaration" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "Product" ALTER COLUMN "netWeightGrams" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "Product" ALTER COLUMN "customsValueUsdMinor" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "Product" DROP CONSTRAINT IF EXISTS "chk_product_net_weight_grams_positive";
--> statement-breakpoint
ALTER TABLE "Product" ADD CONSTRAINT "chk_product_net_weight_grams_positive"
  CHECK ("netWeightGrams" IS NULL OR "netWeightGrams" > 0);
--> statement-breakpoint
ALTER TABLE "Product" DROP CONSTRAINT IF EXISTS "chk_product_customs_value_usd_minor_positive";
--> statement-breakpoint
ALTER TABLE "Product" ADD CONSTRAINT "chk_product_customs_value_usd_minor_positive"
  CHECK ("customsValueUsdMinor" IS NULL OR "customsValueUsdMinor" > 0);
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------
-- 6. Recreate trg_variant_has_inr_price so it EXEMPTS a DRAFT Product's variants (§2.4c, D1,
--    canon §8.2 #41). Phase 4c's deferred CONSTRAINT TRIGGER demands a non-deleted INR
--    VariantPrice for EVERY non-deleted variant at COMMIT. A DRAFT has no price yet and price
--    never autosaves (SM-07), so product.create (35c) could not insert a row at all. A DRAFT
--    variant is now exempt; SCHEDULED / PUBLISHED / ARCHIVED still require the INR row, and
--    ADM-060 #5 (priceMinor > 0) still blocks publish in 35c. A fabricated placeholder price
--    would be a fabricated money row — deliberately NOT created. Same name, same token, still
--    attached to BOTH "ProductVariant" and "VariantPrice". Soft delete everywhere (DM-04).
CREATE OR REPLACE FUNCTION variant_has_inr_price() RETURNS trigger AS $$
DECLARE
  checked_variant_id uuid;
  owning_product_status "product_status";
BEGIN
  IF TG_TABLE_NAME = 'ProductVariant' THEN
    checked_variant_id := NEW."id";
  ELSE
    -- "VariantPrice", UPDATE or DELETE: the variant that may just have lost its INR row.
    checked_variant_id := OLD."variantId";
  END IF;

  -- Deferred to COMMIT: a variant soft-deleted (or hard-deleted) in the same transaction needs
  -- no price — that is what lets a whole-Product soft delete through (DM-04).
  IF NOT EXISTS (
    SELECT 1 FROM "ProductVariant"
     WHERE "ProductVariant"."id" = checked_variant_id
       AND "ProductVariant"."deletedAt" IS NULL
  ) THEN
    RETURN NULL;
  END IF;

  -- §2.4(c): a DRAFT Product's variants are EXEMPT — a DRAFT has no price yet (SM-07).
  SELECT "Product"."status" INTO owning_product_status
    FROM "ProductVariant"
    JOIN "Product" ON "Product"."id" = "ProductVariant"."productId"
   WHERE "ProductVariant"."id" = checked_variant_id;
  IF owning_product_status = 'DRAFT' THEN
    RETURN NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM "VariantPrice"
     WHERE "VariantPrice"."variantId" = checked_variant_id
       AND "VariantPrice"."currency" = 'INR'
       AND "VariantPrice"."deletedAt" IS NULL
  ) THEN
    RAISE EXCEPTION 'D1_VARIANT_NEEDS_INR_PRICE: ProductVariant % has no non-deleted INR VariantPrice at COMMIT; the INR row is mandatory for every non-DRAFT variant (D1, canon 8.2 #41)', checked_variant_id;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "trg_variant_has_inr_price" ON "ProductVariant";
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "trg_variant_has_inr_price"
  AFTER INSERT OR UPDATE ON "ProductVariant"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION variant_has_inr_price();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "trg_variant_has_inr_price" ON "VariantPrice";
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "trg_variant_has_inr_price"
  AFTER UPDATE OR DELETE ON "VariantPrice"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION variant_has_inr_price();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------
-- 7. Tighten "Media"."altText" from >= 10 to >= 15 (§2.4d, ADM-095). 35b raises the domain
--    validator's floor to match. Drop-then-add keeps the same constraint name; a manual
--    re-run drops the 15-version and re-adds it — same end state.
ALTER TABLE "Media" DROP CONSTRAINT IF EXISTS "chk_media_alt_text_min_length";
--> statement-breakpoint
ALTER TABLE "Media" ADD CONSTRAINT "chk_media_alt_text_min_length"
  CHECK (length(trim("altText")) >= 15);
