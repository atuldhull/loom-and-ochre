/**
 * The closed `/pages/{slug}` set — the NINE launch slugs of PRD §17.3's `/pages/{slug}` row
 * (12D's six policy pages plus 12E's about/faq/care), FR-CMS-002.
 *
 * It lived inside `app/(storefront)/pages/[slug]/page.tsx` until phase 15b needed the same
 * list for `sitemap-content.xml` and the HTML `/sitemap`. One list, one place: a tenth slug
 * added to the route but not to the sitemap (or the reverse) is exactly the drift that puts
 * a 404 in a sitemap and fails SEO-12.
 *
 * `/pages/contact` is NOT here. It is its own route (14f) with its own page file, so it is
 * listed separately by the sitemap builders — see `lib/sitemap/entries.ts`.
 */
export const POLICY_SLUGS = [
  'about',
  'shipping',
  'returns',
  'care',
  'faq',
  'privacy',
  'terms',
  'accessibility',
  'gpsr',
  'events',
] as const;

export type PolicySlug = (typeof POLICY_SLUGS)[number];

export function isPolicySlug(slug: string): slug is PolicySlug {
  return (POLICY_SLUGS as readonly string[]).includes(slug);
}
