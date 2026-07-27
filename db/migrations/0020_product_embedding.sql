-- 0020_product_embedding.sql — phase 10C §2.1: the ONE migration of this sub-phase.
--
-- Canon §8.2 entity #1 already lists `embedding vector(768)` + `HNSW(embedding)` on Product
-- — this catches the schema up, it does not invent a column. NULLABLE deliberately: every
-- existing Product has a NULL embedding until the seed backfill (db/seed/embeddings.ts)
-- writes one through core/search's EmbeddingPort; a NULL embedding is simply not a
-- similarity candidate and its own PDP renders no rail (§7.25 tier 6 — absent, never an
-- error). The provider is an open item (PRD E-06): no vendor, no runtime embedding call.
--
-- The index name `product_embedding_hnsw` is the phase file's, verbatim — deliberately
-- outside the `idx_*` namespace that tests/db/catalogue-schema.test.ts pins exhaustively.
-- vector_cosine_ops: the rail queries with `<=>` (cosine DISTANCE — similarity >= 0.75 is
-- distance <= 0.25, db/repositories/product-similarity.ts).
--
-- Idempotent (the 04a convention): the raw file re-runs via psql with exit 0.

ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "embedding" vector(768);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_embedding_hnsw" ON "Product" USING hnsw ("embedding" vector_cosine_ops);
