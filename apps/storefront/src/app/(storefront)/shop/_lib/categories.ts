import type { CategoryNode } from '@repo/core';
import { catalogRepository } from '@repo/db/repositories/catalog';
import { cache } from 'react';
import { z } from 'zod';

/**
 * Category resolution for the three PLP routes (phase 07c §2.4). The tree is the DATABASE's
 * (live rows, canon §4.1 two-level shape) — `@repo/ui`'s static `CATEGORY_TREE` is the nav
 * placeholder and is deliberately not consulted here: an unknown slug must 404 off what the
 * catalogue actually contains today.
 *
 * `cache()` deduplicates the read within one request (page + generateMetadata), never across
 * requests — the 7B posture stands: no cross-request cache; a stale tree is a fabricated tree.
 */
export const getCategoryTree = cache(async (): Promise<CategoryNode[]> =>
  catalogRepository.getCategoryTree(),
);

/**
 * The route-boundary shape check (phase 07c §2.4: Zod at the boundary). A param that is not
 * even slug-shaped can never be a Category — it is `notFound()` territory before any lookup.
 */
export const CategorySlugSchema = z
  .string()
  .max(72)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

/** A depth-1 Category by slug, or null (the caller 404s). */
export async function findL1(slug: string): Promise<CategoryNode | null> {
  const tree = await getCategoryTree();
  return tree.find((node) => node.slug === slug) ?? null;
}

/** A depth-2 leaf by slug UNDER the given L1 — `/shop/gond/mithila-small-works` is a 404. */
export function findLeaf(l1: CategoryNode, slug: string): CategoryNode | null {
  return l1.children.find((node) => node.slug === slug) ?? null;
}
