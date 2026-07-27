import { serializeJsonLd, type JsonLdNode, type Page } from '@repo/core';

import { env } from '../../../../../env';
import type { Crumb } from '@repo/ui';

/**
 * Shared chrome for the `/pages/*` templates (phase 12E §2.2): the origin, the visible
 * breadcrumb trail and the `BreadcrumbList` node — ONE emitter for all four templates, so the
 * visible trail and the structured data can never disagree (SEO-014). 12D built these inline
 * in the route; 12E lifted them here unchanged so the three new templates reuse rather than
 * fork them.
 */

export const origin = new URL(env.NEXT_PUBLIC_SITE_URL).origin;

/** The visible trail — Home › this page (12D §2.5). */
export function crumbsFor(page: Page): readonly Crumb[] {
  return [
    { label: 'Home', href: '/' },
    { label: page.title, href: null },
  ];
}

/** `BreadcrumbList` JSON-LD (SEO-014) — matches the visible trail exactly; both items resolvable. */
export function breadcrumbNode(page: Page, slug: string): JsonLdNode {
  return {
    '@type': 'BreadcrumbList',
    '@id': `${origin}/pages/${slug}#breadcrumb`,
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
      { '@type': 'ListItem', position: 2, name: page.title, item: `${origin}/pages/${slug}` },
    ],
  };
}

/** The page's `@graph` script — the caller passes every node the page carries. */
export function PageJsonLd({ nodes }: { readonly nodes: readonly JsonLdNode[] }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: serializeJsonLd({ '@context': 'https://schema.org', '@graph': nodes }),
      }}
    />
  );
}
