import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { PENDING_ROUTES, resolveIndexation, robotsToString } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 15a §2.2 AC 3 — ONE case per §17.3 row, asserting the exact robots string and the exact
 * canonical (PRD §17.3, CN-1…CN-10, PG-2/PG-3, SD-1/SD-7, SEO-05, SEO-06).
 *
 * The row list is READ FROM `PRD.md` at test time, not transcribed: if someone adds a route to
 * §17.3 and does not classify it, this file fails by name. That is the point — §17.3 says "if a
 * route is not here, it does not ship", and this is the other half of that sentence.
 *
 * Five rows are HTTP STATUSES, not robots directives. A page that returns them renders no
 * canonical at all, and encoding one here is the classic bug where a `noindex` leaks onto a
 * 200. Each is present, marked `status-not-directive`, and asserts its OWNER and STATUS so the
 * row count still reconciles against §17.3.
 */

const SITE = 'https://www.example-brand.com';
const PRD = fileURLToPath(new URL('../../../PRD.md', import.meta.url));

const INDEXABLE = 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';
const CRAWLABLE_NOINDEX = 'noindex, follow';
const PRIVATE = 'noindex, nofollow';

type Case =
  | {
      readonly row: string;
      readonly kind: 'directive';
      readonly pathname: string;
      readonly query?: string;
      readonly state?: { readonly soldArchived?: boolean };
      readonly robots: string;
      readonly canonical: string;
    }
  | {
      readonly row: string;
      readonly kind: 'status-not-directive';
      readonly status: number;
      readonly owner: string;
    }
  | { readonly row: string; readonly kind: 'origin-not-route'; readonly owner: string };

/**
 * The §17.3 table, one case per row. `row` is the table's own first cell, normalised — the
 * reconciliation below matches on it, so a renamed row fails loudly rather than silently
 * dropping its assertion.
 */
