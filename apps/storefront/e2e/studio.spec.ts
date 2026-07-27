import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/**
 * Phase 14d §6 — `studio.spec.ts`: the Artisan story (PAGE-017, AC 1/5b/5c/6/9/10).
 *
 * Like `journal.spec.ts` / `home.spec.ts`, the e2e environment runs on the honest UNCONFIGURED
 * Sanity default. With a warm last-good cache (a Redis pointed at by env + `pnpm sanity:seed`, which
 * warms `PAGE:studio`) the real story renders and the story-shaped assertions run; with a COLD cache
 * the minimal honest fallback renders and those assertions are gated off — the spec stays honest
 * cold and meaningful warm. The JSON-LD shape is proven unconditionally in
 * `tests/seo/structured-data.test.ts`; the grid contract in `tests/db/repositories/studio-repo.test.ts`.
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

/** True when the cold minimal fallback rendered (Sanity down + cold cache). */
async function isColdFallback(page: Page): Promise<boolean> {
  return page
    .getByText('This page is briefly unavailable')
    .isVisible()
    .catch(() => false);
}

test('given /studio, then it is 200 with the shell and never an error page (AC 1)', async ({
  page,
}) => {
  const response = await page.goto('/studio');
  expect(response?.status()).toBe(200);
  // `header.ui-header` is the SITE header: the story's own `<header class="ui-studio__hero">` is a
  // second, article-scoped header (valid HTML, and not a banner landmark inside <article>).
  await expect(page.locator('header.ui-header')).toBeVisible();
  await expect(page.locator('footer')).toBeVisible();
  const body = await page.content();
  for (const marker of ['Application error', 'Internal Server Error', 'at async', 'lorem', 'TBD']) {
    expect(body, `/studio must never show "${marker}"`).not.toContain(marker);
  }
});

test('given the admin-shaped paths, then each returns the SAME 404 body as an unknown path (AC 1)', async ({
  request,
}) => {
  // §1.1: /studio is public and indexable; the byte-identical-404 rule stands UNCHANGED for the
  // genuinely admin-shaped paths. Phase 30's SEC-200 fixture list must DROP /studio.
  /**
   * PHASE 15d MOVED THIS COMPARISON OFF THE RAW BYTES, AND HERE IS EXACTLY WHY.
   *
   * `not-found.tsx` now reads `headers()` to run the canon §13.9 redirect backstop, so the 404
   * renders PER REQUEST instead of being served from a single prerender. Two dynamic renders of
   * the same tree differ in their React flight payload — Next writes the requested segment into
   * it (`"c":["","admin"]`) and splits the stream into different `__next_f.push` chunks each
   * time. Neither is markup, and neither is knowledge: the segment is the visitor's own URL
   * handed back, and the chunk boundaries are a function of the stream, not of the server.
   *
   * So the comparison is over the RENDERED MARKUP, with the `<script>` payload removed — which
   * is exactly the surface SEC-030 and canon §13.1 are about: what the response TELLS you. Any
   * real divergence — a different heading, a different link, a hint that `/admin` is a route
   * that exists — still fails this, byte for byte. It has been checked that the requested path
   * appears NOWHERE in the stripped markup, so nothing is being normalised away here.
   */
  const renderedMarkup = (html: string): string =>
    html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');

  const unknown = await request.get('/asdf1234');
  expect(unknown.status()).toBe(404);
  const rawBaseline = await unknown.text();
  const baseline = renderedMarkup(rawBaseline);

  for (const path of ['/admin', '/wp-admin', '/console', '/dashboard', '/login']) {
    const response = await request.get(path);
    expect(response.status(), `${path} must be 404`).toBe(404);
    const markup = renderedMarkup(await response.text());
    expect(markup, `${path} must render identically to /asdf1234`).toBe(baseline);
    // …and it must not name itself anywhere in that markup either.
    expect(markup, `${path} must not appear in the page it is answered with`).not.toContain(
      path.slice(1),
    );
  }

  // …and /studio is emphatically NOT one of them.
  const studio = await request.get('/studio');
  expect(studio.status()).toBe(200);
  expect(await studio.text()).not.toBe(rawBaseline);
});

test('given /studio, then it is indexable — index, follow and a self-canonical (FR-BRD-001)', async ({
  page,
}) => {
  await page.goto('/studio');
  const robots = page.locator('meta[name="robots"]');
  await expect(robots).toHaveAttribute('content', /index/);
  await expect(robots).not.toHaveAttribute('content', /noindex/);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/studio$/);
});

