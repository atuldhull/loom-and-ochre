import type { ProductCardView } from '@repo/core';

import { env } from '../../../../env';
import type { Crumb } from '@repo/ui';

/**
 * BreadcrumbList + ItemList JSON-LD for the PLP (phase 7D §2.3; PRD §17.2 territory).
 *
 * Both blocks are built from the SAME data the visible page renders — the 7C breadcrumb
 * trail and the current page's cards, in DOM order — so they can never drift from what a
 * visitor sees (AC 10). URLs are absolute from `NEXT_PUBLIC_SITE_URL` via `env.ts` (CN-1;
 * never `process.env` at a call site). No brand literal appears — neither block needs a
 * publisher name, so D3 has nothing to hard-code.
 */

/** `</script>`-safe serialisation: `<` can never terminate the script element early. */
function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export function ListingJsonLd({
  crumbs,
  currentPath,
  cards,
  page,
  pageSize,
}: {
  readonly crumbs: readonly Crumb[];
  /** The clean route path of the current page (`basePath`) — the last crumb's URL. */
  readonly currentPath: string;
  readonly cards: readonly ProductCardView[];
  readonly page: number;
  readonly pageSize: number;
}) {
  const origin = new URL(env.NEXT_PUBLIC_SITE_URL).origin;

  const breadcrumbList = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.label,
      // The current page's crumb has `href: null` — its item is the page itself.
      item: `${origin}${crumb.href ?? currentPath}`,
    })),
  };

  // ItemList positions continue across pages (page 2 starts at 25): the list is the whole
  // listing; this page renders a window of it, and the JSON-LD says which window.
  const itemList =
    cards.length > 0
      ? {
          '@context': 'https://schema.org',
          '@type': 'ItemList',
          numberOfItems: cards.length,
          itemListElement: cards.map((card, index) => ({
            '@type': 'ListItem',
            position: (page - 1) * pageSize + index + 1,
            name: card.title,
            url: `${origin}/products/${card.slug}`,
          })),
        }
      : null;

  return (
    <>
      {/* dangerouslySetInnerHTML is the sanctioned way to emit JSON-LD from React; the
          serialiser above escapes `<`, so the payload cannot break out of the element. */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd(breadcrumbList) }}
      />
      {itemList !== null && (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(itemList) }} />
      )}
    </>
  );
}
