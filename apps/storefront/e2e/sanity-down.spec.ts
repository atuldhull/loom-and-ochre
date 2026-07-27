import { expect, test } from '@playwright/test';

/**
 * Phase 12D §6 — `sanity-down.spec.ts`: the CMS being dead must not touch commerce (DM-10,
 * canon §13.9 DEGRADED).
 *
 * In this tree `SANITY_PROJECT_ID` is the honest UNCONFIGURED default — every content fetch
 * already reaches a dead dataset, so the entire e2e environment IS the "Sanity down" world
 * the phase asks for. Redis (the last-good cache) is also unconfigured by default, so the
 * cold-cache branch is what renders: the minimal fallback (wordmark, nav, one honest line,
 * footer) with HTTP 200 — never a 500, never a blank page, never a stack trace (AC 6/7).
 * When a warm cache IS available (a Redis pointed at by env + `pnpm sanity:seed`), the same
 * routes render the real copy instead — the spec accepts either body, but never an error.
 */

const PDP = '/products/the-tree-of-life-at-first-light'; // seeded ONE_OF_A_KIND flagship

// 12E closed the set at nine: about/faq/care joined the no-5xx sweep (12E §6).
const NINE_SLUGS = [
  'about',
  'shipping',
  'returns',
  'care',
  'faq',
  'privacy',
  'terms',
  'accessibility',
  'gpsr',
];

/** Words that would betray a stack trace or a Next error page leaking to a visitor. */
const ERROR_MARKERS = [
  'Application error',
  'Internal Server Error',
  'Unhandled Runtime Error',
  'at async', // a stack frame
];

test('given Sanity is dead, when each of the nine /pages/* slugs is fetched, then every one is HTTP 200 and never an error page', async ({
  request,
}) => {
  for (const slug of NINE_SLUGS) {
    const response = await request.get(`/pages/${slug}`);
    expect(response.status(), `/pages/${slug} must be 200, never a 5xx`).toBe(200);
    const body = await response.text();
    expect(body.length, `/pages/${slug} must never be a blank page`).toBeGreaterThan(0);
    for (const marker of ERROR_MARKERS) {
      expect(body, `/pages/${slug} must never show "${marker}"`).not.toContain(marker);
    }
    expect(body).not.toContain('lorem');
    expect(body).not.toContain('TBD');
  }
});

test('given Sanity is dead and the cache is cold, when /pages/returns renders, then the minimal fallback still has the shell and an honest line', async ({
  page,
}) => {
  const response = await page.goto('/pages/returns');
  expect(response?.status()).toBe(200);

  // The shell survives: wordmark/nav (header) and footer are on the page.
  await expect(page.locator('header')).toBeVisible();
  await expect(page.locator('footer')).toBeVisible();

  // Either the real copy (warm last-good cache) or the one honest line (cold) — never blank.
  const warm = page.getByRole('heading', { level: 1, name: 'Returns' });
  const cold = page.getByText('This page is briefly unavailable');
  await expect(warm.or(cold).first()).toBeVisible();
});

test('given Sanity is dead, when an unknown /pages/ slug is fetched, then it is a real 404, not a 500', async ({
  request,
}) => {
  // 12E closed the set at NINE — /pages/process and /pages/refunds are §3's named non-pages.
  const process = await request.get('/pages/process');
  expect(process.status()).toBe(404);
  const stranger = await request.get('/pages/definitely-not-a-page');
  expect(stranger.status()).toBe(404);
});

test('given Sanity is dead, when the commerce path renders, then /, /shop and the PDP are all non-5xx (DM-10)', async ({
  request,
}) => {
  for (const path of ['/', '/shop', PDP]) {
    const response = await request.get(path);
    expect(response.status(), `${path} must never 5xx when the CMS is down`).toBeLessThan(500);
  }
});

test('given Sanity is dead, when the PDP renders, then the LIVE price and availability come from Postgres and the enquiry CTA still reaches a human', async ({
  page,
}) => {
  const response = await page.goto(PDP);
  expect(response?.status()).toBe(200);

  // The live price, from Postgres, in rupees — the CMS holds words only (DM-10).
  await expect(page.locator('.ui-price').first()).toBeVisible();
  await expect(page.locator('.ui-price').first()).toContainText('₹');

  // D1 (14g): M1 is enquiry-only, so the control that must survive a CMS outage is the
  // ENQUIRY CTA — the one thing the whole milestone depends on. There is no add-to-cart
  // control on this page in any state, CMS up or down.
  await expect(page.locator('[data-testid="enquiry-cta"]')).toBeAttached();
  await expect(page.locator('[data-testid="add-to-cart"]')).toHaveCount(0);
});
