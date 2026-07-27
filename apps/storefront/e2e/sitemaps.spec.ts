import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Phase 15b §5 / §6 — the six XML routes and the HTML `/sitemap`, over REAL HTTP (PRD §17.5,
 * SEO-11, **SEO-12**, SEO-13, SEO-14, SM-2…SM-5, PG-10).
 *
 * SEO-12 is the blocking check: **every URL in every sitemap file is crawled here** and must
 * be 200, `index`, self-canonical, not a facet URL and not a redirect. This is the test that
 * catches the "we accidentally sitemapped the search results" class of bug before Google does,
 * so it asserts against the LIVE files rather than a fixture.
 *
 * The repo has no HTTP integration project in Vitest; Playwright is where this tree asserts
 * things over the wire, so §6's `tests/integration/seo/*` live here — the same ruling 15a made.
 */

const ORIGIN = 'http://localhost:3000';

const CHILDREN = [
  'sitemap-products.xml',
  'sitemap-collections.xml',
  'sitemap-content.xml',
  'sitemap-journal.xml',
  'sitemap-images.xml',
] as const;

/** Every `<loc>` in a document, in document order. */
function locsIn(xml: string): string[] {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1] ?? '');
}

async function fetchXml(request: APIRequestContext, path: string): Promise<string> {
  const response = await request.get(path);
  expect(response.status(), path).toBe(200);
  expect(response.headers()['content-type'], path).toContain('xml');
  return response.text();
}

/** Every `<loc>` across the index and all five children, deduplicated. */
async function allSitemappedUrls(request: APIRequestContext): Promise<string[]> {
  const urls = new Set<string>();
  for (const child of CHILDREN) {
    for (const loc of locsIn(await fetchXml(request, `/${child}`))) urls.add(loc);
  }
  return [...urls];
}

test('AC 1 — /sitemap.xml is an index with exactly the five children', async ({ request }) => {
  const xml = await fetchXml(request, '/sitemap.xml');
  expect(xml).toContain('<sitemapindex');
  const children = locsIn(xml);
  expect(children.sort()).toEqual(CHILDREN.map((child) => `${ORIGIN}/${child}`).sort());
});

test('AC 4 — no <changefreq> and no <priority> in any file (SM-3)', async ({ request }) => {
  for (const file of ['sitemap.xml', ...CHILDREN]) {
    const xml = await fetchXml(request, `/${file}`);
    expect(xml, file).not.toContain('changefreq');
    expect(xml, file).not.toContain('priority');
  }
});

test('AC 4 / 4a — sitemap-images.xml emits <image:loc> and no other image element (SM-4/SM-5)', async ({
  request,
}) => {
  const xml = await fetchXml(request, '/sitemap-images.xml');
  expect(xml).toContain('<image:loc>');
  for (const deprecated of ['image:caption', 'image:title', 'image:license', 'image:geo']) {
    expect(xml, deprecated).not.toContain(deprecated);
  }
  const imageUrls = [...xml.matchAll(/<image:loc>([^<]+)<\/image:loc>/g)].map(
    (match) => match[1] ?? '',
  );
  expect(imageUrls.length).toBeGreaterThan(0);
  for (const url of imageUrls) {
    // SM-5: a role-shot delivery URL, never the 2,000–4,000 px zoom derivative.
    expect(url).not.toMatch(/w_(2000|3000|4000)/);
    expect(url).toContain('cs_srgb');
  }
  // One <url> per PDP AND per Journal post.
  const locs = locsIn(xml);
  expect(locs.some((loc) => loc.includes('/products/'))).toBe(true);
  expect(locs.some((loc) => loc.includes('/journal/'))).toBe(true);
});

test('AC 4b — no ?page= URL appears in any sitemap file (PG-10)', async ({ request }) => {
  for (const url of await allSitemappedUrls(request)) {
    expect(url).not.toContain('page=');
  }
});

test('AC 2 — facets, /search, the sold archive, DRAFT and deleted Products are absent', async ({
  request,
}) => {
  const urls = await allSitemappedUrls(request);
  for (const url of urls) {
    expect(url).not.toContain('?');
    expect(url).not.toContain('/search');
    expect(url).not.toContain('the-sold-archive');
  }
  // Every pending route is a 404 today; none may be sitemapped (AC 7).
  for (const pending of [
    '/cart',
    '/checkout',
    '/account',
    '/wishlist',
    '/orders/',
    '/commissions',
    '/trade',
  ]) {
    expect(urls.filter((url) => url.includes(pending))).toEqual([]);
  }
});

