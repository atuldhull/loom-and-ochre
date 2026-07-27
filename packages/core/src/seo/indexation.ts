import { SOLD_ARCHIVE_COLLECTION_SLUG } from '../catalog/sort';
import {
  normalisePathname,
  originOf,
  parsePageValue,
  treatmentOf,
  type QueryEntriesLike,
} from './params';

/**
 * core/seo/indexation — THE canonicalisation and robots classifier (phase 15a §2.2;
 * PRD §17.1, §17.2.2 CN-1…CN-10, §17.3 the indexation matrix, §17.8 PG-2/PG-3, §17.10 SD-1).
 *
 * ONE function is the single source of every `rel=canonical` and every robots directive on the
 * site. It is PURE: pathname + params + a caller-supplied state struct in, canonical + robots
 * out. It does no I/O, so it classifies `/cart` correctly months before `/cart` exists — which
 * is exactly how the §17.3 matrix test can be complete today.
 *
 * SEO-50: `noindex` is a property of the ROUTE, never of the environment. There is no
 * `NODE_ENV` / `VERCEL_ENV` conditional here or anywhere near here, and CI greps for one.
 */

export type Robots = {
  readonly index: boolean;
  readonly follow: boolean;
  readonly maxImagePreview: 'large' | null;
  readonly maxSnippet: -1 | null;
  readonly maxVideoPreview: -1 | null;
};

/**
 * SEO-06: `max-image-preview:large` is present on EVERY indexable page — omitting it costs a
 * photography-led shop its large thumbnails in Search and Discover, which is most of the point.
 */
export const INDEXABLE: Robots = {
  index: true,
  follow: true,
  maxImagePreview: 'large',
  maxSnippet: -1,
  maxVideoPreview: -1,
};

/**
 * CN-2: crawlable but not indexable. `follow` matters — the PDPs linked from a facet page or
 * from a search result must still be discovered.
 */
export const CRAWLABLE_NOINDEX: Robots = {
  index: false,
  follow: true,
  maxImagePreview: null,
  maxSnippet: null,
  maxVideoPreview: null,
};

/** §17.3: the private surfaces. Nothing on them is worth following, either. */
export const PRIVATE_NOINDEX: Robots = {
  index: false,
  follow: false,
  maxImagePreview: null,
  maxSnippet: null,
  maxVideoPreview: null,
};

/** The exact `<meta name="robots">` content string. Order is §17.3's, verbatim. */
export function robotsToString(robots: Robots): string {
  const directives = [robots.index ? 'index' : 'noindex', robots.follow ? 'follow' : 'nofollow'];
  if (robots.maxImagePreview !== null)
    directives.push(`max-image-preview:${robots.maxImagePreview}`);
  if (robots.maxSnippet !== null) directives.push(`max-snippet:${String(robots.maxSnippet)}`);
  if (robots.maxVideoPreview !== null) {
    directives.push(`max-video-preview:${String(robots.maxVideoPreview)}`);
  }
  return directives.join(', ');
}

/**
 * The ONLY entity state the classifier may see. Anything not derivable from the pathname must
 * arrive here, or the classifier would need I/O — and then it could not be tested for routes
 * that do not exist yet.
 *
 * Why it is nearly empty, and why that is the point: a `SOLD_ARCHIVED` PDP is `index, follow`
 * and self-canonical — IDENTICAL to a live PDP (CN-6, SD-1). So the classifier needs no state
 * to get it right, and `soldArchived` exists only so the matrix test can assert the sold row
 * explicitly and a future contractor who tries to `noindex` a sold PDP has to delete a named,
 * failing test to do it. That is RD-5/CN-6 defended in code. If you find yourself adding a
 * field here, stop: you are probably about to encode an HTTP status as a robots directive.
 */
export type RouteState = { readonly soldArchived?: boolean };

/** The private surfaces of §17.3 — `noindex, nofollow`, and `Disallow`ed in robots.txt too. */
const PRIVATE_PREFIXES: readonly RegExp[] = [
  /^\/cart(?:\/|$)/,
  /^\/checkout(?:\/|$)/,
  /^\/account(?:\/|$)/,
  /^\/wishlist(?:\/|$)/,
  /^\/orders(?:\/|$)/,
];