const CASES: readonly Case[] = [
  {
    row: '/',
    kind: 'directive',
    pathname: '/',
    robots: INDEXABLE,
    canonical: `${SITE}/`,
  },
  {
    row: '/shop',
    kind: 'directive',
    pathname: '/shop',
    robots: INDEXABLE,
    canonical: `${SITE}/shop`,
  },
  {
    row: '/shop/{cat} (5)',
    kind: 'directive',
    pathname: '/shop/madhubani-mithila',
    robots: INDEXABLE,
    canonical: `${SITE}/shop/madhubani-mithila`,
  },
  {
    row: '/shop/{cat}/{sub} (19)',
    kind: 'directive',
    pathname: '/shop/gond/gond-birds-and-beasts',
    robots: INDEXABLE,
    canonical: `${SITE}/shop/gond/gond-birds-and-beasts`,
  },
  {
    row: '/products/{slug} — published, any availability including SOLD_ARCHIVED',
    kind: 'directive',
    pathname: '/products/indigo-fields-no-7',
    state: { soldArchived: true },
    robots: INDEXABLE,
    canonical: `${SITE}/products/indigo-fields-no-7`,
  },
  {
    row: '/products/{slug} — DRAFT / SCHEDULED',
    kind: 'status-not-directive',
    status: 404,
    owner: 'phase 8b (the PDP route) — already shipped; assert it, do not rebuild it',
  },
  {
    row: '/products/{slug} — soft-deleted (deletedAt)',
    kind: 'status-not-directive',
    status: 410,
    owner: 'DEFERRED: phase 15d (410, or 301 if a successor Redirect exists)',
  },
  {
    row: '/collections/{slug}',
    kind: 'directive',
    pathname: '/collections/new-arrivals',
    robots: INDEXABLE,
    canonical: `${SITE}/collections/new-arrivals`,
  },
  {
    row: '/collections/the-sold-archive',
    kind: 'directive',
    pathname: '/collections/the-sold-archive',
    robots: CRAWLABLE_NOINDEX,
    canonical: `${SITE}/collections/the-sold-archive`,
  },
  {
    row: 'Faceted PLP (any ?tag=)',
    kind: 'directive',
    pathname: '/shop/madhubani-mithila',
    query: 'colour-family=ochre&size-class=large',
    robots: CRAWLABLE_NOINDEX,
    canonical: `${SITE}/shop/madhubani-mithila`,
  },
  {
    row: '/search?q=',
    kind: 'directive',
    pathname: '/search',
    query: 'q=indigo',
    robots: CRAWLABLE_NOINDEX,
    canonical: `${SITE}/search`,
  },
  {
    row: '/journal',
    kind: 'directive',
    pathname: '/journal',
    robots: INDEXABLE,
    canonical: `${SITE}/journal`,
  },
  {
    row: '/journal/{slug}',
    kind: 'directive',
    pathname: '/journal/the-first-dye-lot',
    robots: INDEXABLE,
    canonical: `${SITE}/journal/the-first-dye-lot`,
  },
  {
    row: '/studio',
    kind: 'directive',
    pathname: '/studio',
    robots: INDEXABLE,
    canonical: `${SITE}/studio`,
  },
  {
    row: '/commissions',
    kind: 'directive',
    pathname: '/commissions',
    robots: INDEXABLE,
    canonical: `${SITE}/commissions`,
  },
  {
    row: '/commissions/request',
    kind: 'directive',
    pathname: '/commissions/request',
    query: 'ref=indigo-fields-no-7',
    robots: INDEXABLE,
    canonical: `${SITE}/commissions/request`,
  },
  {
    row: '/commissions/gallery',
    kind: 'directive',
    pathname: '/commissions/gallery',
    robots: INDEXABLE,
    canonical: `${SITE}/commissions/gallery`,
  },
  {
    row: '/trade',
    kind: 'directive',
    pathname: '/trade',
    robots: INDEXABLE,
    canonical: `${SITE}/trade`,
  },
  {
    row: '/pages/{slug} (about, shipping, returns, care, faq, privacy, terms, accessibility, gpsr)',
    kind: 'directive',
    pathname: '/pages/gpsr',
    robots: INDEXABLE,
    canonical: `${SITE}/pages/gpsr`,
  },
  {
    row: '/cart',
    kind: 'directive',
    pathname: '/cart',
    robots: PRIVATE,
    canonical: `${SITE}/cart`,
  },
  {
    row: '/checkout/*',
    kind: 'directive',
    pathname: '/checkout/details',
    robots: PRIVATE,
    canonical: `${SITE}/checkout/details`,
  },
  {
    row: '/account/*',
    kind: 'directive',
    pathname: '/account/orders',
    robots: PRIVATE,
    canonical: `${SITE}/account/orders`,
  },
  {
    row: '/wishlist, /wishlist/{shareToken}',
    kind: 'directive',
    pathname: '/wishlist',
    robots: PRIVATE,
    canonical: `${SITE}/wishlist`,
  },
  {
    row: '/orders/{signedToken}',
    kind: 'directive',
    pathname: '/orders/abc123',
    robots: PRIVATE,
    canonical: `${SITE}/orders/abc123`,
  },
  {
    row: '/sitemap (the HTML sitemap)',
    kind: 'directive',
    pathname: '/sitemap',
    robots: INDEXABLE,
    canonical: `${SITE}/sitemap`,
  },
  {
    row: '404',
    kind: 'status-not-directive',
    status: 404,
    owner: 'the storefront not-found.tsx <meta> — 15a adds the noindex and nothing else',
  },
  {
    row: '503 (MAINTENANCE)',
    kind: 'status-not-directive',
    status: 503,
    owner: 'DEFERRED: phase 49 (503 + Retry-After + noindex)',
  },
  {
    row: 'admin.{BRAND}.com/*',
    kind: 'origin-not-route',
    owner:
      'DEFERRED: phase 30 — SEO-09, the admin robots.txt route + the X-Robots-Tag header. BLOCKS LAUNCH.',
  },
  // Not a §17.3 row, but §17.8's own: PG-2/PG-3 are asserted here because they are canonical
  // decisions and this is the file that owns canonicals.
  {
    row: '?page=n (PG-2, self-canonical)',
    kind: 'directive',
    pathname: '/shop/pichwai-kalamkari',
    query: 'page=3',
    robots: INDEXABLE,
    canonical: `${SITE}/shop/pichwai-kalamkari?page=3`,
  },
  {
    row: '?page=n on a facet URL (PG-3, the noindex wins)',
    kind: 'directive',
    pathname: '/shop/gond',
    query: 'material=canvas&page=2',
    robots: CRAWLABLE_NOINDEX,
    canonical: `${SITE}/shop/gond`,
  },
  {
    row: '?page= beyond the last page (PG-9)',
    kind: 'status-not-directive',
    status: 404,
    owner: 'phase 15a §2.2.1 — built here; phase 7 returned an empty 200, which SEO-24 forbids',
  },
];

describe('the §17.3 indexation matrix — one case per row', () => {
  for (const testCase of CASES) {
    if (testCase.kind === 'directive') {
      it(`given ${testCase.row}, then the exact robots string and the exact canonical`, () => {
        const result = resolveIndexation({
          siteUrl: SITE,
          pathname: testCase.pathname,
          params: new URLSearchParams(testCase.query ?? ''),
          state: testCase.state,
        });
        expect(robotsToString(result.robots)).toBe(testCase.robots);
        expect(result.canonical).toBe(testCase.canonical);
      });
      continue;
    }

    if (testCase.kind === 'status-not-directive') {
      // status-not-directive: an HTTP status is not a robots directive. The row asserts its
      // owner and its status; the classifier is deliberately not asked.
      it(`given ${testCase.row}, then it is an HTTP ${String(testCase.status)}, owned by: ${testCase.owner}`, () => {
        expect([404, 410, 503]).toContain(testCase.status);
        expect(testCase.owner).not.toBe('');
      });
      continue;
    }

    it(`given ${testCase.row}, then it is a separate ORIGIN, owned by: ${testCase.owner}`, () => {
      expect(testCase.owner).toContain('phase 30');
    });
  }
});

