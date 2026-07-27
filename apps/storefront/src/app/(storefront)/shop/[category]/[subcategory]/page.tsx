import { type ListingQuery, parseFacets } from '@repo/core';
import { settingsRepository } from '@repo/db/repositories/settings';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { env } from '../../../../../env';
import { buildRouteMetadata, toSearchParams } from '../../../_seo/metadata';
import { ListingBody } from '../../_components/listing-body';
import { CategorySlugSchema, findL1, findLeaf } from '../../_lib/categories';

/**
 * `/shop/{category}/{subcategory}` — a leaf page (scope SUBCATEGORY), phase 07c §2.4. The
 * leaf must sit UNDER the named L1 — a real leaf under the wrong parent is still 404 (canon
 * §4.4: the path IS the tree). Below the pagination: the "Also in {L1}" sibling-leaf row.
 */

type Params = Promise<{ category: string; subcategory: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function resolveLeaf(params: Params) {
  const { category, subcategory } = await params;
  const l1Slug = CategorySlugSchema.safeParse(category);
  const leafSlug = CategorySlugSchema.safeParse(subcategory);
  if (!l1Slug.success || !leafSlug.success) return null;
  const l1 = await findL1(l1Slug.data);
  if (l1 === null) return null;
  const leaf = findLeaf(l1, leafSlug.data);
  if (leaf === null) return null;
  return { l1, leaf };
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}): Promise<Metadata> {
  const resolved = await resolveLeaf(params);
  // 404 decided before the first byte — see the note in ../page.tsx (AC 2).
  if (resolved === null) notFound();
  return buildRouteMetadata(
    `/shop/${resolved.l1.slug}/${resolved.leaf.slug}`,
    toSearchParams(await searchParams),
    // 34g / NN-07: the shop name is a `Setting`, read live here (never the deleted env var).
    { title: `${resolved.leaf.title} · ${await settingsRepository.brandName()}` },
  );
}

export default async function SubcategoryPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  // Blocking resolve first — a real 404 status for an unknown pair (AC 2).
  const resolved = await resolveLeaf(params);
  if (resolved === null) notFound();
  const { l1, leaf } = resolved;

  const parsed = parseFacets(await searchParams);
  const query: ListingQuery = {
    scope: { kind: 'SUBCATEGORY', categoryId: leaf.id },
    facets: parsed.facets,
    sort: parsed.sort,
    page: parsed.page,
    pageSize: 24,
    currency: env.NEXT_PUBLIC_DEFAULT_CURRENCY,
  };

  const siblings = l1.children.filter((node) => node.id !== leaf.id);

  // Blocking, not streamed — the 7D zero-JS baseline; see the note in ../../page.tsx.
  return (
    <ListingBody
      query={query}
      h1={leaf.title}
      crumbs={[
        { label: 'Shop', href: '/shop' },
        { label: l1.title, href: `/shop/${l1.slug}` },
        { label: leaf.title, href: null },
      ]}
      basePath={`/shop/${l1.slug}/${leaf.slug}`}
      parsed={parsed}
      siblingChips={{
        heading: `Also in ${l1.title}`,
        chips: siblings.map((sibling) => ({
          label: sibling.title,
          href: `/shop/${l1.slug}/${sibling.slug}`,
        })),
      }}
    />
  );
}