/** §17.3: internal search results are the textbook thin-content trap. */
const SEARCH_PATH = '/search';

export type IndexationInput = {
  /** `env.NEXT_PUBLIC_SITE_URL` — CN-1: absolute, HTTPS, production host. Never `VERCEL_URL`. */
  readonly siteUrl: string;
  readonly pathname: string;
  // `| undefined` is explicit because the repo compiles with `exactOptionalPropertyTypes`: a
  // caller that has "no params" holds `undefined`, and it must be able to pass it.
  readonly params?: QueryEntriesLike | undefined;
  readonly state?: RouteState | undefined;
};

export type Indexation = { readonly canonical: string; readonly robots: Robots };

export function resolveIndexation(input: IndexationInput): Indexation {
  const pathname = normalisePathname(input.pathname);
  // CN-1: `origin` also normalises away a trailing slash or a path on the configured site URL.
  const origin = originOf(input.siteUrl).origin;
  const cleanUrl = `${origin}${pathname}`;

  let hasFacet = false;
  let page: number | null = null;
  if (input.params !== undefined) {
    for (const [name, value] of input.params.entries()) {
      const treatment = treatmentOf(name);
      // §17.3: any facet param ⇒ noindex. `?sort=` creates zero unique content and is treated
      // the same way (§17.2.1). Both canonicalise to the clean URL, never to themselves.
      if (treatment === 'FACET' || treatment === 'SORT') hasFacet = true;
      if (treatment === 'PAGE') page = parsePageValue(value);
    }
  }

  if (PRIVATE_PREFIXES.some((pattern) => pattern.test(pathname))) {
    return { canonical: cleanUrl, robots: PRIVATE_NOINDEX };
  }

  if (pathname === SEARCH_PATH || pathname === `/collections/${SOLD_ARCHIVE_COLLECTION_SLUG}`) {
    // SD-7: the sold-archive COLLECTION page is a thin duplicate of the shop; its member PDPs
    // are the asset and stay indexed. This distinction is deliberate and must not be "fixed".
    return { canonical: cleanUrl, robots: CRAWLABLE_NOINDEX };
  }

  // PG-3: a facet + page combination inherits the facet's `noindex` — the `noindex` wins, and
  // the canonical is the clean URL without the page (CN-2).
  if (hasFacet) return { canonical: cleanUrl, robots: CRAWLABLE_NOINDEX };

  // CN-4 / PG-2: a paginated page is SELF-canonical. Never canonicalise `?page=2` to page 1 —
  // that is a well-known way to lose deep product URLs from the index.
  if (page !== null && page > 1) {
    return { canonical: `${cleanUrl}?page=${String(page)}`, robots: INDEXABLE };
  }

  // CN-5: `?variant=` canonicalises to the bare PDP. CN-6/SD-1: a SOLD_ARCHIVED PDP is
  // self-canonical and `index, follow` — byte-identical to a live one. `?utm_*`/`?ref=`/`?q=`
  // never enter a canonical either: the canonical is built from the path, never from the URL.
  return { canonical: cleanUrl, robots: INDEXABLE };
}

/**
 * The §17.3 routes this classifier already answers for and NO route file exists for yet. Each
 * one's own phase wires `buildRouteMetadata` and inherits its directives for free; 15a creates
 * no route file for any of them (a stub returning 200 is the soft-404 SEO-24 forbids).
 *
 * 15b and later phases read this list; it is exported even though nothing in 15a consumes it.
 */
export const PENDING_ROUTES: readonly { readonly path: string; readonly phase: number }[] = [
  { path: '/cart', phase: 17 },
  { path: '/checkout/details', phase: 19 },
  { path: '/account', phase: 41 },
  { path: '/wishlist', phase: 41 },
  { path: '/orders/{token}', phase: 28 },
  { path: '/search', phase: 11 },
  { path: '/commissions', phase: 43 },
  { path: '/commissions/request', phase: 43 },
  { path: '/commissions/gallery', phase: 43 },
  { path: '/trade', phase: 43 },
];
