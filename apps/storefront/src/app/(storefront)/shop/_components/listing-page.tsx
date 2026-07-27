import type { Currency, ListingResult, ParsedFacets } from '@repo/core';
import {
  Breadcrumbs,
  Container,
  type Crumb,
  ProductCard,
  ProductGrid,
  SortControl,
} from '@repo/ui';

import { cardHoverSrc, cardMedia } from '../../../../lib/card-media';
import { appliedFilters } from '../_lib/applied-filters';
import {
  appliedValueCount,
  clearAllFacetsHref,
  hasActiveFacets,
  preservedFacetPairs,
} from '../_lib/facet-urls';
import { SORT_OPTIONS } from '../_lib/facet-view';
import { pageHref } from '../_lib/page-href';
import type { ZeroResultsView } from '../_lib/zero-results-view';
import { AppliedChips } from './applied-chips';
import { type Chip, ChipRow } from './chip-row';
import { FacetRail } from './facet-rail';
import { FilterNotices } from './filter-notices';
import { ListingJsonLd } from './listing-json-ld';
import { LoadMore } from './load-more';
import { Pagination } from './pagination';
import { ResultsAnnouncer } from './results-announcer';
import { StickyFilterBar } from './sticky-filter-bar';
import { ZeroResults } from './zero-results';

const PAGE_SIZE = 24;

/**
 * The one listing template behind `/shop`, `/shop/{cat}` and `/shop/{cat}/{sub}` (phase 07c
 * §2.4, completed by 7E). Module order: breadcrumbs → H1 → (L1) leaf chips → the filter
 * notices + applied chips → "Showing N pieces" + sort → grid (with the 7E facet rail beside
 * it at ≥ lg) → pagination → (L2) sibling chips.
 *
 * The rail and the sheet render exactly the `facetGroups` the repository returned — the
 * §6.4.2 shown/hidden/disabled decision is 7B's, made server-side; nothing here re-decides
 * it. The zero-results block arrives fully computed from listing-body (true drop-one-param
 * counts, FLOW-02.6).
 */
export type ListingPageProps = {
  readonly h1: string;
  readonly crumbs: readonly Crumb[];
  readonly basePath: string;
  readonly parsed: ParsedFacets;
  readonly result: ListingResult;
  readonly currency: Currency;
  /** Non-null exactly when the filters produced zero results (listing-body's call). */
  readonly zeroResults?: ZeroResultsView | null;
  /** L1 pages only: the leaf-Category chip row, above the count. */
  readonly leafChips?: { readonly label: string; readonly chips: readonly Chip[] } | null;
  /** L2 pages only: the "Also in {L1}" sibling row, below the pagination. */
  readonly siblingChips?: { readonly heading: string; readonly chips: readonly Chip[] } | null;
};