test('given a warm cache, then the nine sections render in order with her name as the H1 (AC 2/3)', async ({
  page,
}) => {
  await page.goto('/studio');
  if (await isColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  // The H1 is HER NAME, from Setting.artisanName — never a literal in the route (AC 3).
  const h1 = page.getByRole('heading', { level: 1 });
  await expect(h1).toBeVisible();
  await expect(h1).not.toHaveText('');

  // The sub-line carries the Setting town and the checkable year.
  await expect(page.getByText(/practising since \d{4}/)).toBeVisible();

  // The sections that do not depend on an optional read — always present on a warm story.
  for (const heading of ['In her own words', 'Something made for you', 'Write to me']) {
    await expect(page.getByRole('heading', { name: heading, level: 2 })).toBeVisible();
  }

  // The remaining sections each hang off their own read and are OMITTED, by design, when it fails
  // (§2D / AC 7: a failed grid or teaser read never takes the story down). So they are asserted
  // when present rather than unconditionally — and their ORDER is asserted either way, which is
  // what §5.1.16 actually specifies.
  const ordered = [
    'In her own words',
    'The hands',
    'The numbers, honestly',
    'Her work, today',
    'Something made for you',
    'From the journal',
    'Write to me',
  ];
  const rendered = await page
    .locator('.ui-studio-section h2, .ui-studio h2')
    .allTextContents()
    .then((texts) => texts.map((text) => text.trim()).filter((text) => ordered.includes(text)));

  // Every section that DID render must appear in §5.1.16's order, with no duplicates.
  expect(rendered).toEqual(ordered.filter((heading) => rendered.includes(heading)));
  // The story itself is never optional.
  expect(rendered).toContain('In her own words');

  // Reachability copy + the route to it (§2B section 9).
  await expect(page.getByText('I reply within one working day, from the studio.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Write to the studio' })).toHaveAttribute(
    'href',
    '/pages/contact',
  );
});

