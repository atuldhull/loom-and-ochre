-- Phase 3 §2.2.1 — the three extensions the platform is built on.
-- pgvector's extension is named `vector`. Nothing uses them yet; search columns land in Phase 4.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS citext;
