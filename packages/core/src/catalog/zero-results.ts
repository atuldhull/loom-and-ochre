import type { FacetSelection } from './types';

/**
 * core/catalog/zero-results — the relaxation ladder (phase 7A §2.7; FLOW-02.6, FR-SRCH-005).
 *
 * A zero-result combination is NORMAL in a shop where most objects are unique — never a
 * dead end, never an apology. The candidate set is one entry per active facet PARAM, not
 * per value: removing `material=canvas,silk` removes both values. 7B runs the "drop exactly
 * one param" queries and supplies the true counts; this file never touches a database.
 */

/**
 * `price-min`/`price-max` count as ONE param — `price` — and are dropped together
 * (phase 7A §2.7). The FR-SRCH-005 tie-break chain names `price`; a selected `price-band`
 * is the same lever in its other form and ranks at the same slot.
 */
export const PRICE_PARAM = 'price';

/**
 * The params 7B must run a "drop exactly one" count query for, in a stable alphabetical
 * order: every facet param with ≥ 1 selected value, plus `price` once when a range bound is
 * present. (`price-band` keeps its own name — parseFacets guarantees band and range never
 * coexist.)
 */
export function relaxationCandidateParams(facets: FacetSelection): readonly string[] {
  const params: string[] = [];
  for (const [param, values] of Object.entries(facets.values)) {
    if (values !== undefined && values.length > 0) params.push(param);
  }
  if (facets.priceMinMinor !== null || facets.priceMaxMinor !== null) params.push(PRICE_PARAM);
  return params.sort();
}

/** One active param with its server-computed "removed" count and its display words. */
export type ZeroResultsCandidate = {
  /** The canonical param (`material`, `price-band`, …, or `price` for the collapsed range). */
  readonly param: string;
  /** The facet's display label, e.g. `Material` — used when > 1 value is selected. */
  readonly facetLabel: string;
  /** The selected values' display labels, e.g. `['Silk']` — used when exactly 1 is selected. */
  readonly valueLabels: readonly string[];
  /** FLOW-02.6: the TRUE count of the query with this one param removed. Never guessed. */
  readonly countWithoutParam: number;
};

export type RelaxationOption = {
  readonly param: string;
  /** The label rule, verbatim: `Drop "Silk"` (one value) vs `Drop Material` (several). */
  readonly label: string;
  readonly count: number;
};

export type ZeroResultsPlan = {
  /** Every option with count > 0, ASCENDING by count — the smallest widening first. */
  readonly options: readonly RelaxationOption[];
  /** FR-SRCH-005: the single named blocker — the param whose removal yields the LARGEST count. */
  readonly blocker: RelaxationOption | null;
};

/**
 * The tie-break chain, fully specified (FR-SRCH-005 names only five types):
 * price → size-class → colour-family → material → technique, then any remaining param
 * alphabetically by name. Never random, never insertion order.
 */
const TIE_ORDER: readonly string[] = [
  PRICE_PARAM,
  'size-class',
  'colour-family',
  'material',
  'technique',
];

function tieRank(param: string): number {
  // `price-band` is the price lever in its other form and ranks at the `price` slot.
  const canonical = param === 'price-band' ? PRICE_PARAM : param;
  const index = TIE_ORDER.indexOf(canonical);
  return index === -1 ? TIE_ORDER.length : index;
}

function tieCompare(a: string, b: string): number {
  const byRank = tieRank(a) - tieRank(b);
  if (byRank !== 0) return byRank;
  return a < b ? -1 : a > b ? 1 : 0; // the alphabetical fallback
}

function optionLabel(candidate: ZeroResultsCandidate): string {
  const only = candidate.valueLabels.length === 1 ? candidate.valueLabels[0] : undefined;
  return only !== undefined ? `Drop "${only}"` : `Drop ${candidate.facetLabel}`;
}

/**
 * Pure. Options ascending by count (ties by the chain — deterministic); the blocker is the
 * largest-count option (ties by the same chain). Zero-count candidates are never offered
 * (FLOW-02.6: only options with a count > 0).
 */
export function zeroResultsLadder(candidates: readonly ZeroResultsCandidate[]): ZeroResultsPlan {
  const options = candidates
    .filter((candidate) => candidate.countWithoutParam > 0)
    .map((candidate) => ({
      param: candidate.param,
      label: optionLabel(candidate),
      count: candidate.countWithoutParam,
    }));

  const ascending = [...options].sort((a, b) => a.count - b.count || tieCompare(a.param, b.param));

  const blocker =
    options.length === 0
      ? null
      : ([...options].sort((a, b) => b.count - a.count || tieCompare(a.param, b.param))[0] ?? null);

  return { options: ascending, blocker };
}
