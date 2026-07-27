import type { FacetGroup } from '@repo/core';
import { parseFacets } from '@repo/core';
import { describe, expect, it } from 'vitest';

import { buildZeroResultsView } from '../../../apps/storefront/src/app/(storefront)/shop/_lib/zero-results-view';

/**
 * Phase 7E §2.8 — the recovery view is assembled from `core/catalog/zero-results`'s ladder
 * (never re-implemented) and the repository's TRUE drop-one-param counts. Options ascend by
 * count; the blocker is the largest; zero-count candidates are never offered (FLOW-02.6).
 */

const BASE = '/shop';

const groups: FacetGroup[] = [
  {
    param: 'material',
    label: 'Material',
    values: [{ value: 'silk', label: 'Silk', count: 0, isSelected: true, disabled: false }],
  },
  {
    param: 'room',
    label: 'Room',
    values: [
      { value: 'pooja-room', label: 'Pooja room', count: 0, isSelected: true, disabled: false },
    ],
  },
  {
    param: 'size-class',
    label: 'Size',
    values: [
      {
        value: 'statement',
        label: 'Statement (over 120 cm)',
        count: 0,
        isSelected: true,
        disabled: false,
      },
    ],
  },
];

describe('buildZeroResultsView', () => {
  const parsed = parseFacets('material=silk&room=pooja-room&size-class=statement');

  it('offers only count > 0 options, ascending, with Drop-labels and removal hrefs', () => {
    const view = buildZeroResultsView({
      basePath: BASE,
      parsed,
      groups,
      dropCounts: { material: 6, room: 0, 'size-class': 3 },
      currency: 'INR',
    });
    expect(view.options).toEqual([
      {
        param: 'size-class',
        label: 'Drop "Statement (over 120 cm)"',
        count: 3,
        href: `${BASE}?material=silk&room=pooja-room`,
      },
      {
        param: 'material',
        label: 'Drop "Silk"',
        count: 6,
        href: `${BASE}?room=pooja-room&size-class=statement`,
      },
    ]);
  });

  it('names the largest-count param as THE blocker, with a one-tap removal (FR-SRCH-005)', () => {
    const view = buildZeroResultsView({
      basePath: BASE,
      parsed,
      groups,
      dropCounts: { material: 6, room: 0, 'size-class': 3 },
      currency: 'INR',
    });
    expect(view.blocker).toEqual({
      sentence: '"Silk" is the filter to loosen — without it there are 6 pieces to see.',
      removeLabel: 'Remove "Silk"',
      removeHref: `${BASE}?room=pooja-room&size-class=statement`,
    });
  });

  it('restates every applied value in words, and clear-all keeps nothing but the path', () => {
    const view = buildZeroResultsView({
      basePath: BASE,
      parsed,
      groups,
      dropCounts: {},
      currency: 'INR',
    });
    expect(view.restated).toEqual(['Silk', 'Pooja room', 'Statement (over 120 cm)']);
    expect(view.clearAllHref).toBe(BASE);
    expect(view.blocker).toBeNull();
    expect(view.options).toEqual([]);
  });

  it('collapses a price range into ONE "price" candidate with money words (DM-01 strings)', () => {
    const rangeParsed = parseFacets('material=silk&price-min=1500&price-max=3000');
    const view = buildZeroResultsView({
      basePath: BASE,
      parsed: rangeParsed,
      groups,
      dropCounts: { material: 2, price: 5 },
      currency: 'INR',
    });
    expect(view.options.map((option) => option.param)).toEqual(['material', 'price']);
    const price = view.options.find((option) => option.param === 'price');
    expect(price?.label).toBe('Drop Price');
    expect(price?.href).toBe(`${BASE}?material=silk`);
    // The blocker is price (5 > 2) and its words carry the formatted bounds.
    expect(view.blocker?.removeLabel).toBe('Remove Price');
    expect(view.restated.some((label) => label.startsWith('From'))).toBe(true);
  });
});
