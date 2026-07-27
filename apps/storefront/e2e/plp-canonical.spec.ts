import { expect, test } from '@playwright/test';

/**
 * Phase 7D AC 1–6 — the CN-3 301 (real, one hop), the robots/canonical matrix, utm survival
 * and the no-self-redirect guarantee. The 301s are asserted on the RESPONSE STATUS with
 * `maxRedirects: 0`, never on the final rendered page.
 */

const ORIGIN = 'http://localhost:3000';

async function statusOf(page: import('@playwright/test').Page, path: string) {
  const response = await page.request.get(path, { maxRedirects: 0 });
  return { status: response.status(), location: response.headers()['location'] ?? null };
}

test('AC 3 — the 301 is real and one hop: params re-sorted alphabetically', async ({ page }) => {
  const first = await statusOf(
    page,
    '/shop/madhubani-mithila?size-class=large&colour-family=ochre',
  );
  expect(first.status).toBe(301); // not 307, not 308
  expect(first.location).not.toBeNull();
  expect(first.location).toContain('/shop/madhubani-mithila?colour-family=ochre&size-class=large');

  // Following the redirect yields a 200, never a second 3xx (SEO-02: no chains).
  const second = await statusOf(page, first.location ?? '');
  expect(second.status).toBe(200);
});

test('AC 3 — multi-valued facets sort their values too (CN-3)', async ({ page }) => {
  const first = await statusOf(page, '/shop?material=silk,canvas');
  expect(first.status).toBe(301);
  expect(first.location).toContain('/shop?material=canvas,silk');
  // Follow the Location BYTE-FAITHFULLY with the browser (APIRequestContext re-encodes the
  // comma to %2C, which is a DIFFERENT URL and legitimately 301s again): one hop, then 200.
  const response = await page.goto(first.location ?? '');
  expect(response?.status()).toBe(200);
  expect(response?.request().redirectedFrom()).toBeNull();
});

test('AC 3 — utm_source survives the 301 and appears in NO canonical', async ({ page }) => {
  // The pass-through arrives first, so the URL is non-canonical and must 301 —
  // with utm_source intact, trailing the sorted facet params.
  const first = await statusOf(page, '/shop/madhubani-mithila?utm_source=news&colour-family=ochre');
  expect(first.status).toBe(301);
  expect(first.location).toContain('/shop/madhubani-mithila?colour-family=ochre&utm_source=news');

  await page.goto(first.location ?? '');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, follow');
  const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
  expect(canonical).toBe(`${ORIGIN}/shop/madhubani-mithila`);
  expect(canonical).not.toContain('utm');
});

test('AC 4 — no self-redirect loop: an already-canonical URL returns 200', async ({ page }) => {
  for (const path of [
    '/shop',
    '/shop/madhubani-mithila',
    '/shop/madhubani-mithila?colour-family=ochre&size-class=large',
    '/shop?page=2',
    '/shop?sort=price-desc',
  ]) {
    expect((await statusOf(page, path)).status, path).toBe(200);
  }
});

test('AC 1 — a clean L2 PLP is self-canonical and indexable with large previews', async ({
  page,
}) => {
  await page.goto('/shop/gond/gond-birds-and-beasts');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    'content',
    'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    `${ORIGIN}/shop/gond/gond-birds-and-beasts`,
  );
});

test('AC 2 — a faceted URL is noindex, follow with the canonical pointing at the CLEAN Category URL', async ({
  page,
}) => {
  await page.goto('/shop/madhubani-mithila?colour-family=ochre&size-class=large');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, follow');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    `${ORIGIN}/shop/madhubani-mithila`,
  );
});

test('AC 5 — ?page=n is a distinct crawlable URL: index, follow and SELF-canonical, never page 1', async ({
  page,
}) => {
  // CORRECTED BY PHASE 15a §2.2.1: this test used '/shop/pichwai-kalamkari?page=3', a category
  // with ONE page of results — the empty 200 that PG-9/SEO-24 call a soft-404 and that 15a
  // turned into a 404. The rule it is really pinning (a REAL page n is self-canonical, never
  // page 1) is unchanged; it now runs against a page that exists.
  expect((await statusOf(page, '/shop?page=2')).status).toBe(200);
  await page.goto('/shop?page=2');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    'content',
    'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    `${ORIGIN}/shop?page=2`,
  );
});

test('AC 5 — page 1 never carries ?page=1: it 301s to the clean URL', async ({ page }) => {
  const first = await statusOf(page, '/shop/pichwai-kalamkari?page=1');
  expect(first.status).toBe(301);
  expect(first.location).not.toContain('page=1');
  expect((await statusOf(page, first.location ?? '')).status).toBe(200);
});

test('AC 5 — MALFORMED page numbers each return 200 (never a redirect that loses the notice)', async ({
  page,
}) => {
  // CORRECTED BY PHASE 15a §2.2.1: '9999' has moved from this list to the 404 assertion
  // below. A malformed value is not a request for page 9999 — 7d AC11's fuzz gate (a forged
  // query yields only 200 or 301) stands, and PG-9 is a separate, well-formed case.
  for (const forged of ['0', '-1', 'abc']) {
    expect((await statusOf(page, `/shop?page=${forged}`)).status, forged).toBe(200);
  }
});

test('PG-9 — a well-formed page past the last page is a 404, never an empty 200 (SEO-24)', async ({
  page,
}) => {
  expect((await statusOf(page, '/shop?page=9999')).status).toBe(404);
});

test('AC 6 — ?sort= is noindex, follow with the canonical pointing at the clean URL', async ({
  page,
}) => {
  await page.goto('/shop/madhubani-mithila?sort=price-desc');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, follow');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    `${ORIGIN}/shop/madhubani-mithila`,
  );
});

test('AC 12 — robots.txt Disallows no facet path (SEO-04): noindex does the work', async ({
  page,
}) => {
  const response = await page.request.get('/robots.txt');
  expect(response.status()).toBe(200);
  const body = await response.text();
  // The `User-agent: *` group ONLY. Phase 15a adds one group per BLOCKED AI crawler (CCBot,
  // Bytespider), each carrying its own `Disallow: /` — that is §17.4.2's policy, not a
  // site-wide block, and reading every group as one list would misread it as one.
  const disallows = (body.split('\n\n')[0] ?? '')
    .split('\n')
    .filter((line) => line.trim().toLowerCase().startsWith('disallow:'))
    .map((line) => line.split(':')[1]?.trim() ?? '');
  // §17.4.1 verbatim — and NOTHING shop-, facet- or asset-shaped.
  expect(disallows.sort()).toEqual(
    ['/cart', '/checkout', '/account', '/orders/', '/wishlist', '/search', '/api/'].sort(),
  );
  for (const path of disallows) {
    expect(path.startsWith('/shop'), path).toBe(false);
    expect(path.includes('_next'), path).toBe(false);
  }
});
