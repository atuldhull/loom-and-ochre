import { loadSitemapIndex, xmlResponse } from '../../../lib/sitemap/documents';

/**
 * `GET /sitemap.xml` — the sitemap INDEX (phase 15b §2.3; PRD §17.5.1, SEO-11).
 *
 * It lists the five children and nothing else. Each child's `<lastmod>` is the MAX of that
 * child's own entries (§17.5.1) — never `now()`, for SM-2's reason: a file whose date always
 * says "today" is ignored by Google and destroys the one freshness signal a small catalogue
 * has. `robots.txt` has named this URL since 15a; today it is real.
 *
 * `force-dynamic` keeps the DB out of `pnpm build`; the caching that matters is the `sitemap`
 * tag + the nightly backstop inside `loadSitemapIndex` (15c ships the buster).
 */
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  return xmlResponse(await loadSitemapIndex());
}
