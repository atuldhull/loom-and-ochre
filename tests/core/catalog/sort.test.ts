import {
  AVAILABILITY_RANK,
  compareCards,
  orderByTerms,
  parseSortKey,
  pinningApplies,
  SORT_KEYS,
} from '@repo/core';
import type { AvailabilityType, SortableCard, SortKey } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 7A §2.3 / AC 2–3 — the five closed sort keys, sold-last under every one of them
 * (canon §5.2, FR-PLP-006), the deterministic §6.5.2 #9 tie-break, and §6.6.3's scoped
 * pinning.
 */

let cardSeq = 0;
function card(overrides: Partial<SortableCard>): SortableCard {
  cardSeq += 1;
  return {
    id: `id-${String(cardSeq).padStart(4, '0')}`,
    availabilityType: 'ONE_OF_A_KIND',
    publishedAt: new Date(Date.UTC(2026, 0, 1 + (cardSeq % 20))),
    featuredScore: 0,
    priceMinor: 100_000n,
    pinnedPosition: null,
    ...overrides,
  };
}

/** Deterministic LCG shuffle — the 100-shuffle determinism test must itself be reproducible. */
function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let state = seed;
  for (let i = out.length - 1; i > 0; i -= 1) {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    const j = state % (i + 1);
    const a = out[i] as T;
    out[i] = out[j] as T;
    out[j] = a;
  }
  return out;
}

describe('parseSortKey — the closed list (resolution (d))', () => {
  it('given the five keys, when parsed, then each round-trips; anything else is null', () => {
    for (const key of SORT_KEYS) expect(parseSortKey(key)).toBe(key);
    for (const bad of ['relevance', 'curated', 'FEATURED', '', 42, null, undefined, {}]) {
      expect(parseSortKey(bad)).toBeNull();
    }
  });
});

describe('sold sorts last under every key (AC 2, canon §5.2)', () => {
  const types: readonly AvailabilityType[] = [
    'ONE_OF_A_KIND',
    'LIMITED_STOCK',
    'MADE_TO_ORDER',
    'PRE_ORDER',
  ];
  const mixed: readonly SortableCard[] = [
    ...types.map((availabilityType, i) =>
      card({ availabilityType, priceMinor: BigInt((i + 1) * 100_000), featuredScore: i * 10 }),
    ),
    card({ availabilityType: 'SOLD_ARCHIVED', priceMinor: 900_000n, featuredScore: 500 }),
    card({ availabilityType: 'SOLD_ARCHIVED', priceMinor: 50_000n, featuredScore: 999 }),
  ];

  it.each(SORT_KEYS.map((key) => [key] as const))(
    'given a mixed set under %s, when sorted, then every non-sold card precedes every sold card',
    (key) => {
      const sorted = [...mixed].sort(compareCards(key, false));
      const firstSold = sorted.findIndex((c) => c.availabilityType === 'SOLD_ARCHIVED');
      expect(firstSold).toBe(sorted.length - 2);
      expect(sorted.slice(firstSold).every((c) => c.availabilityType === 'SOLD_ARCHIVED')).toBe(
        true,
      );
    },
  );

  it('given two sold cards under price-desc, when sorted, then they stay ordered by price among themselves', () => {
    const sorted = [...mixed].sort(compareCards('price-desc', false));
    const soldPrices = sorted
      .filter((c) => c.availabilityType === 'SOLD_ARCHIVED')
      .map((c) => c.priceMinor);
    expect(soldPrices).toEqual([900_000n, 50_000n]);
  });

  it('given a sold card with a huge featured score, when sorted under featured, then the pre-sort key wins, not the −1000', () => {
    const sorted = [...mixed].sort(compareCards('featured', false));
    expect(sorted[sorted.length - 1]?.availabilityType).toBe('SOLD_ARCHIVED');
    expect(sorted[0]?.availabilityType).not.toBe('SOLD_ARCHIVED');
  });
});

describe('the five keys order correctly', () => {
  it('given price-asc and price-desc, when sorted, then bigint prices order without ever becoming numbers', () => {
    const cheap = card({ priceMinor: 150_000n });
    const dear = card({ priceMinor: 12_000_000n });
    const astronomical = card({ priceMinor: 9_007_199_254_740_993n }); // 2^53 + 1 — a float would lie
    const asc = [dear, astronomical, cheap].sort(compareCards('price-asc', false));
    expect(asc.map((c) => c.priceMinor)).toEqual([150_000n, 12_000_000n, 9_007_199_254_740_993n]);
    const desc = [cheap, dear, astronomical].sort(compareCards('price-desc', false));
    expect(desc.map((c) => c.priceMinor)).toEqual([9_007_199_254_740_993n, 12_000_000n, 150_000n]);
  });

  it('given the availability key, when sorted, then the canon order ONE_OF_A_KIND → … → SOLD_ARCHIVED holds', () => {
    const one = card({ availabilityType: 'ONE_OF_A_KIND' });
    const limited = card({ availabilityType: 'LIMITED_STOCK' });
    const mto = card({ availabilityType: 'MADE_TO_ORDER' });
    const pre = card({ availabilityType: 'PRE_ORDER' });
    const sold = card({ availabilityType: 'SOLD_ARCHIVED' });
    const sorted = [sold, pre, mto, limited, one].sort(compareCards('availability', false));
    expect(sorted.map((c) => c.availabilityType)).toEqual([
      'ONE_OF_A_KIND',
      'LIMITED_STOCK',
      'MADE_TO_ORDER',
      'PRE_ORDER',
      'SOLD_ARCHIVED',
    ]);
    expect(AVAILABILITY_RANK.ONE_OF_A_KIND).toBe(0);
    expect(AVAILABILITY_RANK.SOLD_ARCHIVED).toBe(4);
  });

  it('given newest, when sorted, then publishedAt DESC with null last', () => {
    const older = card({ publishedAt: new Date(Date.UTC(2026, 0, 1)) });
    const newer = card({ publishedAt: new Date(Date.UTC(2026, 5, 1)) });
    const unpublished = card({ publishedAt: null });
    const sorted = [older, unpublished, newer].sort(compareCards('newest', false));
    expect(sorted.map((c) => c.publishedAt)).toEqual([newer.publishedAt, older.publishedAt, null]);
  });
});

