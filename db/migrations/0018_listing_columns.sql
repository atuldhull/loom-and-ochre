-- 0018_listing_columns — phase 7B §2.1: the three PLP listing columns on Product, and not a
-- fourth. Idempotent: IF NOT EXISTS on every ADD COLUMN (the raw file re-runs with exit 0).
--
--   "featuredScore"  — the persisted PRD §6.5.2 Featured score. The pure function
--                      (core/catalog/featured-score.ts) is fractional (freshness decays
--                      continuously); the column is int per the 7B phase file, so every
--                      writer rounds DELIBERATELY to the nearest integer — the sub-point
--                      freshness order is recovered by the §6.5.2 #9 tie-break
--                      (publishedAt DESC). Backfilled by the seed; recompute-on-write is a
--                      later (admin) phase's.
--   "pinnedPosition" — FR-PLP-007 / §6.6.3 scoped pinning: first on ITS OWN Category or
--                      Subcategory PLP, under `featured` only. NULL = unpinned.
--   "batchSize"      — the ORIGINAL batch count behind the LIMITED_STOCK
--                      "Small batch · 4 of 12 remaining" badge (canon §5.1, NN-02). Not
--                      derivable from InventoryItem.quantity, which decrements.
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "featuredScore" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "pinnedPosition" integer;--> statement-breakpoint
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "batchSize" integer;
