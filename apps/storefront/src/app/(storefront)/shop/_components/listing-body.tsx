import type { ListingQuery } from '@repo/core';
import { catalogListingRepository } from '@repo/db/repositories/catalog-listing';
import { notFound } from 'next/navigation';

import { hasActiveFacets } from '../_lib/facet-urls';
import { buildZeroResultsView } from '../_lib/zero-results-view';
import type { ZeroResultsView } from '../_lib/zero-results-view';
import { ListingPage, type ListingPageProps } from './listing-page';

/**
 * The async half of the PLP (phase 07c §2.7, reshaped by 7D, completed by 7E).
 *
 * The routes resolve their Category FIRST — blocking, so an unknown slug is a REAL 404 status
 * (AC 2) — and then await this component INLINE. The listing renders BLOCKING (7D's zero-JS
 * baseline; a streamed Suspense would park the grid behind an inline script — do not
 * reintroduce one).
 *
 * 7E: when the filters produce zero results, the FLOW-02.6 drop-one-param counts are fetched
 * (true, server-computed — never guessed) and the §2.8 recovery view is built here, where the
 * query's currency lives.
 */
/** The only filter groups shown in the shop (simple site). */
const SHOWN_FILTERS: ReadonlySet<string> = new Set(['price-band', 'size-class', 'orientation']);

export async function ListingBody({
  query,
  ...props
}: Omit<ListingPageProps, 'result' | 'currency' | 'zeroResults'> & {
  readonly query: ListingQuery;
}) {
  // Simple-site scope: a small catalogue needs only these three filters (style is the category).
  const full = await catalogListingRepository.listProducts(query);
  const result = {
    ...full,
    // Only options that match a painting (or are already ticked) — no rows of "(0)".
    facetGroups: full.facetGroups
      .filter((group) => SHOWN_FILTERS.has(group.param))
      .map((group) => ({
        ...group,
        values: group.values.filter((value) => value.count > 0 || value.isSelected),
      }))
      .filter((group) => group.values.length > 1 || group.values.some((v) => v.isSelected)),
  };

  // PG-9 / SEO-24 (phase 15a §2.2.1): a WELL-FORMED `?page=n` past the last page is a real
  // request for a page that does not exist — 404, never an empty 200, which is a soft-404.
  //
  // This corrects phase 7 (7c AC6 / 7d AC5 shipped a 200 here); the two cases are not the same
  // and conflating them would break 7d's fuzz gate. A MALFORMED value (`?page=0`, `?page=-1`,
  // `?page=abc`) never reaches this branch: `parseFacets` normalises it to page 1, so a forged
  // query still yields only 200 or 301. Page 1 of a genuinely empty but valid Category is a
  // 200 with its editorial intro — an empty Category is not thin, and it is not a soft-404.
  const totalPages = Math.ceil(result.totalCount / query.pageSize);
  if (query.page >= 2 && query.page > totalPages) notFound();

  let zeroResults: ZeroResultsView | null = null;
  if (result.totalCount === 0 && hasActiveFacets(props.parsed)) {
    const dropCounts = await catalogListingRepository.countWithFacetParamDropped(query);
    zeroResults = buildZeroResultsView({
      basePath: props.basePath,
      parsed: props.parsed,
      groups: result.facetGroups,
      dropCounts,
      currency: query.currency,
    });
  }

  return (
    <ListingPage {...props} result={result} currency={query.currency} zeroResults={zeroResults} />
  );
}
