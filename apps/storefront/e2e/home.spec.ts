import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/**
 * Phase 13b §6 — `home.spec.ts`: the homepage invariants (PAGE-001, AC-HOME-02/03/04/07/13).
 *
 * The e2e environment runs on the honest UNCONFIGURED Sanity + Redis default (the repo's fixed
 * posture — see `sanity-down.spec.ts`), so there are no `HOME_MODULE` documents to render and the
 * cold homepage carries the shell + the JSON-LD + no editorial modules. This spec therefore
 * asserts the invariants that hold on EVERY homepage regardless of content, and gates the
 * module-shaped assertions on the modules actually being present — so it is honest cold and still
 * meaningful the moment a warm content store (a Redis pointed at by env + a home-module seed)
 * makes the bands render. The DOM-order / reorder / two-featured assertions the phase lists are
 * proven on the pure `orderHomeModules` in `tests/core/content/home-modules.test.ts` (the 13a
 * posture: unit-proven where the honest default cannot live-render). `AC-HOME-04`/NN-10: with
 * zero published reviews the testimonial module is absent and no substitute appears.
 */

async function assertNoSeriousAxeViolations(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const blocking = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious',
  );
  expect(
    blocking.map((violation) => `${violation.id}: ${violation.help}`),
    `axe found critical/serious violations on ${label}`,
  ).toEqual([]);
}

test('given /, when it renders, then it is 200 with the shell and never an error page', async ({
  page,
}) => {
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page.locator('header')).toBeVisible();
  await expect(page.locator('footer')).toBeVisible();
  const body = await page.content();
  for (const marker of ['Application error', 'Internal Server Error', 'at async']) {
    expect(body, `/ must never show "${marker}"`).not.toContain(marker);
  }
});

test('given /, then the JSON-LD is Organization + WebSite ONLY (no ItemList / AggregateRating / SearchAction)', async ({
  page,
}) => {
  await page.goto('/');
  const scripts = await page.locator('script[type="application/ld+json"]').allTextContents();
  expect(scripts.length).toBeGreaterThan(0);
  const graph = scripts.join('\n');
  expect(graph).toContain('"Organization"');
  expect(graph).toContain('"WebSite"');
  expect(graph).not.toContain('ItemList');
  expect(graph).not.toContain('AggregateRating');
  expect(graph).not.toContain('SearchAction');
});

test('given /, then there is NO add-to-cart affordance anywhere in the DOM (AC-HOME-03)', async ({
  page,
}) => {
  await page.goto('/');
  const html = (await page.content()).toLowerCase();
  expect(html).not.toContain('add to cart');
  expect(html).not.toContain('add to bag');
  await expect(page.locator('[data-testid="add-to-cart"]')).toHaveCount(0);
});

test('given /, then no testimonial or review substitute appears (AC-HOME-04 / NN-10)', async ({
  page,
}) => {
  await page.goto('/');
  // Whole-word only — `max-image-preview:large` (the required robots directive) legitimately
  // contains the substring "review" and must not count.
  const text = (await page.locator('main').innerText()).toLowerCase();
  expect(text).not.toMatch(/\btestimonial\b/);
  expect(text).not.toMatch(/\breview\b/);
});

test('given /, then at most one <h1> and no horizontal-scroll carousel', async ({ page }) => {
  await page.goto('/');
  // Exactly one <h1> when the HERO renders; zero on the cold editorial default — never two.
  expect(await page.locator('h1').count()).toBeLessThanOrEqual(1);
  // §1.2 / §2.2: there is no ProductRail on `/`. The horizontal-scroll rail class never appears.
  await expect(page.locator('.ui-product-rail')).toHaveCount(0);
});

test('given the HERO renders, then its <img> is fetchpriority=high with NO loading attribute (AC-HOME-04)', async ({
  page,
}) => {
  await page.goto('/');
  const hero = page.locator('.ui-home-hero__media');
  if ((await hero.count()) === 0) test.skip(true, 'no HERO module on the cold content default');
  await expect(hero).toHaveAttribute('fetchpriority', 'high');
  expect(await hero.getAttribute('loading')).toBeNull();
});

