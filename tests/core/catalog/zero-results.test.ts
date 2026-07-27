import { parseFacets, relaxationCandidateParams, zeroResultsLadder } from '@repo/core';
import type { ZeroResultsCandidate } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 7A §2.7 / AC 9 — the relaxation ladder (FLOW-02.6, FR-SRCH-005): options ascending
 * by true count, only counts > 0, the blocker = the largest count, the tie-break chain
 * price → size-class → colour-family → material → technique → alphabetical, the price
 * collapse, and the label rule verbatim.
 */

function candidate(overrides: Partial<ZeroResultsCandidate>): ZeroResultsCandidate {
  return {
    param: 'material',
    facetLabel: 'Material',
    valueLabels: ['Silk'],
    countWithoutParam: 0,
    ...overrides,
  };
}

describe('zeroResultsLadder — ordering and the blocker', () => {
  it('given the FLOW-02 worked example, when laddered, then options ascend by count and the blocker is the largest', () => {
    const plan = zeroResultsLadder([
      candidate({ param: 'material', valueLabels: ['Silk'], countWithoutParam: 6 }),
      candidate({
        param: 'size-class',
        facetLabel: 'Size',
        valueLabels: ['Statement (over 120 cm)'],
        countWithoutParam: 3,
      }),
      candidate({
        param: 'room',
        facetLabel: 'Room',
        valueLabels: ['Pooja room'],
        countWithoutParam: 2,
      }),
    ]);
    expect(plan.options.map((o) => o.count)).toEqual([2, 3, 6]);
    expect(plan.blocker).toEqual({ param: 'material', label: 'Drop "Silk"', count: 6 });
  });

  it('given zero-count candidates, when laddered, then they are never offered (FLOW-02.6)', () => {
    const plan = zeroResultsLadder([
      candidate({ param: 'material', countWithoutParam: 0 }),
      candidate({ param: 'room', facetLabel: 'Room', countWithoutParam: 4 }),
    ]);
    expect(plan.options.map((o) => o.param)).toEqual(['room']);
  });

  it('given no candidate with a count > 0, when laddered, then options are empty and the blocker is null', () => {
    const plan = zeroResultsLadder([candidate({ countWithoutParam: 0 })]);
    expect(plan.options).toEqual([]);
    expect(plan.blocker).toBeNull();
  });
});

describe('the tie-break chain (AC 9): price → size-class → colour-family → material → technique → alphabetical', () => {
  const tied = (param: string, facetLabel: string): ZeroResultsCandidate =>
    candidate({ param, facetLabel, valueLabels: ['A', 'B'], countWithoutParam: 7 });

  it('given equal counts across the five named types, when the blocker is chosen, then the chain decides', () => {
    const plan = zeroResultsLadder([
      tied('technique', 'Technique'),
      tied('material', 'Material'),
      tied('colour-family', 'Colour family'),
      tied('size-class', 'Size'),
      tied('price', 'Price'),
    ]);
    expect(plan.blocker?.param).toBe('price');
    expect(plan.options.map((o) => o.param)).toEqual([
      'price',
      'size-class',
      'colour-family',
      'material',
      'technique',
    ]);
  });

  it('given a price-band selection, when tied against size-class, then it ranks at the price slot', () => {
    const plan = zeroResultsLadder([tied('size-class', 'Size'), tied('price-band', 'Price')]);
    expect(plan.blocker?.param).toBe('price-band');
  });

  it('given equal counts on params outside the chain, when tied, then alphabetical order decides', () => {
    const plan = zeroResultsLadder([
      tied('room', 'Room'),
      tied('occasion', 'Occasion'),
      tied('care', 'Care'),
    ]);
    expect(plan.blocker?.param).toBe('care');
    expect(plan.options.map((o) => o.param)).toEqual(['care', 'occasion', 'room']);
  });

  it('given a chain param tied with a non-chain param, when tied, then the chain outranks the alphabet', () => {
    const plan = zeroResultsLadder([
      tied('availability', 'Availability'),
      tied('technique', 'Technique'),
    ]);
    // technique is 5th in the chain; availability is unranked — technique wins despite `a` < `t`.
    expect(plan.blocker?.param).toBe('technique');
  });
});

describe('the label rule, verbatim (AC 9)', () => {
  it('given exactly one selected value, when labelled, then `Drop "{value label}"`', () => {
    const plan = zeroResultsLadder([
      candidate({ valueLabels: ['Silk'], countWithoutParam: 6 }),
      candidate({
        param: 'price-band',
        facetLabel: 'Price',
        valueLabels: ['Under ₹3,000'],
        countWithoutParam: 2,
      }),
    ]);
    expect(plan.options.map((o) => o.label)).toEqual(['Drop "Under ₹3,000"', 'Drop "Silk"']);
  });

  it('given more than one selected value, when labelled, then `Drop {facet label}`', () => {
    const plan = zeroResultsLadder([
      candidate({ valueLabels: ['Silk', 'Canvas'], countWithoutParam: 6 }),
    ]);
    expect(plan.options[0]?.label).toBe('Drop Material');
  });

  it('given the collapsed price range (no single value label), when labelled, then the facet label form is used', () => {
    const plan = zeroResultsLadder([
      candidate({ param: 'price', facetLabel: 'Price', valueLabels: [], countWithoutParam: 3 }),
    ]);
    expect(plan.options[0]?.label).toBe('Drop Price');
  });
});

describe('relaxationCandidateParams — one entry per active PARAM, price collapsed', () => {
  it('given multi-value facets and a price range, when candidates are derived, then params come once each and price-min/max collapse to `price`', () => {
    const { facets } = parseFacets('?material=silk,canvas&room=study&price-min=100&price-max=500');
    expect(relaxationCandidateParams(facets)).toEqual(['material', 'price', 'room']);
  });

  it('given only one bound of the range, when derived, then `price` still appears once', () => {
    const { facets } = parseFacets('?price-min=100');
    expect(relaxationCandidateParams(facets)).toEqual(['price']);
  });

  it('given a price-band selection instead of a range, when derived, then the param keeps its own name', () => {
    const { facets } = parseFacets('?price-band=under-3000');
    expect(relaxationCandidateParams(facets)).toEqual(['price-band']);
  });

  it('given no active facets, when derived, then the candidate set is empty', () => {
    const { facets } = parseFacets('');
    expect(relaxationCandidateParams(facets)).toEqual([]);
  });
});
