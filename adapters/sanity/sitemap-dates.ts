import 'server-only';

import { z } from 'zod';

import { sanityFetch } from './client';
import { lastGoodKey, withLastGood } from './last-good';
import { PAGE_UPDATED_AT, JOURNAL_POST_UPDATED_AT } from './queries';

/**
 * adapters/sanity/sitemap-dates — the `_updatedAt` reader for `sitemap-content.xml` and
 * `sitemap-journal.xml` (phase 15b §2.2; PRD §17.5.1's `lastmod` source column).
 *
 * Why it is its own reader rather than a field on `Page` / `JournalPost`: `_updatedAt` is a
 * Sanity SYSTEM field, not part of the document the storefront renders, and the `ContentPort`
 * types are the render contract. Widening them (and every seeded last-good value behind them)
 * to carry a timestamp only the sitemap wants would be a much bigger change for a smaller
 * result. This reader asks ONE cheap projection per document type, through the SAME client,
 * the SAME 2 s timeout and the SAME last-good cache as every other Sanity read (canon §3 — no
 * second fetch path, and the GROQ strings stay in `queries.ts`).
 *
 * Degradation is the honest current state: with `SANITY_PROJECT_ID` on its UNCONFIGURED
 * default the read fails, `withLastGood` returns `{ data: null, degraded: true }` and the map
 * is EMPTY — so the sitemap emits those `<url>`s with NO `<lastmod>` at all. An omitted date
 * is honest; a fabricated one (`now()`) is the exact thing SM-2 forbids.
 */

const documentDates = z.array(
  z.object({
    slug: z.string().min(1),
    _updatedAt: z.string().min(1),
  }),
);

/** slug → `_updatedAt`. Empty when Sanity is unreachable or the projection is empty. */
export type UpdatedAtBySlug = ReadonlyMap<string, string>;

async function readDates(kind: string, query: string): Promise<UpdatedAtBySlug> {
  const result = await withLastGood(lastGoodKey(kind, 'updated-at'), async () => {
    const raw = await sanityFetch<unknown>(query);
    return documentDates.parse(raw);
  });
  const dates = new Map<string, string>();
  for (const document of result.data ?? []) dates.set(document.slug, document._updatedAt);
  return dates;
}

/** `_updatedAt` for every PAGE, keyed by slug. */
export function readPageUpdatedAt(): Promise<UpdatedAtBySlug> {
  return readDates('PAGE_UPDATED_AT', PAGE_UPDATED_AT);
}

/** `_updatedAt` for every JOURNAL_POST, keyed by slug. */
export function readJournalPostUpdatedAt(): Promise<UpdatedAtBySlug> {
  return readDates('JOURNAL_POST_UPDATED_AT', JOURNAL_POST_UPDATED_AT);
}
