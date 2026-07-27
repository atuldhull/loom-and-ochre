import type { DropReason, FacetValue, SortKey } from '@repo/core';

/**
 * Shared facet-rendering rules for the desktop rail and the mobile sheet (phase 7E §2.1/§2.2/
 * §2.6/§2.9) — plain data and pure functions, no JSX, importable from both server and client
 * components without dragging anything heavy into the island bundle.
 */

/** §6.4.7: Availability, Price and Colour family are expanded by default; the rest collapse. */
export const EXPANDED_PARAMS: ReadonlySet<string> = new Set([
  'availability',
  'price-band',
  'colour-family',
]);

/**
 * §2.6: Material renders grouped — AMENDMENT-02's nine painting materials split into what the
 * painting is made WITH and what it is made ON. UI grouping only; the param stays `material`.
 */
export const PAINT_AND_PIGMENT_SLUGS: ReadonlySet<string> = new Set([
  'natural-pigment',
  'poster-colour',
  'acrylic-paint',
  'ink',
]);

export const MATERIAL_SUBGROUPS = [
  { heading: 'Paint & pigment', member: (value: string) => PAINT_AND_PIGMENT_SLUGS.has(value) },
  { heading: 'Surface', member: (value: string) => !PAINT_AND_PIGMENT_SLUGS.has(value) },
] as const;

/** §2.1: past 8 values a group folds its tail behind a "Show all N" disclosure. */
export const VALUES_BEFORE_DISCLOSURE = 8;

export function pluralPieces(count: number): string {
  return count === 1 ? 'piece' : 'pieces';
}

/**
 * The five closed sort keys with their PRD §6.5.1 labels — shared by the desktop `<select>`
 * (7D) and the mobile radio sheet (7E §2.5), so the two controls can never drift.
 */
export const SORT_OPTIONS: readonly (readonly [SortKey, string])[] = [
  ['featured', 'Featured'],
  ['newest', 'Newest first'],
  ['price-asc', 'Price: low to high'],
  ['price-desc', 'Price: high to low'],
  ['availability', 'Availability'],
];

/**
 * The accessible name of a facet value control. FR-SRCH-004 pins the disabled shape verbatim:
 * "Indigo, 0 pieces, unavailable".
 */
export function facetValueAccessibleName(value: FacetValue): string {
  const base = `${value.label}, ${String(value.count)} ${pluralPieces(value.count)}`;
  return value.disabled ? `${base}, unavailable` : base;
}

/**
 * The quiet notice lines (§2.9), derived from `parseFacets`'s `dropped` — never re-parsed.
 *
 * - UNKNOWN_PARAM / UNKNOWN_VALUE / MALFORMED_VALUE / PRICE_RANGE_INVERTED on a facet-shaped
 *   param count toward "We ignored {n} filters we don't recognise." A dropped `sort` or `page`
 *   value is not a FILTER and never counts (7A resolution (d): an unknown sort silently falls
 *   back to `featured`).
 * - PRICE_BAND_OVERRIDDEN is silent: the range-overrides-band rule is designed behaviour
 *   (AC 10), and "we don't recognise" would be a lie about a value we recognise fine.
 * - FACET_CAP_EXCEEDED gets its own sentence (FLOW-02 A5), verbatim.
 */
export function noticeLines(dropped: readonly DropReason[]): readonly string[] {
  const ignored = dropped.filter(
    (reason) =>
      reason.code !== 'FACET_CAP_EXCEEDED' &&
      reason.code !== 'PRICE_BAND_OVERRIDDEN' &&
      reason.param !== 'sort' &&
      reason.param !== 'page',
  ).length;
  const capped = dropped.some((reason) => reason.code === 'FACET_CAP_EXCEEDED');

  const lines: string[] = [];
  if (ignored === 1) lines.push("We ignored one filter we don't recognise.");
  else if (ignored > 1) lines.push(`We ignored ${String(ignored)} filters we don't recognise.`);
  if (capped) {
    lines.push("We're showing the first 8 filters — any more and the results stop meaning much.");
  }
  return lines;
}
