import type { ProductCardView } from '@repo/core';
import type { Crumb } from '@repo/ui';

import { env } from '../../../../../env';

/**
 * BreadcrumbList + ItemList JSON-LD for the collection page (phase 13a §2.3; PRD §5.1.6 SEO
 * notes). Both blocks are built from the SAME data the visible page renders — the breadcrumb
 * trail and the member cards in DOM order — so they can never drift (the 7D posture).
 *
 * NO `Product` markup and NO `AggregateRating` here — the member PDPs own their own Product
 * nodes (§5.1.6: "No Product markup duplicated on the Collection page").
 *
 * The `Collections` crumb is visibly a plain text node (`/collections` is a later phase),
 * but its ListItem still carries the truthful future URL — Google requires `item` on every
 * non-terminal ListItem. Flagged as an assumption in the 13a report.
 */

/** `</script>`-safe serialisation: `<` can never terminate the script element early. */
function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export function CollectionJsonLd({
  crumbs,
  currentPath,
  cards,
}: {
  readonly crumbs: readonly Crumb[];
  /** The clean route path — `/collections/{slug}`. */
  readonly currentPath: string;
  readonly cards: readonly ProductCardView[];
}) {
  const origin = new URL(env.NEXT_PUBLIC_SITE_URL).origin;

  const breadcrumbList = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.label,
      item:
        crumb.href !== null
          ? `${origin}${crumb.href}`
          : crumb.label === 'Collections'
            ? `${origin}/collections`
            : `${origin}${currentPath}`,
    })),
  };

  const itemList =
    cards.length > 0
      ? {
          '@context': 'https://schema.org',
          '@type': 'ItemList',
          numberOfItems: cards.length,
          itemListElement: cards.map((card, index) => ({
            '@type': 'ListItem',
            position: index + 1,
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
