import { expect, test } from '@playwright/test';

/**
 * Phase 7D AC 9 / FLOW-02.3 — back-navigation restores the exact scroll offset AND every
 * loaded page; sessionStorage holds { scrollY, pagesLoaded } and NOTHING else under
 * lo.plp.<routeKey>; and no skeleton / no empty grid appears after popstate.
 */

const CARD_LINK = '.ui-product-card__link';
const SKELETON = '.ui-product-card-skeleton__bar';

test.beforeEach(async ({ page }) => {
  // See plp-load-more.spec.ts: dev card images 404 against the `unconfigured` DAM host and
  // can stall 'load'. Layout is width/height-stable without them, and scroll offsets — the
  // thing under test — depend only on layout.
  await page.route('https://res.cloudinary.com/**', (route) => route.abort());
});

test('Back from a PDP restores scrollY within 4px and ALL loaded pages, with no skeleton', async ({
  page,
}) => {
  await page.goto('/shop');
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(page.locator(CARD_LINK)).toHaveCount(42, { timeout: 15_000 });

  // Scroll deep into the appended page, then let the rAF-throttled persist run.
  await page.locator(CARD_LINK).nth(29).scrollIntoViewIfNeeded();
  await page.waitForTimeout(250);
  const left = await page.evaluate(() => window.scrollY);
  expect(left).toBeGreaterThan(0);

  // Leave for the PDP (phase 8a's route — today it 404s, which is still a real navigation).
  await page.locator(CARD_LINK).nth(29).click();
  await page.waitForURL(/\/products\//);

  await page.goBack();
  await expect(page).toHaveURL('/shop?page=2');

  // The DOM contains ALL pages that were loaded — pagesLoaded × 24 (18 on the last page)...
  await expect(page.locator(CARD_LINK)).toHaveCount(42, { timeout: 15_000 });
  // ...and the scroll offset is restored to within 4px of where the visitor left.
  await expect
    .poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - left), {
      timeout: 15_000,
    })
    .toBeLessThanOrEqual(4);

  // No skeleton element in the settled DOM (the streamed fallback has been replaced, and
  // the restoration path never rendered one).
  await expect(page.locator(SKELETON)).toHaveCount(0);
});

test('sessionStorage holds { scrollY, pagesLoaded } and nothing else — never card data', async ({
  page,
}) => {
  await page.goto('/shop');
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(page.locator(CARD_LINK)).toHaveCount(42, { timeout: 15_000 });
  await page.evaluate(() => window.scrollTo(0, 800));
  await page.waitForTimeout(250);

  const entries = await page.evaluate(() => {
    const out: Record<string, string> = {};
    for (let index = 0; index < window.sessionStorage.length; index += 1) {
      const key = window.sessionStorage.key(index);
      if (key !== null && key.startsWith('lo.plp.')) {
        out[key] = window.sessionStorage.getItem(key) ?? '';
      }
    }
    return out;
  });

  const keys = Object.keys(entries);
  expect(keys.length).toBeGreaterThan(0);
  // The routeKey is the URL-encoded pathname + canonical query.
  expect(keys.some((key) => key === `lo.plp.${encodeURIComponent('/shop?page=2')}`)).toBe(true);

  for (const [key, raw] of Object.entries(entries)) {
    const parsed: unknown = JSON.parse(raw);
    expect(Object.keys(parsed as object).sort(), key).toEqual(['pagesLoaded', 'scrollY']);
    const stored = parsed as { scrollY: unknown; pagesLoaded: unknown };
    expect(typeof stored.scrollY, key).toBe('number');
    expect(typeof stored.pagesLoaded, key).toBe('number');
    // No card data: two numbers is the entire payload (titles/prices/slugs cannot hide in it).
    expect(raw, key).toMatch(/^\{"scrollY":\d+(\.\d+)?,"pagesLoaded":\d+\}$/);
  }
});

test('same-document Back after Load more: no skeleton and no empty grid at ANY point after popstate', async ({
  page,
}) => {
  await page.goto('/shop');
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(page.locator(CARD_LINK)).toHaveCount(42, { timeout: 15_000 });
  await expect(page).toHaveURL('/shop?page=2');

  // Watch the DOM continuously from BEFORE the traversal: the assertion is the ABSENCE of
  // a skeleton and of an empty grid at any point, not just in the settled state.
  await page.evaluate(() => {
    const flags = { skeletonSeen: false, emptyGridSeen: false };
    (window as unknown as { __plpFlags: typeof flags }).__plpFlags = flags;
    const check = () => {
      if (document.querySelector('.ui-product-card-skeleton__bar') !== null) {
        flags.skeletonSeen = true;
      }
      const grid = document.querySelector('ul.ui-product-grid');
      if (grid !== null && grid.querySelectorAll('li').length === 0) {
        flags.emptyGridSeen = true;
      }
    };
    new MutationObserver(check).observe(document.body, { childList: true, subtree: true });
    check();
  });

  await page.goBack();
  await expect(page).toHaveURL('/shop');
  await page.waitForTimeout(600); // let the router settle and the island reconcile

  const flags = await page.evaluate(
    () =>
      (window as unknown as { __plpFlags: { skeletonSeen: boolean; emptyGridSeen: boolean } })
        .__plpFlags,
  );
  expect(flags.skeletonSeen).toBe(false);
  expect(flags.emptyGridSeen).toBe(false);

  // The grid still shows cards — never empty after popstate.
  const count = await page.locator(CARD_LINK).count();
  expect(count).toBeGreaterThanOrEqual(24);
});
