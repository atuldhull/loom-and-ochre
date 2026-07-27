import { loadSitemapChild, xmlResponse } from '../../../lib/sitemap/documents';

/**
 * `GET /sitemap-collections.xml` — one child of the sitemap index (phase 15b §2.3; PRD §17.5.1).
 *
 * The contents, the ordering and the `lastmod` rules all live in `lib/sitemap/entries.ts` and
 * `core/seo/sitemap.ts`; this file is the HTTP seam and nothing more. Cached under the
 * `sitemap` tag with a nightly backstop (`lib/sitemap/documents.ts`).
 */
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  const document = await loadSitemapChild('sitemap-collections.xml');
  return xmlResponse(document.xml);
}
