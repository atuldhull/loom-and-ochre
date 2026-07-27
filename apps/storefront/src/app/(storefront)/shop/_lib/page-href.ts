import { isPassThroughParam, parseFacets } from '@repo/core';

/**
 * Pagination hrefs (phase 07c §2.5, extended by 7D), built FROM the canonical query — never
 * from the raw URL.
 *
 * The page number is swapped and the result is re-canonicalised through `parseFacets` itself,
 * so ordering rules (params alphabetical, `?page=1` never emitted, pass-throughs trailing)
 * have exactly one implementation — 7A's — and this helper can never drift from it.
 *
 * 7D §2.1: `utm_*`, `gclid`, `fbclid`, `mc_cid`, `igshid` and `ref` appear in NO internal
 * link — ever. They survive the CN-3 301 (that is the redirect's job), but every href WE
 * emit drops them here, by the register's own predicate.
 */
export function pageHref(basePath: string, canonicalQuery: string, page: number): string {
  const withoutPage = canonicalQuery
    .split('&')
    .filter((pair) => pair !== '' && !pair.startsWith('page='))
    .filter((pair) => {
      const name = pair.split('=', 1)[0] ?? pair;
      return !isPassThroughParam(decodeURIComponent(name));
    });
  if (page > 1) withoutPage.push(`page=${String(page)}`);
  const canonical = parseFacets(withoutPage.join('&')).canonicalQuery;
  return canonical === '' ? basePath : `${basePath}?${canonical}`;
}