export function ListingPage({
  h1,
  crumbs,
  basePath,
  parsed,
  result,
  currency,
  zeroResults = null,
  leafChips = null,
  siblingChips = null,
}: ListingPageProps) {
  const filtered = hasActiveFacets(parsed);

  // An out-of-range page (0, -1, abc and 9999 all normalise or land here) gets the quiet
  // empty treatment; a filtered-to-nothing URL gets the §2.8 recovery block; a Category that
  // truly has nothing published gets the honest launch copy + the waitlist CTA (07c §2.7).
  const isCategoryEmpty = result.totalCount === 0 && !filtered;
  const showPagination =
    result.pageCount > 1 || (result.pageCount >= 1 && parsed.page > result.pageCount);

  // 7D §2.5: the canonical href of every page, computed ONCE, server-side, through
  // `pageHref` (the one canonicalisation implementation) — the client island never
  // builds a URL of its own.
  const pageHrefs = Array.from({ length: result.pageCount }, (_, index) =>
    pageHref(basePath, parsed.canonicalQuery, index + 1),
  );

  const filters = appliedFilters({ basePath, parsed, groups: result.facetGroups, currency });
  const clearAllHref = clearAllFacetsHref(basePath, parsed);
  const resultsKey =
    parsed.canonicalQuery === '' ? basePath : `${basePath}?${parsed.canonicalQuery}`;
  const sheetInit = {
    values: parsed.facets.values as Readonly<Record<string, readonly string[]>>,
    priceMin:
      parsed.facets.priceMinMinor === null ? '' : String(parsed.facets.priceMinMinor / 100n),
    priceMax:
      parsed.facets.priceMaxMinor === null ? '' : String(parsed.facets.priceMaxMinor / 100n),
  };

  return (
    <Container width="content" className="flex flex-col gap-6 py-8">
      {/* 7D §2.3: BreadcrumbList mirrors the visible trail; ItemList mirrors this page's cards. */}
      <ListingJsonLd
        crumbs={crumbs}
        currentPath={basePath}
        cards={result.cards}
        page={parsed.page}
        pageSize={PAGE_SIZE}
      />
      <Breadcrumbs items={crumbs} />
      <h1 className="font-display text-display-l">{h1}</h1>
      {leafChips !== null && <ChipRow label={leafChips.label} chips={leafChips.chips} />}
      {/* Zero-JS baseline (§2.7): the rail is the crawlable, JS-off facet path. Below lg the
          CSS hides it in favour of the sheet — but the sheet needs JS, so with JS off the
          rail comes back at every width. */}
      <noscript>
        <style>
          {'.ui-facet-rail{display:block;position:static;max-height:none}' +
            '.ui-plp-sort{display:flex}'}
        </style>
      </noscript>
      <div className="ui-plp-layout">
        <FacetRail basePath={basePath} parsed={parsed} groups={result.facetGroups} />
        <div className="ui-plp-main">
          {/* Phase 07c §2.4 item 4, filled by 7E §2.9/§2.4: the quiet notice lines sit ABOVE
              the applied chips, in the slot 7C reserved. */}
          <div data-slot="filter-notices" className="flex flex-col gap-3">
            <FilterNotices dropped={parsed.dropped} />
            <AppliedChips filters={filters} clearAllHref={clearAllHref} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4">
            {/* data-plp-total: the sheet's live-count probe reads the server's own number —
                one counting implementation, no client-side arithmetic (NN-02). */}
            <p className="text-body-s text-ink-secondary" data-plp-total={result.totalCount}>
              Showing {result.totalCount} {result.totalCount === 1 ? 'piece' : 'pieces'}
            </p>
            {/* Desktop ≥ lg; the mobile radio sheet rides the sticky bar (§2.5). */}
            <SortControl
              basePath={basePath}
              current={parsed.sort}
              options={SORT_OPTIONS}
              preservedPairs={preservedFacetPairs(parsed)}
            />
          </div>
          {/* §2.7: every filter change announces the new count politely (A11Y-001). */}
          <ResultsAnnouncer totalCount={result.totalCount} resultsKey={resultsKey} />
          {result.cards.length > 0 ? (
            <ProductGrid variant="paintings">
              {result.cards.map((view, index) => (
                <li key={view.id}>
                  <ProductCard
                    view={view}
                    primary={cardMedia(view.primaryImage)}
                    hoverSrc={cardHoverSrc(view.hoverImage)}
                    index={index}
                  />
                </li>
              ))}
            </ProductGrid>
          ) : zeroResults !== null ? (
            <ZeroResults view={zeroResults} />
          ) : isCategoryEmpty ? (
            <div className="flex flex-col items-start gap-4 py-16">
              <p className="text-body-l text-ink-secondary">
                Nothing is listed here yet. The first pieces go up in August.
              </p>
              {/* eslint-disable-next-line jsx-a11y/anchor-is-valid -- phase 07c §2.7: the waitlist
                  route is phase 41; an inert <a> is the ordered deliverable, not an oversight. */}
              <a className="ui-link ui-link--standalone text-label">
                Tell me when the first pieces arrive
              </a>
            </div>
          ) : (
            <p className="py-16 text-body-l text-ink-secondary">
              There are no pieces to show here.
            </p>
          )}
          {/* Keyed by the canonical URL: a client-side facet navigation must remount the
              island (its loaded-pages refs describe the PREVIOUS result set); its own
              pushState never re-renders React, so "Load more" itself is unaffected. */}
          <LoadMore
            key={resultsKey}
            page={parsed.page}
            pageCount={result.pageCount}
            pageSize={PAGE_SIZE}
            pageHrefs={pageHrefs}
          />
          {showPagination && (
            <Pagination
              basePath={basePath}
              canonicalQuery={parsed.canonicalQuery}
              page={parsed.page}
              pageCount={result.pageCount}
            />
          )}
          {siblingChips !== null && siblingChips.chips.length > 0 && (
            <section className="flex flex-col gap-4 pt-8">
              <h2 className="font-display text-heading-m">{siblingChips.heading}</h2>
              <ChipRow label={siblingChips.heading} chips={siblingChips.chips} />
            </section>
          )}
        </div>
      </div>
      {/* Mobile only (< lg), hydration-gated, keyed like the island above so a filter
          navigation re-stages the sheet from the NEW applied state. */}
      <StickyFilterBar
        key={`bar:${resultsKey}`}
        basePath={basePath}
        groups={result.facetGroups}
        init={sheetInit}
        sort={parsed.sort}
        preserved={preservedFacetPairs(parsed)}
        appliedCount={appliedValueCount(parsed)}
        initialCount={result.totalCount}
      />
    </Container>
  );
}
