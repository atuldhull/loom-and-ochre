import { parseFacets } from '@repo/core';
import type { FacetParam, ParsedFacets, SortKey } from '@repo/core';
import { PRICE_PARAM } from '@repo/core';

/**
 * Facet-control hrefs (phase 7E §2.7) — every facet control is a real `<a href>`, and every
 * href is re-canonicalised THROUGH `parseFacets` itself (the `pageHref` posture from 7C/7D:
 * one canonicalisation implementation, nothing here can drift from it).
 *
 * Every filter change resets to page 1 (`page` is never emitted here) and preserves `sort`
 * (§6.4.5: "sort and page rules are unchanged"). Pass-throughs (`utm_*`, …) appear in no
 * internal link — `parseFacets` never re-emits ones that are not in the input, and none are.
 */

type FacetState = {
  readonly values: Map<FacetParam, Set<string>>;
  /** Major units (URL units), exact: minor / 100n is always whole because the URL is the source. */
  priceMinMajor: bigint | null;
  priceMaxMajor: bigint | null;
  readonly sort: SortKey;
};

function stateOf(parsed: ParsedFacets): FacetState {
  const values = new Map<FacetParam, Set<string>>();
  for (const [param, selected] of Object.entries(parsed.facets.values)) {
    if (selected !== undefined && selected.length > 0) {
      values.set(param as FacetParam, new Set(selected));
    }
  }
  return {
    values,
    priceMinMajor: parsed.facets.priceMinMinor === null ? null : parsed.facets.priceMinMinor / 100n,
    priceMaxMajor: parsed.facets.priceMaxMinor === null ? null : parsed.facets.priceMaxMinor / 100n,
    sort: parsed.sort,
  };
}

function hrefOf(basePath: string, state: FacetState): string {
  const pairs: string[] = [];
  for (const [param, selected] of state.values) {
    if (selected.size > 0) pairs.push(`${param}=${[...selected].join(',')}`);
  }
  if (state.priceMinMajor !== null) pairs.push(`price-min=${String(state.priceMinMajor)}`);
  if (state.priceMaxMajor !== null) pairs.push(`price-max=${String(state.priceMaxMajor)}`);
  if (state.sort !== 'featured') pairs.push(`sort=${state.sort}`);
  const canonical = parseFacets(pairs.join('&')).canonicalQuery;
  return canonical === '' ? basePath : `${basePath}?${canonical}`;
}

/** Tick / untick one facet value — the href a rail checkbox-anchor navigates to. */
export function toggleFacetValueHref(
  basePath: string,
  parsed: ParsedFacets,
  param: FacetParam,
  value: string,
): string {
  const state = stateOf(parsed);
  const selected = state.values.get(param) ?? new Set<string>();
  if (selected.has(value)) selected.delete(value);
  else selected.add(value);
  state.values.set(param, selected);
  return hrefOf(basePath, state);
}

/** Remove one price bound (its chip's ×). The other bound survives. */
export function removePriceBoundHref(
  basePath: string,
  parsed: ParsedFacets,
  bound: 'price-min' | 'price-max',
): string {
  const state = stateOf(parsed);
  if (bound === 'price-min') state.priceMinMajor = null;
  else state.priceMaxMajor = null;
  return hrefOf(basePath, state);
}

/**
 * Drop one WHOLE param — the zero-results relaxation ladder's move (FLOW-02.6). `price`
 * (the collapsed range lever, `PRICE_PARAM`) drops both bounds together, matching
 * `relaxationCandidateParams` / `countWithFacetParamDropped`.
 */
export function removeFacetParamHref(
  basePath: string,
  parsed: ParsedFacets,
  param: string,
): string {
  const state = stateOf(parsed);
  if (param === PRICE_PARAM) {
    state.priceMinMajor = null;
    state.priceMaxMajor = null;
  } else {
    state.values.delete(param as FacetParam);
  }
  return hrefOf(basePath, state);
}

/** "Clear all": every facet gone, sort kept, page reset (§6.4.5 — and nothing else). */
export function clearAllFacetsHref(basePath: string, parsed: ParsedFacets): string {
  return hrefOf(basePath, {
    values: new Map(),
    priceMinMajor: null,
    priceMaxMajor: null,
    sort: parsed.sort,
  });
}

/** True when any facet value or price bound is applied (the zero-results switch). */
export function hasActiveFacets(parsed: ParsedFacets): boolean {
  return (
    Object.values(parsed.facets.values).some(
      (selected) => selected !== undefined && selected.length > 0,
    ) ||
    parsed.facets.priceMinMinor !== null ||
    parsed.facets.priceMaxMinor !== null
  );
}

/** The `Filter (3)` count: applied facet VALUES plus each present price bound (§6.4.6). */
export function appliedValueCount(parsed: ParsedFacets): number {
  let count = 0;
  for (const selected of Object.values(parsed.facets.values)) {
    count += selected === undefined ? 0 : selected.length;
  }
  if (parsed.facets.priceMinMinor !== null) count += 1;
  if (parsed.facets.priceMaxMinor !== null) count += 1;
  return count;
}

/**
 * The applied filters as GET-form pairs — the hidden inputs that let the sort `<select>` and
 * the mobile sort sheet preserve every filter (7D's sort-control posture, now shared).
 * Alphabetical by name so a native submit serialises in canonical order around `sort`.
 */
export function preservedFacetPairs(parsed: ParsedFacets): readonly (readonly [string, string])[] {
  const pairs: (readonly [string, string])[] = Object.entries(parsed.facets.values)
    .filter((entry): entry is [string, string[]] => entry[1] !== undefined && entry[1].length > 0)
    .map(([param, values]) => [param, values.join(',')] as const);
  if (parsed.facets.priceMinMinor !== null) {
    pairs.push(['price-min', String(parsed.facets.priceMinMinor / 100n)]);
  }
  if (parsed.facets.priceMaxMinor !== null) {
    pairs.push(['price-max', String(parsed.facets.priceMaxMinor / 100n)]);
  }
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return pairs;
}
