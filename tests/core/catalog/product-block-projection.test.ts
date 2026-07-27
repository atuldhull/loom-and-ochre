import type { ProductBlockProjection, ProductCardView } from '@repo/core';
import { isLiveProductBlock, productBlockSoldLine } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 14c §6 — the pure half of the Journal Post product-block projection.
 *
 * The DB-facing assertions (price is a `Money` in minor units in the requested currency;
 * `CURRENCY_UNPRICED` → `UNAVAILABLE`; a soft-deleted Product → `UNAVAILABLE`) are inherently a
 * repository concern — they are decided by the visibility SQL and `toCard`'s throw — and are proven
 * against a REAL Postgres in `tests/db/repositories/product-block.test.ts`. What is PURE here is the
 * sold sub-line derivation (it must reuse the ONE availability rule, never a second copy of the
 * sentence) and the LIVE/UNAVAILABLE discriminant the rail and the JSON-LD filter on.
 */

/** A minimal LIVE card — only the fields these pure assertions touch. */
function card(overrides: Partial<ProductCardView> = {}): ProductCardView {
  return {
    id: 'p1',
    slug: 'a-tree-of-life',
    title: 'A Tree of Life',
    subtitle: null,
    price: '₹8,400',
    compareAtPrice: null,
    badge: 'One of one',
    availabilityType: 'ONE_OF_A_KIND',
    isSold: false,
    primaryImage: {
      cloudinaryPublicId: 'seed/tree',
      altText: 'A Tree of Life painted in ochre on handmade paper.',
      width: 1200,
      height: 1500,
      dominantHex: null,
    },
    hoverImage: null,
    ...overrides,
  };
}

describe('productBlockSoldLine — the sold sub-line, from the ONE availability rule (§2C)', () => {
  it('given a sold-on date, then canon §5.2’s "found a home in {Month Year}." on the IST calendar', () => {
    const line = productBlockSoldLine(new Date('2026-06-24T09:00:00.000Z'), new Date());
    expect(line).toBe('This one found a home in June 2026.');
  });

  it('given a sale just before IST midnight, then the month is the IST civil month, not UTC', () => {
    // 2026-06-30 20:00 UTC is 2026-07-01 01:30 in Asia/Kolkata — the sold month is July.
    const line = productBlockSoldLine(new Date('2026-06-30T20:00:00.000Z'), new Date());
    expect(line).toBe('This one found a home in July 2026.');
  });

  it('given no recorded sale (soldOn null), then null — never an invented month', () => {
    expect(productBlockSoldLine(null, new Date())).toBeNull();
  });
});

describe('isLiveProductBlock — the discriminant the rail and JSON-LD filter on (§2D/§2E)', () => {
  it('keeps LIVE projections and drops UNAVAILABLE ones', () => {
    const projections: ProductBlockProjection[] = [
      { kind: 'LIVE', productId: 'p1', card: card(), soldOn: null },
      { kind: 'UNAVAILABLE', productId: 'p2' },
      { kind: 'LIVE', productId: 'p3', card: card({ id: 'p3', slug: 'no-3' }), soldOn: new Date() },
    ];
    const live = projections.filter(isLiveProductBlock);
    expect(live.map((p) => p.productId)).toEqual(['p1', 'p3']);
    // The narrowed type carries the card — the rail reads `p.card` with no further guard.
    expect(live[0]?.card.price).toBe('₹8,400');
  });
});
