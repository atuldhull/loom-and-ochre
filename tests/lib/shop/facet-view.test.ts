import { parseFacets } from '@repo/core';
import { describe, expect, it } from 'vitest';

import {
  facetValueAccessibleName,
  noticeLines,
} from '../../../apps/storefront/src/app/(storefront)/shop/_lib/facet-view';

/**
 * Phase 7E §2.9 — the quiet notice lines, driven by `parseFacets`'s `dropped` and nothing
 * else, with the two spec'd sentences VERBATIM. And FR-SRCH-004's accessible-name shape.
 */

describe('noticeLines', () => {
  it('one unknown value → the verbatim one-filter line', () => {
    const { dropped } = parseFacets('material=unobtanium&colour-family=ochre');
    expect(noticeLines(dropped)).toEqual(["We ignored one filter we don't recognise."]);
  });

  it('an unknown param and an unknown value → the counted line', () => {
    const { dropped } = parseFacets('nonsense=1&material=unobtanium');
    expect(noticeLines(dropped)).toEqual(["We ignored 2 filters we don't recognise."]);
  });

  it('past the 8-value cap → the verbatim cap sentence, its own line (FLOW-02 A5)', () => {
    const { dropped } = parseFacets(
      'availability=one-of-a-kind,limited-stock,made-to-order,pre-order,sold-archived&care=avoid-damp-walls,dust-gently,frame-under-glass,keep-out-of-direct-sun,roll-do-not-fold',
    );
    expect(noticeLines(dropped)).toEqual([
      "We're showing the first 8 filters — any more and the results stop meaning much.",
    ]);
  });

  it('junk AND the cap together → both sentences, unknowns first', () => {
    const { dropped } = parseFacets(
      'nonsense=1&availability=one-of-a-kind,limited-stock,made-to-order,pre-order,sold-archived&care=avoid-damp-walls,dust-gently,frame-under-glass,keep-out-of-direct-sun,roll-do-not-fold',
    );
    expect(noticeLines(dropped)).toEqual([
      "We ignored one filter we don't recognise.",
      "We're showing the first 8 filters — any more and the results stop meaning much.",
    ]);
  });

  it('a dropped sort or page value is not a FILTER and says nothing', () => {
    const { dropped } = parseFacets('sort=relevance&page=abc');
    expect(noticeLines(dropped)).toEqual([]);
  });

  it('the deliberate range-overrides-band drop is silent (AC 10 — designed behaviour)', () => {
    const { dropped } = parseFacets('price-band=under-3000&price-min=100&price-max=500');
    expect(dropped.some((reason) => reason.code === 'PRICE_BAND_OVERRIDDEN')).toBe(true);
    expect(noticeLines(dropped)).toEqual([]);
  });

  it('an inverted price range counts as ignored filters (both bounds dropped)', () => {
    const { dropped } = parseFacets('price-min=9000&price-max=100');
    expect(noticeLines(dropped)).toEqual(["We ignored 2 filters we don't recognise."]);
  });

  it('a clean URL says nothing at all', () => {
    const { dropped } = parseFacets('colour-family=ochre');
    expect(noticeLines(dropped)).toEqual([]);
  });
});

describe('facetValueAccessibleName (FR-SRCH-004)', () => {
  it('disabled zero-count: "Indigo, 0 pieces, unavailable" — verbatim', () => {
    expect(
      facetValueAccessibleName({
        value: 'indigo',
        label: 'Indigo',
        count: 0,
        isSelected: false,
        disabled: true,
      }),
    ).toBe('Indigo, 0 pieces, unavailable');
  });

  it('enabled: label + honest count, singular at 1', () => {
    expect(
      facetValueAccessibleName({
        value: 'silk',
        label: 'Silk',
        count: 1,
        isSelected: false,
        disabled: false,
      }),
    ).toBe('Silk, 1 piece');
  });
});
