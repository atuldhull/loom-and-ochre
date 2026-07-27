import type { ProductCardView } from '@repo/core';
import { productSimilarityRepository } from '@repo/db/repositories/product-similarity';
import { SIMILAR_RAIL_SIZE } from '@repo/ui';
import { unstable_cache } from 'next/cache';

/**
 * The similar-pieces read, server-computed and CACHED (phase 10C §2.4 — FR-PDP-025):
 * per-Product tag `similar:{productId}` plus the shared tag `similar-rails`, so one sale
 * can invalidate every rail that might have shown the sold Piece.
 *
 * FR-PDP-025 requires invalidation when ANY candidate's availability changes — but the code
 * that sells a Piece does not exist yet, so nothing calls `revalidateTag` today. The two
 * phases that MUST, at their write sites:
 *   - phase 24 (checkout completes — a Piece sells):  revalidateTag('similar-rails')
 *   - phase 35 (the Console changes availability):    revalidateTag('similar-rails')
 * Until then the staleness is BOUNDED by `revalidate` below: a rail can show a
 * just-sold Piece for at most SIMILAR_RAIL_REVALIDATE_SECONDS after the sale — a bounded
 * staleness, never an unbounded one (§7.25's forbidden failure). The PDP route itself stays
 * `force-dynamic`; only this data read is cached.
 */

/** The staleness bound: 60 seconds (chosen in the 10C report — short beats clever). */
export const SIMILAR_RAIL_REVALIDATE_SECONDS = 60;

export function loadSimilarRail(productId: string): Promise<ProductCardView[]> {
  return unstable_cache(
    () => productSimilarityRepository.findSimilarProducts(productId, SIMILAR_RAIL_SIZE),
    ['similar-pieces', productId],
    {
      revalidate: SIMILAR_RAIL_REVALIDATE_SECONDS,
      tags: [`similar:${productId}`, 'similar-rails'],
    },
  )();
}