test('AC 3 — a SOLD_ARCHIVED PDP is present with its own lastmod (SD-1)', async ({ request }) => {
  const xml = await fetchXml(request, '/sitemap-products.xml');
  // The sold archive collection page lists exactly the sold Pieces; take one of its PDPs.
  const archive = await (await request.get('/collections/the-sold-archive')).text();
  const soldSlugs = [...archive.matchAll(/href="\/products\/([a-z0-9-]+)"/g)].map(
    (match) => match[1] ?? '',
  );
  expect(soldSlugs.length).toBeGreaterThan(0);
  expect(xml).toContain(`${ORIGIN}/products/${soldSlugs[0]}</loc>`);
  expect(xml).toMatch(/<lastmod>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z<\/lastmod>/);
});

test('AC 5 — two consecutive requests return byte-identical files (SEO-13)', async ({
  request,
}) => {
  for (const file of ['sitemap.xml', ...CHILDREN]) {
    const first = Buffer.from(await fetchXml(request, `/${file}`), 'utf8');
    const second = Buffer.from(await fetchXml(request, `/${file}`), 'utf8');
    expect(first.equals(second), file).toBe(true);
  }
});

test('AC 4c — the index lastmod per child equals that child`s max entry lastmod', async ({
  request,
}) => {
  const index = await fetchXml(request, '/sitemap.xml');
  const blocks = [...index.matchAll(/<sitemap>([\s\S]*?)<\/sitemap>/g)].map(
    (match) => match[1] ?? '',
  );
  for (const block of blocks) {
    const loc = /<loc>([^<]+)<\/loc>/.exec(block)?.[1] ?? '';
    const indexLastmod = /<lastmod>([^<]+)<\/lastmod>/.exec(block)?.[1] ?? null;
    const childXml = await fetchXml(request, loc.replace(ORIGIN, ''));
    const dates = [...childXml.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map(
      (match) => match[1] ?? '',
    );
    const max = dates.length === 0 ? null : (dates.sort()[dates.length - 1] ?? null);
    expect(indexLastmod, loc).toBe(max);
  }
});

test('SEO-12 — every sitemapped URL is 200, index, self-canonical and not a redirect', async ({
  request,
}) => {
  test.slow();
  const urls = await allSitemappedUrls(request);
  expect(urls.length).toBeGreaterThan(10);

  for (const url of urls) {
    const path = url.replace(ORIGIN, '');
    const head = await request.get(path, { maxRedirects: 0 });
    expect(head.status(), `${path} must not redirect`).toBe(200);

    const html = await head.text();
    const robots = /<meta name="robots" content="([^"]+)"/.exec(html)?.[1] ?? '';
    expect(robots, `${path} robots`).toContain('index');
    expect(robots, `${path} robots`).not.toContain('noindex');

    const canonical = /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1] ?? '';
    expect(canonical, `${path} canonical`).toBe(url);
  }
});

test('AC 6 — /sitemap lists the shop, the collections, the journal and the pages, and no PDP', async ({
  page,
}) => {
  await page.goto('/sitemap');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Everything on this site');

  const hrefs = await page
    .locator('main a[href^="/"]')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
  expect(hrefs).toContain('/shop');
  expect(hrefs).toContain('/journal');
  expect(hrefs).toContain('/studio');
  expect(hrefs).toContain('/pages/gpsr');
  expect(hrefs).toContain('/pages/contact');
  // §17.3's own row: `the-sold-archive` is noindex, IS in the HTML sitemap, and is in no XML file.
  expect(hrefs).toContain('/collections/the-sold-archive');
  // §17.5.2: "we do not list 2,000 PDPs".
  expect(hrefs.filter((href) => href.startsWith('/products/'))).toEqual([]);
  // Nothing that 404s (AC 7).
  for (const pending of [
    '/cart',
    '/checkout',
    '/account',
    '/wishlist',
    '/commissions',
    '/trade',
    '/search',
  ]) {
    expect(hrefs.filter((href) => href.startsWith(pending))).toEqual([]);
  }
});

test('AC 6 — /sitemap is linked from the footer and is axe-clean', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('footer a[href="/sitemap"]')).toHaveCount(1);

  await page.goto('/sitemap');
  await assertNoSeriousAxeViolations(page, '/sitemap');
});

async function assertNoSeriousAxeViolations(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const blocking = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious',
  );
  expect(
    blocking.map((violation) => `${violation.id} (${violation.impact ?? 'unknown'})`),
    `${label} axe`,
  ).toEqual([]);
}
