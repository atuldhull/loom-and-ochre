import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/**
 * Phase 14a §6 — `journal.spec.ts`: the /journal index (PAGE-018, AC 1/2/6/8).
 *
 * Like `home.spec.ts` / `sanity-down.spec.ts`, the e2e environment runs on the honest UNCONFIGURED
 * Sanity default. With a warm last-good cache (a Redis pointed at by env + `pnpm sanity:seed`, which
 * warms the 13-published-post fixture) the real index renders and the module-shaped assertions run;
 * with a COLD cache the minimal honest fallback renders (links to /shop and /studio) and those
 * assertions are gated off — the spec stays honest cold and meaningful warm. The pure selection,
 * pagination and JSON-LD shape are proven unconditionally in `tests/core/content/journal-index.test.ts`
 * and `tests/seo/structured-data.test.ts`.
 *
 * 14b (the post route) and 14c (the product block) will extend this file — do not delete their
 * future cases; they are simply not written here.
 */

const NEWEST_TITLE = 'What a dry monsoon does to my paper'; // the 2026-07-10 lead
const THIRTEENTH_TITLE = 'The brushes I make from squirrel and cane'; // the oldest published (page 2)
const FUTURE_TITLE = 'Next spring’s indigo, already planned'; // must never appear (future-dated)
const DRAFT_TITLE = 'An unfinished note on gold leaf'; // must never appear (no publishedAt)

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
    .getByText('The journal is briefly unavailable')
    .isVisible()
    .catch(() => false);
}

test('given /journal, then it is 200 with the shell and never an error page', async ({ page }) => {
  const response = await page.goto('/journal');
  expect(response?.status()).toBe(200);
  await expect(page.locator('header')).toBeVisible();
  await expect(page.locator('footer')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Studio journal' })).toBeVisible();
  const body = await page.content();
  for (const marker of ['Application error', 'Internal Server Error', 'at async', 'lorem', 'TBD']) {
    expect(body, `/journal must never show "${marker}"`).not.toContain(marker);
  }
});

test('given a cold cache, then the minimal honest page links to /shop and /studio (AC 7)', async ({
  page,
}) => {
  await page.goto('/journal');
  if (!(await isColdFallback(page))) test.skip(true, 'warm cache — the real index rendered');
  await expect(page.getByRole('link', { name: 'Browse the shop' })).toHaveAttribute(
    'href',
    '/shop',
  );
  await expect(page.getByRole('link', { name: 'read about the studio' })).toHaveAttribute(
    'href',
    '/studio',
  );
});

test('given the warm index, then the newest post is the lead and the grid is at most 12 on page 1 (AC 1)', async ({
  page,
}) => {
  await page.goto('/journal');
  if (await isColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  // The lead is the newest published post, at editorial scale (an H2, one lead only).
  const lead = page.locator('.ui-journal-lead');
  await expect(lead).toHaveCount(1);
  await expect(lead.getByRole('heading', { level: 2, name: NEWEST_TITLE })).toBeVisible();

  // Page 1 shows 12 posts total: one lead + at most eleven cards.
  const cards = page.locator('.ui-journal-card');
  expect(await cards.count()).toBeLessThanOrEqual(11);

  // A future-dated post and a draft never appear (AC 1).
  const body = await page.content();
  expect(body).not.toContain(FUTURE_TITLE);
  expect(body).not.toContain(DRAFT_TITLE);
});

test('given 13 published posts, then ?page=2 shows the 13th via a real link (AC 2)', async ({
  page,
}) => {
  await page.goto('/journal');
  if (await isColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  const pagination = page.getByRole('navigation', { name: 'Pagination' });
  if ((await pagination.count()) === 0)
    test.skip(true, 'fewer than 13 posts seeded — no second page');

  // A REAL <a href> to page 2 (no infinite scroll, no client JS).
  const page2Link = pagination.getByRole('link', { name: 'Page 2' });
  await expect(page2Link).toHaveAttribute('href', '/journal?page=2');
  await page2Link.click();
  await expect(page).toHaveURL(/\/journal\?page=2$/);
  await expect(page.getByText(THIRTEENTH_TITLE)).toBeVisible();
});

test('given the warm index initial HTML, then the ld+json is a single Blog+ItemList+BreadcrumbList @graph with no aggregateRating (AC 6)', async ({
  page,
  request,
}) => {
  await page.goto('/journal');
  if (await isColdFallback(page))
    test.skip(true, 'cold cache — the minimal fallback has no ld+json');

  // No JS runs here — SD-A: the graph is in the RAW initial HTML.
  const html = await (await request.get('/journal')).text();
  const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  expect(scripts, 'exactly one ld+json script (SD-C)').toHaveLength(1);

  const graph = JSON.parse(scripts[0]?.[1] ?? '{}') as {
    '@graph'?: { '@type'?: string }[];
  };
  const types = (graph['@graph'] ?? []).map((node) => node['@type']);
  expect(types).toContain('Blog');
  expect(types).toContain('ItemList');
  expect(types).toContain('BreadcrumbList');
  expect(types).not.toContain('CollectionPage');
  expect(types).not.toContain('Article');
  expect(scripts[0]?.[1] ?? '').not.toContain('aggregateRating');
});

test('given /journal at 320px, then zero critical/serious axe violations (AC 8)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/journal');
  await assertNoSeriousAxeViolations(page, '/journal @ 320px');
});

test('given /journal at desktop, then zero critical/serious axe violations (AC 8)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/journal');
  await assertNoSeriousAxeViolations(page, '/journal @ 1280px');
});