test('given prefers-reduced-motion, then nothing is left hidden and every module is readable (AC-HOME-07)', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  // Under reduced motion the reveal controller never arms; every module is fully visible.
  const modules = page.locator('.ui-home-module');
  const count = await modules.count();
  for (let i = 0; i < count; i += 1) {
    await expect(modules.nth(i)).toBeVisible();
    expect(await modules.nth(i).evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
  }
});

test('given JS is disabled, then / still renders the shell and every module is in the DOM', async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page.locator('header')).toBeVisible();
  await expect(page.locator('footer')).toBeVisible();
  // The reveal is a progressive enhancement: with JS off, no module is hidden.
  const modules = page.locator('.ui-home-module');
  const count = await modules.count();
  for (let i = 0; i < count; i += 1) {
    await expect(modules.nth(i)).toBeVisible();
  }
  await context.close();
});

test('given /, when axe runs, then zero critical/serious violations (AC-HOME-12)', async ({
  page,
}) => {
  await page.goto('/');
  await assertNoSeriousAxeViolations(page, '/');
});

/**
 * Phase 13c — the four editorial modules. The e2e environment is the honest UNCONFIGURED default
 * (cold Sanity + cold Redis), so the module bands do not live-render here; the assertions that
 * depend on a band being present are GATED on it (the 13b/hero posture with `test.skip`), and the
 * invariants that must hold on EVERY homepage — the three later-phase modules never appearing, and
 * axe across the breakpoints — run unconditionally. Warm rendering (three journal cards newest
 * first, the whole-tile category links, the maker/process bands) is proven end-to-end against a
 * warmed last-good cache in the builder's verification run and unit-proven in
 * `tests/core/content/journal-teaser.test.ts` (selection + date) and `home-modules.test.ts` (order).
 */

test('given /, then TESTIMONIALS, INSTAGRAM and NEWSLETTER render no DOM at all (AC 4)', async ({
  page,
}) => {
  await page.goto('/');
  for (const type of ['TESTIMONIALS', 'INSTAGRAM', 'NEWSLETTER']) {
    await expect(page.locator(`[data-home-module="${type}"]`)).toHaveCount(0);
  }
});

test('given the JOURNAL_TEASER band renders, then it shows at most three cards, each with a real date (AC 1)', async ({
  page,
}) => {
  await page.goto('/');
  const teaser = page.locator('[data-home-module="JOURNAL_TEASER"]');
  if ((await teaser.count()) === 0)
    test.skip(true, 'no JOURNAL_TEASER on the cold content default');
  const cards = teaser.locator('.ui-journal-card');
  const count = await cards.count();
  expect(count).toBeGreaterThan(0);
  expect(count).toBeLessThanOrEqual(3);
  // Every card carries a machine-readable published date — never "recently".
  for (let i = 0; i < count; i += 1) {
    await expect(cards.nth(i).locator('time[datetime]')).toHaveCount(1);
  }
});

test('given the CATEGORY_TILES band renders, then every tile is a whole-tile /shop link ≥ 24px (AC 2)', async ({
  page,
}) => {
  await page.goto('/');
  const tiles = page.locator('[data-home-module="CATEGORY_TILES"]');
  if ((await tiles.count()) === 0) test.skip(true, 'no CATEGORY_TILES on the cold content default');
  const links = tiles.locator('.ui-home-tiles__link');
  const count = await links.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i += 1) {
    const href = await links.nth(i).getAttribute('href');
    expect(href).toMatch(/^\/shop\/[a-z-]+$/);
    const box = await links.nth(i).boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(24);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
  }
});

for (const width of [390, 768, 1024, 1280, 1536]) {
  test(`given / at ${String(width)}px, then zero critical/serious axe violations (AC 9)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await assertNoSeriousAxeViolations(page, `/ @ ${String(width)}px`);
  });
}
