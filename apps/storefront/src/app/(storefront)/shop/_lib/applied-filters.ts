import type { Currency, FacetGroup, FacetParam, ParsedFacets } from '@repo/core';
import { formatMoney, money } from '@repo/core';

import { removePriceBoundHref, toggleFacetValueHref } from './facet-urls';

/**
 * The applied-filter view model (phase 7E §2.4/§2.8): one entry per selected VALUE (never per
 * facet), with its display words and its one-tap removal href. The chips row, the zero-results
 * "You asked for:" line and the relaxation candidates all read from here — one derivation.
 *
 * Labels come from the repository's `facetGroups` (the live Tag rows) — a SELECTED value always
 * survives in its group (7B §2.4), so the lookup only misses when a selected param's group is
 * not returned for this scope at all (`under-3` off a toys scope, `orientation` on ALL); the
 * fallbacks below keep those URLs renderable rather than throwing over a label.
 */

/** Display labels for the facet PARAMS (§6.4.1's names) — fallback + zero-results facetLabel. */
export const FACET_PARAM_LABELS: Readonly<Record<FacetParam, string>> = {
  material: 'Material',
  technique: 'Technique',
  'colour-family': 'Colour family',
  room: 'Room',
  occasion: 'Occasion',
  'size-class': 'Size',
  care: 'Care',
  availability: 'Availability',
  'price-band': 'Price',
  gifting: 'Gifting',
  orientation: 'Orientation',
  'under-3': 'Suitable for under 3',
};

export function facetValueLabel(
  groups: readonly FacetGroup[],
  param: FacetParam,
  value: string,
): string {
  const group = groups.find((candidate) => candidate.param === param);
  return group?.values.find((candidate) => candidate.value === value)?.label ?? value;
}

export type AppliedFilter = {
  /** The URL param this value lives on (`material`, …, or `price-min` / `price-max`). */
  readonly param: string;
  readonly value: string;
  /** The display words, e.g. `Indigo`, `Large (80–120 cm)`, `Up to ₹3,000`. */
  readonly label: string;
  readonly removeHref: string;
};

/** The price-bound chips' words — built from Money, never a bare number (DM-01). */
export function priceBoundLabel(
  bound: 'price-min' | 'price-max',
  minor: bigint,
  currency: Currency,
): string {
  const amount = formatMoney(money(minor, currency));
  return bound === 'price-min' ? `From ${amount}` : `Up to ${amount}`;
}

export function appliedFilters(input: {
  readonly basePath: string;
  readonly parsed: ParsedFacets;
  readonly groups: readonly FacetGroup[];
  readonly currency: Currency;
}): readonly AppliedFilter[] {
  const { basePath, parsed, groups, currency } = input;
  const out: AppliedFilter[] = [];

  // Params alphabetically, values in their (already canonical) order — chip order is stable
  // and matches the URL, whatever order the user ticked things in.
  const params = Object.keys(parsed.facets.values).sort() as FacetParam[];
  for (const param of params) {
    for (const value of parsed.facets.values[param] ?? []) {
      out.push({
        param,
        value,
        label: facetValueLabel(groups, param, value),
        removeHref: toggleFacetValueHref(basePath, parsed, param, value),
      });
    }
  }

  if (parsed.facets.priceMinMinor !== null) {
    out.push({
      param: 'price-min',
      value: String(parsed.facets.priceMinMinor / 100n),
      label: priceBoundLabel('price-min', parsed.facets.priceMinMinor, currency),
      removeHref: removePriceBoundHref(basePath, parsed, 'price-min'),
    });
  }
  if (parsed.facets.priceMaxMinor !== null) {
    out.push({
      param: 'price-max',
      value: String(parsed.facets.priceMaxMinor / 100n),
      label: priceBoundLabel('price-max', parsed.facets.priceMaxMinor, currency),
      removeHref: removePriceBoundHref(basePath, parsed, 'price-max'),
    });
  }

  return out;
}