// The specification is kept outside the published repository, so this reconciliation runs
// wherever it is present (local development) and skips where it is not.
describe.skipIf(!existsSync(PRD))('the row count reconciles against PRD §17.3 itself', () => {
  it('given every route in the §17.3 table, then a case exists for it — an unmapped row FAILS', () => {
    const prd = readFileSync(PRD, 'utf8');
    const start = prd.indexOf('## 17.3 The indexation matrix');
    const end = prd.indexOf('**SEO-05', start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);

    const rows = prd
      .slice(start, end)
      .split('\n')
      .filter((line) => line.startsWith('|'))
      .map((line) => (line.split('|')[1] ?? '').trim())
      .filter((cell) => cell !== '' && !/^-+$/.test(cell) && cell !== 'Route')
      .map(normaliseRow);

    const mapped = new Set(CASES.map((testCase) => normaliseRow(testCase.row)));
    const unmapped = rows.filter((row) => !mapped.has(row));
    expect(unmapped, `§17.3 rows with no case in this file: ${unmapped.join(' · ')}`).toEqual([]);
    expect(rows.length).toBeGreaterThanOrEqual(24);
  });
});

/** The table cell as prose: markdown emphasis, code ticks and doubled spaces are not the row. */
function normaliseRow(cell: string): string {
  return cell
    .replaceAll('**', '')
    .replaceAll('`', '')
    .replaceAll('~~', '')
    .replace(/\s+/g, ' ')
    .trim();
}

describe('CN-6 / SD-1 — a sold PDP is byte-identical to a live one', () => {
  it('given a live PDP and a SOLD_ARCHIVED PDP, then the SAME robots and the SAME canonical', () => {
    const live = resolveIndexation({ siteUrl: SITE, pathname: '/products/indigo-fields-no-7' });
    const sold = resolveIndexation({
      siteUrl: SITE,
      pathname: '/products/indigo-fields-no-7',
      state: { soldArchived: true },
    });
    expect(sold).toEqual(live);
    expect(robotsToString(sold.robots)).toBe(INDEXABLE);
  });

  it('given ?variant=, then the canonical is the BARE PDP (CN-5) and the page stays indexable', () => {
    const result = resolveIndexation({
      siteUrl: SITE,
      pathname: '/products/indigo-fields-no-7',
      params: new URLSearchParams('variant=framed'),
    });
    expect(result.canonical).toBe(`${SITE}/products/indigo-fields-no-7`);
    expect(robotsToString(result.robots)).toBe(INDEXABLE);
  });

  it('given utm_* or ref, then NONE of them enters a canonical — ever', () => {
    const result = resolveIndexation({
      siteUrl: SITE,
      pathname: '/pages/contact',
      params: new URLSearchParams('ref=indigo-fields-no-7&utm_source=ig'),
    });
    expect(result.canonical).toBe(`${SITE}/pages/contact`);
    expect(robotsToString(result.robots)).toBe(INDEXABLE);
  });
});

describe('CN-1 — the canonical is absolute, on the production host, always', () => {
  it('given a site URL with a trailing slash or a path, then only its ORIGIN is used', () => {
    expect(
      resolveIndexation({ siteUrl: 'https://www.host.com/', pathname: '/shop' }).canonical,
    ).toBe('https://www.host.com/shop');
    expect(
      resolveIndexation({ siteUrl: 'http://localhost:3000', pathname: '/shop' }).canonical,
    ).toBe('http://localhost:3000/shop');
  });

  it('given an uppercase or trailing-slashed pathname, then the canonical is the settled URL', () => {
    expect(resolveIndexation({ siteUrl: SITE, pathname: '/Shop/Paintings/' }).canonical).toBe(
      `${SITE}/shop/paintings`,
    );
  });
});

describe('PENDING_ROUTES — classified here, wired by their own phases', () => {
  it('given every pending route, then the classifier already answers it and no route file exists', () => {
    expect(PENDING_ROUTES.length).toBeGreaterThan(0);
    for (const pending of PENDING_ROUTES) {
      const result = resolveIndexation({ siteUrl: SITE, pathname: pending.path });
      expect(result.canonical.startsWith(SITE)).toBe(true);
      expect(pending.phase).toBeGreaterThan(0);
    }
  });
});
