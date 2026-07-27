import { parseFacets } from '@repo/core';
import { describe, expect, it } from 'vitest';

import {
  appliedValueCount,
  clearAllFacetsHref,
  hasActiveFacets,
  preservedFacetPairs,
  removeFacetParamHref,
  removePriceBoundHref,
  toggleFacetValueHref,
} from '../../../apps/storefront/src/app/(storefront)/shop/_lib/facet-urls';

/**
 * Phase 7E §2.7 — every facet-control href is re-canonicalised THROUGH `parseFacets` (one
 * canonicalisation implementation), every filter change resets to page 1, and `sort`
 * survives untouched (§6.4.5: "sort and page rules are unchanged").
 */

const BASE = '/shop/madhubani-mithila';

describe('toggleFacetValueHref', () => {
  it('given an unselected value, when toggled, then it joins the param in canonical order', () => {
    const parsed = parseFacets('colour-family=ochre');
    expect(toggleFacetValueHref(BASE, parsed, 'colour-family', 'indigo')).toBe(
      `${BASE}?colour-family=indigo,ochre`,
    );
  });

  it('given a selected value, when toggled, then it leaves and an emptied param disappears', () => {
    const parsed = parseFacets('colour-family=ochre&size-class=large');
    expect(toggleFacetValueHref(BASE, parsed, 'colour-family', 'ochre')).toBe(
      `${BASE}?size-class=large`,
    );
  });

  it('given an applied page, when any value toggles, then page resets (never ?page=)', () => {
    const parsed = parseFacets('page=2&colour-family=ochre');
    expect(toggleFacetValueHref(BASE, parsed, 'size-class', 'large')).toBe(
      `${BASE}?colour-family=ochre&size-class=large`,
    );
  });

  it('given a non-featured sort, when a value toggles, then sort survives in canonical position', () => {
    const parsed = parseFacets('sort=price-desc');
    expect(toggleFacetValueHref(BASE, parsed, 'material', 'canvas')).toBe(
      `${BASE}?material=canvas&sort=price-desc`,
    );
  });

  it('given pass-through params in the URL, when a value toggles, then they appear in NO internal href', () => {
    const parsed = parseFacets('utm_source=news&colour-family=ochre');
    expect(toggleFacetValueHref(BASE, parsed, 'colour-family', 'indigo')).toBe(
      `${BASE}?colour-family=indigo,ochre`,
    );
  });
});

describe('the price lever', () => {
  it('removePriceBoundHref drops one bound and keeps the other', () => {
    const parsed = parseFacets('price-min=1500&price-max=3000');
    expect(removePriceBoundHref(BASE, parsed, 'price-min')).toBe(`${BASE}?price-max=3000`);
    expect(removePriceBoundHref(BASE, parsed, 'price-max')).toBe(`${BASE}?price-min=1500`);
  });

  it('removeFacetParamHref("price") drops BOTH bounds together (the FLOW-02.6 collapse)', () => {
    const parsed = parseFacets('price-min=1500&price-max=3000&room=study');
    expect(removeFacetParamHref(BASE, parsed, 'price')).toBe(`${BASE}?room=study`);
  });

  it('removeFacetParamHref drops a whole multi-value param', () => {
    const parsed = parseFacets('material=canvas,silk&room=study');
    expect(removeFacetParamHref(BASE, parsed, 'material')).toBe(`${BASE}?room=study`);
  });
});

describe('clearAllFacetsHref', () => {
  it('clears every facet and both bounds, keeps sort, resets page — and nothing else', () => {
    const parsed = parseFacets('material=canvas&price-min=100&page=2&sort=newest');
    expect(clearAllFacetsHref(BASE, parsed)).toBe(`${BASE}?sort=newest`);
  });

  it('lands on the bare path when sort is featured', () => {
    const parsed = parseFacets('material=canvas');
    expect(clearAllFacetsHref(BASE, parsed)).toBe(BASE);
  });
});

describe('hasActiveFacets / appliedValueCount', () => {
  it('counts each selected VALUE and each present price bound', () => {
    const parsed = parseFacets('colour-family=indigo,ochre&price-min=100&price-max=200');
    expect(hasActiveFacets(parsed)).toBe(true);
    expect(appliedValueCount(parsed)).toBe(4);
  });

  it('sort and page alone are not filters', () => {
    const parsed = parseFacets('sort=newest&page=3');
    expect(hasActiveFacets(parsed)).toBe(false);
    expect(appliedValueCount(parsed)).toBe(0);
  });
});

describe('preservedFacetPairs', () => {
  it('returns the applied filters as alphabetical GET pairs with major-unit bounds', () => {
    const parsed = parseFacets('size-class=large&colour-family=indigo,ochre&price-min=1500');
    expect(preservedFacetPairs(parsed)).toEqual([
      ['colour-family', 'indigo,ochre'],
      ['price-min', '1500'],
      ['size-class', 'large'],
    ]);
  });
});
