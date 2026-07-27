import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';

/**
 * Phase 15a AC 1 / AC 4 / AC 5 / AC 6 / AC 8 — the classifier, the 301 and robots.txt over
 * REAL HTTP (PRD §17.1 SEO-02, §17.2, §17.3, §17.4 SEO-08, §17.8 PG-8).
 *
 * The repo has no HTTP integration project in Vitest; Playwright is where this tree asserts
 * things over the wire, so §6's `tests/integration/seo/*` live here. The pure halves are unit
 * tests (`tests/core/seo/*`); these prove the wiring.
 */

const ORIGIN = 'http://localhost:3000';
const FIXTURE = fileURLToPath(new URL('../../../tests/fixtures/seo/robots.txt', import.meta.url));

async function statusOf(page: import('@playwright/test').Page, path: string) {
  const response = await page.request.get(path, { maxRedirects: 0 });
  return { status: response.status(), location: response.headers()['location'] ?? null };
}

test('AC 1 — /robots.txt is byte-identical to the committed fixture (SEO-08)', async ({ page }) => {
  const response = await page.request.get('/robots.txt');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('text/plain');

  const expected = readFileSync(FIXTURE, 'utf8').replaceAll(
    'https://www.example-brand.com',
    ORIGIN,
  );
  expect(await response.text()).toBe(expected);
});

test('AC 1 — robots.txt blocks nothing that must be crawlable (SEO-04/SEO-08)', async ({
  page,
}) => {
  const body = await (await page.request.get('/robots.txt')).text();
  const disallows = body.split('\n').filter((line) => line.startsWith('Disallow:'));
  for (const line of disallows) {
    expect(line).not.toMatch(/_next|\.css|\.js|colour-family|material|size-class/);
  }
  expect(body).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
  expect(body).toContain('User-agent: CCBot');
  expect(body).toContain('User-agent: Bytespider');
});

test('AC 4 — four violations at once produce EXACTLY ONE 301, to a settled URL', async ({
  page,
}) => {
  const first = await statusOf(page, '/Shop/Madhubani-Mithila/?page=1&junk=1&utm_source=ig');
  expect(first.status).toBe(301);
  expect(first.location).toBe('/shop/madhubani-mithila?utm_source=ig');

  const second = await statusOf(page, first.location ?? '');
  expect(second.status).toBe(200);
});

test('AC 4 — ?utm_source= alone is a 200 and canonicalises away', async ({ page }) => {
  expect((await statusOf(page, '/shop/madhubani-mithila?utm_source=ig')).status).toBe(200);
  await page.goto('/shop/madhubani-mithila?utm_source=ig');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    `${ORIGIN}/shop/madhubani-mithila`,
  );
});

test('AC 4 — ?currency= is stripped by one 301 and no cookie is set (phase 26 owns the switcher)', async ({
  page,
}) => {
  const first = await statusOf(page, '/shop?currency=USD');
  expect(first.status).toBe(301);
  expect(first.location).toBe('/shop');
  const response = await page.request.get('/shop?currency=USD', { maxRedirects: 0 });
  expect(response.headers()['set-cookie']).toBeUndefined();
});

test('AC 5 — a PDP is index, follow with a self-canonical, and ?variant= canonicalises away', async ({
  page,
}) => {
  await page.goto('/shop/madhubani-mithila');
  const href = await page.locator('.ui-product-card__link').first().getAttribute('href');
  expect(href).not.toBeNull();

  await page.goto(href ?? '');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    'content',
    'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${ORIGIN}${href}`);

  await page.goto(`${href ?? ''}?variant=framed`);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${ORIGIN}${href}`);
});

test('AC 5 — the-sold-archive Collection is noindex, follow (SD-7)', async ({ page }) => {
  await page.goto('/collections/the-sold-archive');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, follow');
});

test('AC 5 — /cart is 301-canonicalised and then 404s, because phase 17 has not built it', async ({
  page,
}) => {
  // The honest state, asserted rather than papered over: a route that does not exist must not
  // be stubbed to make a redirect prettier — a 200 stub is the soft-404 SEO-24 forbids.
  const first = await statusOf(page, '/CART/');
  expect(first.status).toBe(301);
  expect(first.location).toBe('/cart');
  expect((await statusOf(page, '/cart')).status).toBe(404);
});

test('AC 6 — the 404 page is noindex and really returns 404', async ({ page }) => {
  const response = await page.goto('/no-such-path-exists');
  expect(response?.status()).toBe(404);
  // Next emits its own bare `noindex` for an unmatched route AND the page's own directive; both
  // say noindex, which is the only thing that matters here.
  const directives = await page
    .locator('meta[name="robots"]')
    .evaluateAll((tags) => tags.map((tag) => tag.getAttribute('content')));
  expect(directives.length).toBeGreaterThan(0);
  for (const directive of directives) expect(directive).toContain('noindex');
});

test('AC 8 — the matcher excludes /_next/* : a static chunk is served, unredirected', async ({
  page,
}) => {
  await page.goto('/shop');
  const script = await page.locator('script[src^="/_next/"]').first().getAttribute('src');
  expect(script).not.toBeNull();
  const response = await page.request.get(script ?? '', { maxRedirects: 0 });
  expect(response.status()).toBe(200);
});
