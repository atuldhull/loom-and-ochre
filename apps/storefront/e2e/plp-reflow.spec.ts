import { expect, test } from '@playwright/test';

/**
 * Phase 07c AC 10 — at 320×640 the grid is 2-up and NOTHING scrolls horizontally (WCAG 1.4.10
 * reflow). 320 is the floor, not a courtesy.
 */

test.use({ viewport: { width: 320, height: 640 } });

test('given 320×640, when /shop renders, then the grid is 2-up', async ({ page }) => {
  await page.goto('/shop');

  const columns = await page
    .locator('.ui-product-grid')
    .evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length);
  expect(columns).toBe(2);
});

test('given 320×640, when /shop renders, then there is no horizontal scroll anywhere on the page', async ({
  page,
}) => {
  await page.goto('/shop');

  const overflow = await page.evaluate(() => {
    const root = document.scrollingElement;
    if (root === null) return 0;
    return root.scrollWidth - root.clientWidth;
  });
  expect(overflow).toBe(0);
});

test('given 320×640, when an L1 PLP renders, then no horizontal scroll either', async ({
  page,
}) => {
  await page.goto('/shop/madhubani-mithila');

  const overflow = await page.evaluate(() => {
    const root = document.scrollingElement;
    if (root === null) return 0;
    return root.scrollWidth - root.clientWidth;
  });
  expect(overflow).toBe(0);
});
