import { expect, test } from '@playwright/test';

/**
 * Phase 7D AC 8 — "Load more" appends the next page's cards, pushes ?page=n via the History
 * API, moves focus to the first newly appended card and announces politely. The numbered
 * anchors remain the crawlable, JS-off path. Never infinite scroll.
 *
 * Seed surface: /shop = 42 published pieces = 24 + 18, so ONE load-more appends 18 and the
 * polite announcement reads "18 more pieces loaded" (AC 8's "24" presumes a full next page —
 * the copy template is `${count} more pieces loaded`, honest to what actually appended).
 */

const CARD_LINK = '.ui-product-card__link';

test.beforeEach(async ({ page }) => {
  // Dev's DAM host is `unconfigured` (07c): card images 404 remotely and can stall the
  // 'load' event under parallel runs. Abort them — every <img> carries width/height, so
  // layout (and everything these tests assert) is identical without the bytes.
  await page.route('https://res.cloudinary.com/**', (route) => route.abort());
});

test('clicking Load more appends page 2, pushes ?page=2, focuses the first new card and announces', async ({
  page,
}) => {
  await page.goto('/shop');
  await expect(page.locator(CARD_LINK)).toHaveCount(24);

  const button = page.getByRole('button', { name: 'Load more' });
  await expect(button).toBeVisible();
  await button.click();

  await expect(page.locator(CARD_LINK)).toHaveCount(42, { timeout: 15_000 });
  await expect(page).toHaveURL('/shop?page=2');

  // Focus is on the FIRST newly appended card (index 24, 0-based).
  const focusedIndex = await page.evaluate(() => {
    const links = [...document.querySelectorAll('.ui-product-card__link')];
    return links.indexOf(document.activeElement as Element);
  });
  expect(focusedIndex).toBe(24);

  // Announced politely via role="status" — never assertive.
  await expect(page.locator('[role="status"]')).toHaveText('18 more pieces loaded');

  // Everything is loaded: the button withdraws; the numbered anchors remain (the server
  // rendered page 1's pagination — "1" is the current-page marker, "Page 2" is the link).
  await expect(button).toBeHidden();
  const nav = page.getByRole('navigation', { name: 'Pagination' });
  await expect(nav).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Page 2' })).toBeVisible();
});

test('no infinite scroll: scrolling to the bottom loads nothing by itself', async ({ page }) => {
  await page.goto('/shop');
  await expect(page.locator(CARD_LINK)).toHaveCount(24);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(600);
  await expect(page.locator(CARD_LINK)).toHaveCount(24);
  await expect(page).toHaveURL('/shop');
});

test('appending happens below the fold: nothing above the old grid end moves (CLS 0)', async ({
  page,
}) => {
  await page.goto('/shop');
  // DOCUMENT-relative position (boundingBox is viewport-relative and the focus move scrolls).
  const documentY = () =>
    page
      .locator(CARD_LINK)
      .first()
      .evaluate((element) => element.getBoundingClientRect().top + window.scrollY);
  const before = await documentY();
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(page.locator(CARD_LINK)).toHaveCount(42, { timeout: 15_000 });
  const after = await documentY();
  expect(after).toBe(before);
});

test.describe('with JavaScript disabled', () => {
  test.use({ javaScriptEnabled: false });

  test('no dead button, and the numbered anchors still paginate', async ({ page }) => {
    await page.goto('/shop');
    // The button renders only after hydration — a JS-off visitor never sees a dead control.
    await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0);

    await page
      .getByRole('navigation', { name: 'Pagination' })
      .getByRole('link', { name: 'Page 2' })
      .click();
    await expect(page).toHaveURL('/shop?page=2');
    await expect(page.locator(CARD_LINK)).toHaveCount(18);
  });
});
