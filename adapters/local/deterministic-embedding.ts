import type { EmbeddingPort, EmbedProductInput } from '@repo/core';
import { EMBEDDING_DIMENSIONS } from '@repo/core';

/**
 * adapters/local — the deterministic dev implementation of `core/search`'s `EmbeddingPort`
 * (phase 10C §2.2). "Local" is not a vendor: no SDK, no network call, no API key — the
 * vector is pure arithmetic over the Product's `dominantHex` and Tag set, so the seed is
 * reproducible byte-for-byte and CI needs no account anywhere (PRD E-06 stays open; the
 * real provider implements the same port under its own adapter folder when it is chosen).
 *
 * Mechanism — boring, standard signed feature hashing:
 *   - every input becomes a small set of FEATURE strings (`hex:#c98a2d`, `tag:material:…`);
 *   - each feature is hashed (FNV-1a) into BUCKETS_PER_FEATURE dimension slots of the
 *     768-dim vector with a ±1 sign per slot, weighted by feature kind (colour is what
 *     "visually similar" mostly means on a gallery wall — canon §7.3's intent — so colour
 *     features weigh most);
 *   - the sum is L2-normalised, so `<=>` cosine distance over two vectors approximates a
 *     weighted overlap of their feature sets, and identical inputs give identical vectors.
 *
 * Features are sorted before hashing, so tag ORDER never changes the vector — only the set
 * does. The weights are part of the seed's fixture contract (the 10C tests pin which seed
 * PDPs have >= 3 / exactly 2 qualifying neighbours at similarity >= 0.75): change a weight
 * and you re-cut those fixtures deliberately, not accidentally.
 */

const BUCKETS_PER_FEATURE = 8;

/** Weight per tag TYPE (the closed §4.2 vocabulary); unknown types get 1. */
const TAG_TYPE_WEIGHT: Readonly<Record<string, number>> = Object.freeze({
  'colour-family': 3,
  technique: 2,
  material: 2,
  'size-class': 1,
  room: 1,
  occasion: 1,
  care: 1,
  'price-band': 1,
  'availability-type': 0.5,
});

/** The dominant colour weighs like a colour-family tag — it IS the picture's lead colour. */
const HEX_WEIGHT = 3;

/** FNV-1a 32-bit — tiny, dependency-free, stable across platforms. */
function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function addFeature(vector: number[], feature: string, weight: number): void {
  for (let bucket = 0; bucket < BUCKETS_PER_FEATURE; bucket += 1) {
    const hash = fnv1a(`${feature}#${String(bucket)}`);
    const index = hash % EMBEDDING_DIMENSIONS;
    const sign = ((hash >>> 13) & 1) === 1 ? 1 : -1;
    vector[index] = (vector[index] ?? 0) + sign * weight;
  }
}

/** The pure function behind the port — exported so tests and the seed can call it directly. */
export function deterministicEmbedding(input: EmbedProductInput): number[] {
  const features: { feature: string; weight: number }[] = [];
  if (input.dominantHex !== null && input.dominantHex.trim() !== '') {
    features.push({ feature: `hex:${input.dominantHex.trim().toLowerCase()}`, weight: HEX_WEIGHT });
  }
  for (const tag of input.tags) {
    const colon = tag.indexOf(':');
    const type = colon === -1 ? '' : tag.slice(0, colon);
    features.push({ feature: `tag:${tag}`, weight: TAG_TYPE_WEIGHT[type] ?? 1 });
  }
  // Sorted: the vector depends on the feature SET, never on input order.
  features.sort((a, b) => (a.feature < b.feature ? -1 : a.feature > b.feature ? 1 : 0));

  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  for (const entry of features) {
    addFeature(vector, entry.feature, entry.weight);
  }
  // A featureless input (no hex, no tags) still embeds — one constant marker feature, so
  // the L2 normalisation below never divides by zero and the vector is still deterministic.
  let sumOfSquares = vector.reduce((sum, value) => sum + value * value, 0);
  if (sumOfSquares === 0) {
    addFeature(vector, 'featureless', 1);
    sumOfSquares = vector.reduce((sum, value) => sum + value * value, 0);
  }
  const norm = Math.sqrt(sumOfSquares);
  return vector.map((value) => value / norm);
}

/** The `EmbeddingPort` factory — used only by the seed script (no runtime embedding call). */
export function createDeterministicEmbeddingAdapter(): EmbeddingPort {
  return {
    embedProduct(input: EmbedProductInput): Promise<number[]> {
      return Promise.resolve(deterministicEmbedding(input));
    },
  };
}
