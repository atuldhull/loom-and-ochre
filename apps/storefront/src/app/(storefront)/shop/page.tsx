import { type ListingQuery, parseFacets } from '@repo/core';
import { settingsRepository } from '@repo/db/repositories/settings';
import type { Metadata } from 'next';

import { env } from '../../../env';
import { buildRouteMetadata, toSearchParams } from '../_seo/metadata';
import { ListingBody } from './_components/listing-body';

/**
 * `/shop` — the whole published catalogue (scope ALL), phase 07c §2.4.
 *
 * The URL is parsed ONCE with `parseFacets` and the `ListingQuery` is built from that single
 * parse (facets, sort AND page — the 7A/7B posture: the range-overrides-band rule lives at
 * parse time, so a hand-built query is a bug). `parseFacets` is total: a crawler-forged param
 * set is dropped, never a 500. Robots + canonical come from the one classifier in
 * `core/seo/indexation.ts`, through `_seo/metadata.ts` (phase 15a §2.2).
 */

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<Metadata> {
  return buildRouteMetadata('/shop', toSearchParams(await searchParams), {
    // 34g / NN-07: the shop name is a `Setting`, read live here (never the deleted env var).
    title: `Shop · ${await settingsRepository.brandName()}`,
  });
}

export default async function ShopPage({ searchParams }: { searchParams: SearchParams }) {
  const parsed = parseFacets(await searchParams);
  const query: ListingQuery = {
    scope: { kind: 'ALL' },
    facets: parsed.facets,
    sort: parsed.sort,
    page: parsed.page,
    pageSize: 24,
    currency: env.NEXT_PUBLIC_DEFAULT_CURRENCY,
  };

  // 7D constraint 3 (zero-JS baseline): the listing renders BLOCKING, not behind a streamed
  // <Suspense> — React's out-of-order streaming parks the real grid in a hidden div that
  // only an inline script can reveal, so a JS-off visitor would see skeletons forever and
  // AC 7/8 (sort + pagination with JavaScript disabled) could never pass. The 07c skeleton
  // stays built for 7E's client-side filter transitions. Flagged in the phase report.
  return (
    <ListingBody
      query={query}
      h1="Shop"
      crumbs={[{ label: 'Shop', href: null }]}
      basePath="/shop"
      parsed={parsed}
    />
  );
}
