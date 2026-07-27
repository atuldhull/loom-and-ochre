import { type ListingQuery, parseFacets } from '@repo/core';
import { settingsRepository } from '@repo/db/repositories/settings';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { env } from '../../../../env';
import { buildRouteMetadata, toSearchParams } from '../../_seo/metadata';
import { ListingBody } from '../_components/listing-body';
import { CategorySlugSchema, findL1 } from '../_lib/categories';

/**
 * `/shop/{category}` — an L1 tradition page (scope CATEGORY: itself + its leaves), phase 07c
 * §2.4. An unknown slug is `notFound()`; the leaf-Category chip row links REAL paths
 * (`/shop/{cat}/{sub}`), never a query param — no `category` facet param exists (§6.4.8).
 */

type Params = Promise<{ category: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function resolveL1(params: Params) {
  const { category } = await params;
  // Zod at the route boundary (§2.4): a non-slug-shaped param can never be a Category.
  const slug = CategorySlugSchema.safeParse(category);
  if (!slug.success) return null;
  return findL1(slug.data);
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}): Promise<Metadata> {
  const l1 = await resolveL1(params);
  // 404 decided HERE, before the first byte: metadata resolves before the loading.tsx shell
  // streams, so an unknown slug gets a real 404 STATUS (AC 2) — the page body's notFound()
  // alone would arrive after a 200 was already committed.
  if (l1 === null) notFound();
  return buildRouteMetadata(`/shop/${l1.slug}`, toSearchParams(await searchParams), {
    // 34g / NN-07: the shop name is a `Setting`, read live here (never the deleted env var).
    title: `${l1.title} · ${await settingsRepository.brandName()}`,
  });
}

export default async function CategoryPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  // Resolved BEFORE any Suspense boundary: an unknown slug must be a real 404 status (AC 2),
  // which only a blocking notFound() can set.
  const l1 = await resolveL1(params);
  if (l1 === null) notFound();

  const parsed = parseFacets(await searchParams);
  const query: ListingQuery = {
    scope: { kind: 'CATEGORY', categoryId: l1.id },
    facets: parsed.facets,
    sort: parsed.sort,
    page: parsed.page,
    pageSize: 24,
    currency: env.NEXT_PUBLIC_DEFAULT_CURRENCY,
  };

  // Blocking, not streamed — the 7D zero-JS baseline; see the note in ../page.tsx.
  return (
    <ListingBody
      query={query}
      h1={l1.title}
      crumbs={[
        { label: 'Shop', href: '/shop' },
        { label: l1.title, href: null },
      ]}
      basePath={`/shop/${l1.slug}`}
      parsed={parsed}
      leafChips={{
        label: `Browse ${l1.title}`,
        chips: l1.children.map((leaf) => ({
          label: leaf.title,
          href: `/shop/${l1.slug}/${leaf.slug}`,
        })),
      }}
    />
  );
}
