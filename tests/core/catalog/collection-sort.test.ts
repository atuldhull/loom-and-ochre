import {
  COLLECTION_SORT_KEYS,
  collectionDefaultSort,
  collectionNewestBy,
  collectionOrderByTerms,
  NEW_ARRIVALS_COLLECTION_SLUG,
  parseCollectionSortKey,
  SOLD_ARCHIVE_COLLECTION_SLUG,
} from '@repo/core';
import type { CollectionOrderByTerm } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 13a — the Collection sort plan (§2.1; PRD §6.5.1, FR-PLP-006, canon §5.2).
 * The one guarantee under EVERY key: `isSold ASC` leads — a sold piece never outranks a
 * live one, `curated` and `price-asc` included.
 */

const first = (terms: readonly CollectionOrderByTerm[]) => terms[0];
const columns = (terms: readonly CollectionOrderByTerm[]) => terms.map((term) => term.column);

describe('the closed key list', () => {
  it('is exactly the five Collection keys, curated first (the default option)', () => {
    expect(COLLECTION_SORT_KEYS).toEqual([
      'curated',
      'newest',
      'price-asc',
      'price-desc',
      'availability',
    ]);
  });

  it('parseCollectionSortKey accepts only the closed list — featured and relevance are refused', () => {
    expect(parseCollectionSortKey('curated')).toBe('curated');
    expect(parseCollectionSortKey('price-asc')).toBe('price-asc');
    expect(parseCollectionSortKey('featured')).toBeNull();
    expect(parseCollectionSortKey('relevance')).toBeNull();
    expect(parseCollectionSortKey(undefined)).toBeNull();
    expect(parseCollectionSortKey(['curated'])).toBeNull();
  });
});

describe('the per-Collection defaults (§6.5.1 — slug constants; membershipMode has no column)', () => {
  it('defaults to curated everywhere except the two newest-first rule Collections', () => {
    expect(collectionDefaultSort('gifts-for-a-new-home')).toBe('curated');
    expect(collectionDefaultSort(NEW_ARRIVALS_COLLECTION_SLUG)).toBe('newest');
    expect(collectionDefaultSort(SOLD_ARCHIVE_COLLECTION_SLUG)).toBe('newest');
  });

  it('newest means soldAt only on the sold archive (§6.6.1)', () => {
    expect(collectionNewestBy(SOLD_ARCHIVE_COLLECTION_SLUG)).toBe('soldAt');
    expect(collectionNewestBy(NEW_ARRIVALS_COLLECTION_SLUG)).toBe('publishedAt');
    expect(collectionNewestBy('one-of-one')).toBe('publishedAt');
  });
});

describe('collectionOrderByTerms — the plan as data', () => {
  it('begins with isSold ASC under EVERY key (canon §5.2 / FR-PLP-006, AC 5)', () => {
    for (const key of COLLECTION_SORT_KEYS) {
      expect(first(collectionOrderByTerms(key))).toEqual({ column: 'isSold', direction: 'asc' });
      expect(first(collectionOrderByTerms(key, 'soldAt'))).toEqual({
        column: 'isSold',
        direction: 'asc',
      });
    }
  });

  it('curated is CollectionMember.position ASC, then the deterministic tie-break (UX-020)', () => {
    expect(columns(collectionOrderByTerms('curated'))).toEqual([
      'isSold',
      'memberPosition',
      'publishedAt',
      'id',
    ]);
  });

  it('newest by publishedAt adds no term of its own — the tie-break IS the sort', () => {
    expect(columns(collectionOrderByTerms('newest'))).toEqual(['isSold', 'publishedAt', 'id']);
  });

  it('newest by soldAt is soldAt DESC NULLS LAST with the publishedAt fallback riding behind (§2.1)', () => {
    const terms = collectionOrderByTerms('newest', 'soldAt');
    expect(columns(terms)).toEqual(['isSold', 'soldAt', 'publishedAt', 'id']);
    expect(terms[1]).toEqual({ column: 'soldAt', direction: 'desc', nulls: 'last' });
  });

  it('every plan ends publishedAt DESC NULLS LAST, id ASC — a reload shows the same page', () => {
    for (const key of COLLECTION_SORT_KEYS) {
      const terms = collectionOrderByTerms(key);
      expect(terms[terms.length - 2]).toEqual({
        column: 'publishedAt',
        direction: 'desc',
        nulls: 'last',
      });
      expect(terms[terms.length - 1]).toEqual({ column: 'id', direction: 'asc' });
    }
  });

  it('price keys sort the default-variant price row, never overriding sold-last', () => {
    expect(columns(collectionOrderByTerms('price-asc'))).toEqual([
      'isSold',
      'priceMinor',
      'publishedAt',
      'id',
    ]);
    expect(columns(collectionOrderByTerms('price-desc'))[1]).toBe('priceMinor');
    expect(columns(collectionOrderByTerms('availability'))[1]).toBe('availabilityRank');
  });
});