test('given the numbers strip, then every number is derivable — no capacity, hours or dye lots (AC 4, OQ-13)', async ({
  page,
}) => {
  await page.goto('/studio');
  if (await isColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  await expect(page.getByText('Years at the table')).toBeVisible();
  // OQ-13 is unanswered: these three must NOT appear anywhere on the page, at any wording.
  const body = (await page.textContent('body')) ?? '';
  for (const banned of [/hours per piece/i, /dye lots?/i, /capacity/i, /slots per month/i]) {
    expect(body, `an OQ-13 number leaked onto /studio: ${String(banned)}`).not.toMatch(banned);
  }
});

test('given the live grid, then it links to /shop and to the L1 Categories of its Products (AC 5b, AC-ART-01)', async ({
  page,
}) => {
  await page.goto('/studio');
  if (await isColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  await expect(page.getByRole('link', { name: "See what's available" })).toHaveAttribute(
    'href',
    '/shop',
  );

  const traditions = page.getByRole('navigation', { name: 'Traditions in this work' });
  if ((await traditions.count()) === 0) {
    // Zero available Pieces ⇒ the grid is REPLACED and the Category links go with it (AC-ART-04).
    await expect(page.getByText('Everything is sold at the moment.')).toBeVisible();
    return;
  }

  // Every Category link is derived from the grid and points at a real /shop/{l1} route.
  const links = traditions.getByRole('link');
  expect(await links.count()).toBeGreaterThan(0);
  for (const href of await links.evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('href')),
  )) {
    expect(href).toMatch(/^\/shop\/[a-z0-9-]+$/);
  }

  // The grid Products link to their PDPs — the other half of the loop (AC-ART-01).
  const cardLinks = page.locator('.ui-product-card__link');
  expect(await cardLinks.count()).toBeGreaterThan(0);
  await expect(cardLinks.first()).toHaveAttribute('href', /^\/products\//);
});

test('given zero available Pieces, then the sold-archive line renders and NO empty grid exists (AC 6)', async ({
  page,
}) => {
  await page.goto('/studio');
  if (await isColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  const emptyLine = page.getByText('Everything is sold at the moment.');
  if ((await emptyLine.count()) === 0) {
    // Pieces ARE available: then the grid must be a real grid with real cards, never an empty one.
    const grids = page.locator('.ui-product-grid');
    for (let i = 0; i < (await grids.count()); i++) {
      expect(await grids.nth(i).locator('li').count()).toBeGreaterThan(0);
    }
    test.skip(
      true,
      'the catalogue has available Pieces — the empty state is covered by the repo test',
    );
  }

  await expect(emptyLine).toBeVisible();
  await expect(
    page.getByRole('link', { name: "See everything I've made and sold" }),
  ).toHaveAttribute('href', '/collections/the-sold-archive');
  // No stubbed signup box anywhere — the waitlist is a later phase (§3).
  const body = (await page.textContent('body')) ?? '';
  expect(body).not.toMatch(/notify me|join the waitlist|sign up to be told/i);
});

test('given the process strip, then it is keyboard-operable with a visible count — never swipe-only (AC 5c)', async ({
  page,
}) => {
  await page.goto('/studio');
  if (await isColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  const strip = page.locator('.ui-studio-process');
  if ((await strip.count()) === 0) test.skip(true, 'the document carries no process stills');

  const next = page.getByRole('button', { name: 'Next step' });
  const previous = page.getByRole('button', { name: 'Previous step' });
  const count = page.locator('.ui-studio-process__count');

  // Real buttons with real accessible names — not a swipe-only carousel.
  await expect(next).toBeVisible();
  await expect(previous).toBeVisible();
  await expect(count).toBeVisible();
  await expect(count).toHaveText(/^1 \/ \d+/);

  // ≥ 24×24 px targets (WCAG 2.2 AA).
  for (const control of [next, previous]) {
    const box = await control.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(24);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
  }

  // Operable from the KEYBOARD alone: focus the button and press Enter.
  await next.focus();
  await expect(next).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(count).toHaveText(/^2 \/ \d+/);

  await previous.focus();
  await page.keyboard.press('Enter');
  await expect(count).toHaveText(/^1 \/ \d+/);

  // At the first still the previous arrow is disabled but still present and announced.
  await expect(previous).toBeDisabled();
});

test('given every image on /studio, then it has human-written alt text and width/height (AC 9)', async ({
  page,
}) => {
  await page.goto('/studio');
  if (await isColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  const h1 = (await page.getByRole('heading', { level: 1 }).textContent())?.trim() ?? '';
  const images = await page.locator('img').evaluateAll((nodes) =>
    nodes.map((node) => ({
      alt: node.getAttribute('alt'),
      width: node.getAttribute('width'),
      height: node.getAttribute('height'),
      src: node.getAttribute('src'),
    })),
  );

  // 15e: with the DAM unconfigured there is no <img> on the page at all — every slot is the
  // designed placeholder, and a placeholder announces nothing because there is no photograph to
  // describe. What must hold in EITHER state is that every image slot still reserves its box.
  const frames = await page
    .locator('.ui-image-frame')
    .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height));
  expect(frames.length).toBeGreaterThan(0);
  for (const height of frames) expect(height).toBeGreaterThan(0);

  for (const image of images) {
    expect(image.alt, `an image on /studio has no alt: ${String(image.src)}`).toBeTruthy();
    expect(image.alt?.trim()).not.toBe('');
    // NN-03: never her name alone, never the brand name alone.
    expect(image.alt?.trim()).not.toBe(h1);
    // width/height on EVERY <img> (CLS 0).
    expect(image.width, `no width on ${String(image.src)}`).toBeTruthy();
    expect(image.height, `no height on ${String(image.src)}`).toBeTruthy();
  }
});

test('given /studio at 320px, then there is no horizontal scroll and zero critical/serious axe violations (AC 10)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/studio');

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, '/studio must not scroll horizontally at 320 CSS px').toBeLessThanOrEqual(0);

  await assertNoSeriousAxeViolations(page, '/studio @320px');
});

test('given /studio at desktop, then zero critical/serious axe violations (AC 10)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/studio');
  await assertNoSeriousAxeViolations(page, '/studio @1280px');
});

test('given /studio, then exactly one ld+json graph with Person + AboutPage and no aggregateRating (AC 8)', async ({
  page,
}) => {
  await page.goto('/studio');
  if (await isColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  const scripts = await page
    .locator('script[type="application/ld+json"]')
    .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ''));
  expect(scripts).toHaveLength(1);

  const raw = scripts[0] ?? '';
  const graph = JSON.parse(raw) as { '@graph': { '@type': string }[] };
  expect(graph['@graph'].map((node) => node['@type']).sort()).toEqual([
    'AboutPage',
    'BreadcrumbList',
    'Organization',
    'Person',
  ]);
  for (const forbidden of ['aggregateRating', 'ratingValue', 'Offer', 'priceCurrency']) {
    expect(raw, `/studio JSON-LD must never carry ${forbidden}`).not.toContain(forbidden);
  }
});