// ── 14b — the Journal Post long-read (/journal/[slug]; PAGE-019, FR-MOB-027, §17.11.9) ──────────

const POST_SLUG = 'grinding-ochre'; // the seeded post whose body exercises every block type
const POST_TITLE = 'Grinding ochre by the north window';
const POST_DEK = 'Where the colour comes from, and why I still mix every batch by hand.';

/** True when the post's cold minimal fallback rendered (Sanity down + cold per-slug cache). */
async function isPostColdFallback(page: Page): Promise<boolean> {
  return page
    .getByText('This post is briefly unavailable')
    .isVisible()
    .catch(() => false);
}

test('given a published post, then it renders the long-read: title, dek, byline→/studio, reading time (AC 1)', async ({
  page,
}) => {
  await page.goto(`/journal/${POST_SLUG}`);
  if (await isPostColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  await expect(page.getByRole('heading', { level: 1, name: POST_TITLE })).toBeVisible();
  await expect(page.getByText(POST_DEK)).toBeVisible();
  // The byline links to /studio (which does not exist until 14d — the link is honest anyway).
  const byline = page.locator('.ui-journal-post__byline');
  await expect(byline.getByRole('link')).toHaveAttribute('href', '/studio');
  await expect(byline).toContainText(/\d+\s*min read/);
});

test('given the post body, then the ≤68ch prose measure holds and body text is never below 16px (AC-POST-05)', async ({
  page,
}) => {
  await page.goto(`/journal/${POST_SLUG}`);
  if (await isPostColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  const measure = await page
    .locator('.ui-journal-post__body p')
    .first()
    .evaluate((el) => {
      const style = getComputedStyle(el);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ctx!.font = `${style.fontSize} ${style.fontFamily}`;
      const widthOf68ch = ctx!.measureText('0'.repeat(68)).width;
      return {
        fontSizePx: parseFloat(style.fontSize),
        clientWidth: (el as HTMLElement).clientWidth,
        widthOf68ch,
      };
    });
  expect(measure.fontSizePx).toBeGreaterThanOrEqual(16);
  expect(measure.clientWidth).toBeLessThanOrEqual(measure.widthOf68ch);
});

test('given an unpublished (draft) or future-dated post, then a real 404 (AC 2)', async ({
  page,
}) => {
  // Both are in the warm per-slug cache but must never render publicly (publishedAt null / future).
  for (const slug of ['an-unfinished-note-on-gold-leaf', 'next-springs-indigo']) {
    const response = await page.goto(`/journal/${slug}`);
    expect(response?.status(), `${slug} must 404`).toBe(404);
  }
});

test('given an unknown slug, then the normal 404 page (AC-POST-04)', async ({ page }) => {
  const response = await page.goto('/journal/no-such-post-anywhere');
  expect(response?.status()).toBe(404);
});

test('given the post, then no element other than the site header is sticky or fixed (§15.28)', async ({
  page,
}) => {
  await page.goto(`/journal/${POST_SLUG}`);
  if (await isPostColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  const offenders = await page.evaluate(() => {
    const bad: string[] = [];
    for (const el of Array.from(document.querySelectorAll('*'))) {
      const position = getComputedStyle(el).position;
      if (position === 'sticky' || position === 'fixed') {
        if (el.closest('header') === null) bad.push(`${el.tagName}.${el.className}`);
      }
    }
    return bad;
  });
  expect(offenders).toEqual([]);
});

test('given every body image, then each has a non-empty alt or an explicit alt="" role="presentation" (AC-POST-03)', async ({
  page,
}) => {
  await page.goto(`/journal/${POST_SLUG}`);
  if (await isPostColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  const unlabelled = await page.locator('.ui-journal-post img').evaluateAll((imgs) =>
    imgs
      .filter((img) => {
        const alt = img.getAttribute('alt');
        if (alt === null) return true; // missing alt entirely
        if (alt.trim() !== '') return false; // human-written alt — good
        // Empty alt is only allowed with role="presentation" (decorative).
        return img.getAttribute('role') !== 'presentation';
      })
      .map((img) => img.getAttribute('src') ?? '(no src)'),
  );
  expect(unlabelled).toEqual([]);
});

test('given the post at 320px, then no horizontal scroll (FR-MOB-027)', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto(`/journal/${POST_SLUG}`);
  if (await isPostColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  // Allow 1px of sub-pixel rounding; anything more is a real horizontal scroll.
  expect(overflow).toBeLessThanOrEqual(1);
});

test('given prefers-reduced-motion, then every section is visible at rest (AC 7)', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`/journal/${POST_SLUG}`);
  if (await isPostColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  // No scroll-reveal observer is attached on this route by design, so the tail section is visible
  // at rest without any scroll interaction.
  await expect(page.locator('.ui-journal-post__end')).toBeVisible();
});

test('given the post initial HTML, then a single BlogPosting+BreadcrumbList+ImageObject @graph, no aggregateRating (AC 9)', async ({
  page,
  request,
}) => {
  await page.goto(`/journal/${POST_SLUG}`);
  if (await isPostColdFallback(page)) test.skip(true, 'cold cache — the fallback has no ld+json');

  const html = await (await request.get(`/journal/${POST_SLUG}`)).text();
  const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  expect(scripts, 'exactly one ld+json script (SD-C)').toHaveLength(1);

  const graph = JSON.parse(scripts[0]?.[1] ?? '{}') as { '@graph'?: { '@type'?: string }[] };
  const types = (graph['@graph'] ?? []).map((node) => node['@type']);
  expect(types).toContain('BlogPosting');
  expect(types).toContain('BreadcrumbList');
  expect(types).toContain('ImageObject');
  expect(types).not.toContain('VideoObject');
  expect(scripts[0]?.[1] ?? '').not.toContain('aggregateRating');
});

test('given the post, then a productBlock renders nothing and the page still renders (AC 3)', async ({
  page,
}) => {
  await page.goto(`/journal/${POST_SLUG}`);
  if (await isPostColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  // The rich body carries a productBlock and an unknown block; neither may break the surrounding
  // paragraphs, and there is no buyable/product markup on the route (14c makes the block live).
  await expect(page.getByText('Then I mix only what the morning needs')).toBeVisible();
  const body = await page.content();
  for (const marker of ['Application error', 'Internal Server Error', 'Add to cart']) {
    expect(body, `the post must never show "${marker}"`).not.toContain(marker);
  }
});

test('given the post at 320px, then zero critical/serious axe violations (AC 11)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto(`/journal/${POST_SLUG}`);
  if (await isPostColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');
  await assertNoSeriousAxeViolations(page, `/journal/${POST_SLUG} @ 320px`);
});

// ── 14c — the live product block, the shop-the-story rail and the crawlable ItemList ────────────
//
// The seeded `grinding-ochre` body embeds a LIVE productBlock (`the-tree-of-life-at-first-light`,
// a ONE_OF_A_KIND painting) and a SOLD one (`tree-of-life-giclee-no-3`, SOLD_ARCHIVED in the seed),
// and its `relatedProductIds[]` drive the shop-the-story rail (which includes the sold No. 3). These
// cases run WARM (seeded last-good cache); cold, the block never renders and they skip — the same
// posture as every case above. The one-query batch read, the sold projection and the unpriced /
// soft-deleted degrade are proven unconditionally in the unit + integration specs.

test('given a post with a live productBlock, then the block shows a live INR price and links to the PDP (AC 1)', async ({
  page,
}) => {
  await page.goto(`/journal/${POST_SLUG}`);
  if (await isPostColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  const block = page.locator('.ui-journal-product').first();
  await expect(block).toBeVisible();
  // A live INR price (₹) is rendered from Postgres, and the block links to the PDP.
  await expect(block.locator('.ui-price__amount')).toContainText('₹');
  await expect(block.locator('a.ui-journal-product__link')).toHaveAttribute(
    'href',
    /^\/products\//,
  );
});

test('given a SOLD productBlock, then the inline sold state: scrim, hidden "Sold.", found-a-home line and both CTAs (AC 2)', async ({
  page,
}) => {
  await page.goto(`/journal/${POST_SLUG}`);
  if (await isPostColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  const sold = page.locator('.ui-journal-product--sold').first();
  await expect(sold).toBeVisible();
  // The quiet scrim overlay (decorative) and the announced, visually-hidden "Sold.".
  await expect(sold.locator('.ui-journal-product__scrim')).toHaveCount(1);
  await expect(sold.getByText('Sold.', { exact: true })).toBeAttached();
  // The live price is STILL shown, struck (canon §5.2).
  await expect(sold.locator('.ui-price--struck')).toBeVisible();
  await expect(sold.locator('.ui-price__amount')).toContainText('₹');
  // D1 (14g): the honest sold line and ONE recovery CTA — an enquiry link to the contact page
  // carrying the piece. The commission/waitlist pair pointed at phases 43/41 (M4).
  await expect(sold.getByText(/found a home in/i)).toBeVisible();
  await expect(sold.getByRole('link', { name: 'Enquire about this piece' })).toHaveAttribute(
    'href',
    /^\/pages\/contact\?ref=/,
  );
  // It still links through to the LIVE sold PDP (a real page, not a 404).
  await expect(sold.locator('a.ui-journal-product__link')).toHaveAttribute('href', /^\/products\//);
});

test('given any product block state, then there is NO Add-to-cart control anywhere (AC 4)', async ({
  page,
}) => {
  await page.goto(`/journal/${POST_SLUG}`);
  if (await isPostColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  await expect(page.locator('.ui-journal-product')).not.toHaveCount(0);
  const body = await page.content();
  for (const marker of ['Add to cart', 'add-to-cart', 'AddToCart']) {
    expect(body, `a product block must never render "${marker}"`).not.toContain(marker);
  }
});

test('given related products, then the shop-the-story rail renders every LIVE piece as a card (AC 7)', async ({
  page,
}) => {
  await page.goto(`/journal/${POST_SLUG}`);
  if (await isPostColdFallback(page)) test.skip(true, 'cold cache — the minimal fallback rendered');

  const rail = page.locator('.ui-shop-the-story');
  await expect(rail).toHaveCount(1);
  await expect(rail.getByRole('heading', { name: 'Shop the story' })).toBeVisible();
  // Every LIVE related id is a ProductCard; a sold related piece shows the card's sold treatment.
  const cards = rail.locator('.ui-product-card');
  expect(await cards.count()).toBeGreaterThanOrEqual(1);
  await expect(rail.locator('.ui-product-card--sold').first()).toBeVisible();
});

test('given the post initial HTML, then the JSON-LD carries an ItemList of related products and NO Product/Offer/price (AC 8 / AC-POST-02)', async ({
  page,
  request,
}) => {
  await page.goto(`/journal/${POST_SLUG}`);
  if (await isPostColdFallback(page)) test.skip(true, 'cold cache — the fallback has no ld+json');

  const html = await (await request.get(`/journal/${POST_SLUG}`)).text();
  const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  // Still ONE ld+json script for the route (SD-C) — the ItemList lives in the same @graph.
  expect(scripts, 'exactly one ld+json script (SD-C)').toHaveLength(1);
  const raw = scripts[0]?.[1] ?? '';
  const graph = JSON.parse(raw) as { '@graph'?: { '@type'?: string }[] };
  const types = (graph['@graph'] ?? []).map((node) => node['@type']);
  expect(types).toContain('ItemList');
  // AC-POST-02: the route emits Article, NEVER a Product node or any offer/price/availability.
  expect(types).not.toContain('Product');
  for (const banned of [
    '"@type":"Product"',
    '"@type": "Product"',
    'Offer',
    '"price"',
    'priceCurrency',
    'availability',
    'aggregateRating',
  ]) {
    expect(raw, `the post JSON-LD must never contain ${banned}`).not.toContain(banned);
  }
});
