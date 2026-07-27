/**
 * core/search — the embedding PORT (phase 10C §2.2). The provider is an OPEN item
 * (PRD E-06 / RR-13: the embedding vendor is deliberately unnamed) — so core/ defines the
 * interface and nothing else. The one implementation today is
 * `adapters/local/deterministic-embedding.ts`, a boring dev adapter used ONLY by the seed
 * script; the day E-06 resolves, the real vendor implements this same port under
 * `adapters/<vendor>/` and the vendor's name appears there and nowhere else (canon §3).
 *
 * There is NO runtime embedding call anywhere: the PDP never embeds on render. Embeddings
 * are written when a Product's media/tags are (the seed today; the Console's publish path
 * in a later phase) and read back by `db/repositories/product-similarity.ts` alone.
 */

/** `Product.embedding vector(768)` — canon §8.2 entity #1. One number, one source. */
export const EMBEDDING_DIMENSIONS = 768;

/**
 * What a Product "looks like" to the embedder: the HERO Media's `dominantHex` (null when
 * the Product has no live HERO — a DRAFT) and the Product's live Tag set as `type:slug`
 * strings from the closed vocabulary (canon §4.2).
 */
export type EmbedProductInput = {
  readonly dominantHex: string | null;
  readonly tags: readonly string[];
};

export interface EmbeddingPort {
  /** Returns an L2-normalised vector of length `EMBEDDING_DIMENSIONS`. */
  embedProduct(input: EmbedProductInput): Promise<number[]>;
}