describe('the tie-break is deterministic across 100 shuffled inputs (AC 2, §6.5.2 #9)', () => {
  const samePublishedAt = new Date(Date.UTC(2026, 2, 10));
  const ties: readonly SortableCard[] = Array.from({ length: 12 }, (_, i) =>
    card({
      id: `tie-${String(i).padStart(2, '0')}`,
      publishedAt: samePublishedAt,
      priceMinor: 100_000n,
      featuredScore: 50,
    }),
  );
  const distinct: readonly SortableCard[] = Array.from({ length: 12 }, () => card({}));
  const pool: readonly SortableCard[] = [...ties, ...distinct];

  it.each(SORT_KEYS.map((key) => [key] as const))(
    'given 100 shuffles under %s, when sorted, then every run produces the identical order',
    (key) => {
      const reference = [...pool].sort(compareCards(key, false)).map((c) => c.id);
      for (let seed = 1; seed <= 100; seed += 1) {
        const run = shuffled(pool, seed)
          .sort(compareCards(key, false))
          .map((c) => c.id);
        expect(run).toEqual(reference);
      }
    },
  );

  it('given full ties on publishedAt, when sorted, then id ASC settles them', () => {
    const sorted = [...ties].sort(compareCards('featured', false)).map((c) => c.id);
    expect(sorted).toEqual([...sorted].sort());
  });
});

describe('pinning is scoped (AC 3, §6.6.3)', () => {
  it('given a Category or Subcategory scope with sort=featured, when asked, then pinning applies', () => {
    expect(pinningApplies({ kind: 'CATEGORY', categoryId: 'c1' }, 'featured')).toBe(true);
    expect(pinningApplies({ kind: 'SUBCATEGORY', categoryId: 'c2' }, 'featured')).toBe(true);
  });

  it('given /shop (ALL) or any non-featured sort, when asked, then pinning is ignored', () => {
    expect(pinningApplies({ kind: 'ALL' }, 'featured')).toBe(false);
    for (const key of ['newest', 'price-asc', 'price-desc', 'availability'] as const) {
      expect(pinningApplies({ kind: 'CATEGORY', categoryId: 'c1' }, key)).toBe(false);
    }
  });

  it('given pinned cards on a Category scope under featured, when sorted, then they lead in pinnedPosition order', () => {
    const pinned2 = card({ pinnedPosition: 2, featuredScore: 0 });
    const pinned1 = card({ pinnedPosition: 1, featuredScore: 0 });
    const scoredHigh = card({ pinnedPosition: null, featuredScore: 90 });
    const sorted = [scoredHigh, pinned2, pinned1].sort(compareCards('featured', true));
    expect(sorted.map((c) => c.id)).toEqual([pinned1.id, pinned2.id, scoredHigh.id]);
  });

  it('given the same set with pinning inactive, when sorted, then the score order wins', () => {
    const pinned = card({ pinnedPosition: 1, featuredScore: 0 });
    const scoredHigh = card({ pinnedPosition: null, featuredScore: 90 });
    const sorted = [pinned, scoredHigh].sort(compareCards('featured', false));
    expect(sorted.map((c) => c.id)).toEqual([scoredHigh.id, pinned.id]);
  });

  it('given a pinned SOLD card, when sorted, then sold-last still wins — pinning never stages scarcity (NN-02)', () => {
    const pinnedSold = card({ pinnedPosition: 1, availabilityType: 'SOLD_ARCHIVED' });
    const plain = card({ pinnedPosition: null, featuredScore: 0 });
    const sorted = [pinnedSold, plain].sort(compareCards('featured', true));
    expect(sorted.map((c) => c.id)).toEqual([plain.id, pinnedSold.id]);
  });
});

describe('orderByTerms — the SQL plan as data for 7B', () => {
  it.each(SORT_KEYS.map((key) => [key] as const))(
    'given %s, when the plan is read, then it starts with isSold ASC and ends with the tie-break',
    (key: SortKey) => {
      const terms = orderByTerms(key, false);
      expect(terms[0]).toEqual({ column: 'isSold', direction: 'asc' });
      expect(terms[terms.length - 2]).toEqual({
        column: 'publishedAt',
        direction: 'desc',
        nulls: 'last',
      });
      expect(terms[terms.length - 1]).toEqual({ column: 'id', direction: 'asc' });
    },
  );

  it('given featured with pinning, when the plan is read, then pinnedPosition ASC NULLS LAST is second', () => {
    expect(orderByTerms('featured', true)[1]).toEqual({
      column: 'pinnedPosition',
      direction: 'asc',
      nulls: 'last',
    });
    // …and absent when pinning does not apply, or under any other key.
    expect(orderByTerms('featured', false).map((t) => t.column)).not.toContain('pinnedPosition');
    expect(orderByTerms('newest', true).map((t) => t.column)).not.toContain('pinnedPosition');
  });
});
