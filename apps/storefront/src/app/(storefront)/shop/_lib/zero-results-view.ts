import type { Currency, FacetGroup, FacetParam, ParsedFacets } from '@repo/core';
import { PRICE_PARAM, relaxationCandidateParams, zeroResultsLadder } from '@repo/core';
import type { ZeroResultsCandidate } from '@repo/core';

import {
  appliedFilters,
  FACET_PARAM_LABELS,
  facetValueLabel,
  priceBoundLabel,
} from './applied-filters';
import { clearAllFacetsHref, removeFacetParamHref } from './facet-urls';

/**
 * The zero-results view model (phase 7E §2.8; §6.4.4 + FLOW-02.6, FR-SRCH-005) — everything
 * the recovery block renders, computed server-side. The ladder ordering, the blocker choice
 * and the `Drop "…"` labels are `core/catalog/zero-results.ts`'s (wired, never re-implemented);
 * the counts are the repository's TRUE drop-one-param counts. Nothing here is guessed.
 */

export type ZeroResultsOption = {
  readonly param: string;
  /** `Drop "Silk"` — the 7A label rule, verbatim. */
  readonly label: string;
  /** FLOW-02.6: the true, server-computed count of the query with this one param removed. */
  readonly count: number;
  readonly href: string;
};

export type ZeroResultsView = {
  /** "You asked for:" — the applied values in words, in chip order. */
  readonly restated: readonly string[];
  /** FR-SRCH-005 (b): the single named blocker, or null when no removal helps. */
  readonly blocker: {
    readonly sentence: string;
    /** `Remove "under ₹3,000"` — the one-tap removal CTA (FR-SRCH-005 (c)). */
    readonly removeLabel: string;
    readonly removeHref: string;
  } | null;
  /** The ladder, ascending by count — the smallest widening first (FLOW-02.6). */
  readonly options: readonly ZeroResultsOption[];
  readonly clearAllHref: string;
};

function pieces(count: number): string {
  return count === 1 ? 'piece' : 'pieces';
}

export function buildZeroResultsView(input: {
  readonly basePath: string;
  readonly parsed: ParsedFacets;
  readonly groups: readonly FacetGroup[];
  readonly dropCounts: Readonly<Record<string, number>>;
  readonly currency: Currency;
}): ZeroResultsView {
  const { basePath, parsed, groups, dropCounts, currency } = input;

  const candidates: ZeroResultsCandidate[] = relaxationCandidateParams(parsed.facets).map(
    (param) => {
      if (param === PRICE_PARAM) {
        // The collapsed price lever: both bounds drop together (7A §2.7).
        const valueLabels: string[] = [];
        if (parsed.facets.priceMinMinor !== null) {
          valueLabels.push(priceBoundLabel('price-min', parsed.facets.priceMinMinor, currency));
        }
        if (parsed.facets.priceMaxMinor !== null) {
          valueLabels.push(priceBoundLabel('price-max', parsed.facets.priceMaxMinor, currency));
        }
        return {
          param,
          facetLabel: 'Price',
          valueLabels,
          countWithoutParam: dropCounts[param] ?? 0,
        };
      }
      const facetParam = param as FacetParam;
      return {
        param,
        facetLabel: FACET_PARAM_LABELS[facetParam],
        valueLabels: (parsed.facets.values[facetParam] ?? []).map((value) =>
          facetValueLabel(groups, facetParam, value),
        ),
        countWithoutParam: dropCounts[param] ?? 0,
      };
    },
  );

  const plan = zeroResultsLadder(candidates);

  const options: ZeroResultsOption[] = plan.options.map((option) => ({
    param: option.param,
    label: option.label,
    count: option.count,
    href: removeFacetParamHref(basePath, parsed, option.param),
  }));

  let blocker: ZeroResultsView['blocker'] = null;
  if (plan.blocker !== null) {
    const candidate = candidates.find((entry) => entry.param === plan.blocker?.param);
    // The blocker's display name: its single value's words, or the facet's name when several
    // values are selected — the same rule the `Drop "…"` label follows.
    const only = candidate !== undefined && candidate.valueLabels.length === 1;
    const name = only ? `"${candidate.valueLabels[0] ?? ''}"` : (candidate?.facetLabel ?? '');
    const count = plan.blocker.count;
    blocker = {
      sentence: `${name} is the filter to loosen — without it there ${
        count === 1 ? 'is' : 'are'
      } ${String(count)} ${pieces(count)} to see.`,
      removeLabel: `Remove ${name}`,
      removeHref: removeFacetParamHref(basePath, parsed, plan.blocker.param),
    };
  }

  return {
    restated: appliedFilters({ basePath, parsed, groups, currency }).map((filter) => filter.label),
    blocker,
    options,
    clearAllHref: clearAllFacetsHref(basePath, parsed),
  };
}
