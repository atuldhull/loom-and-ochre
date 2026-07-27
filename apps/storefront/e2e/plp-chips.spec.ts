import { expect, test } from '@playwright/test';

/**
 * Phase 7E §2.4 (AC 5) — one chip per selected VALUE, accessible name "Remove filter: X",
 * remove target ≥ 24×24, "Clear all" at ≥ 2 chips clearing every facet and NOTHING else
 * (sort survives, page resets).
 */

const CHIPS = '[data-slot="applied-chips"]';

test('one chip per selected value, each removable, with the verbatim accessible name', async ({
  page,
}) => {
  await page.goto('/shop/madhubani-mithila?colour-family=indigo,ochre&size-class=medium');

  const chips = page.locator(`${CHIPS} ul a`);
  await expect(chips).toHaveCount(3);
  await expect(page.getByRole('link', { name: 'Remove filter: Indigo' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Remove filter: Ochre' })).toBeVisible();

  // Remove ONE value: the other value of the same param survives.
  await page.getByRole('link', { name: 'Remove filter: Indigo' }).click();
  await expect(page).toHaveURL('/shop/madhubani-mithila?colour-family=ochre&size-class=medium');
  await expect(page.locator(`${CHIPS} ul a`)).toHaveCount(2);
});

test('every chip remove target is at least 24×24 CSS px (WCAG 2.5.8)', async ({ page }) => {
  await page.goto('/shop?colour-family=indigo&material=canvas');
  const boxes = await page
    .locator(`${CHIPS} ul a`)
    .evaluateAll((links) => links.map((link) => link.getBoundingClientRect()));
  expect(boxes.length).toBe(2);
  for (const box of boxes) {
    expect(box.width).toBeGreaterThanOrEqual(24);
    expect(box.height).toBeGreaterThanOrEqual(24);
  }
});

test('"Clear all" appears at ≥ 2 chips, clears every facet, and keeps sort (AC 5)', async ({
  page,
}) => {
  // One chip: no Clear all.
  await page.goto('/shop?colour-family=indigo');
  await expect(page.locator(CHIPS).getByRole('link', { name: 'Clear all' })).toHaveCount(0);

  // Two chips: Clear all appears; clicking it clears the facets and PRESERVES the sort.
  await page.goto('/shop?colour-family=indigo&material=canvas&sort=newest');
  const clearAll = page.locator(CHIPS).getByRole('link', { name: 'Clear all' });
  await expect(clearAll).toBeVisible();
  await clearAll.click();
  await expect(page).toHaveURL('/shop?sort=newest');
  await expect(page.locator(CHIPS)).toHaveCount(0);
});

test('a price bound gets its own chip in money words, removable on its own', async ({ page }) => {
  await page.goto('/shop?price-max=9000&price-min=1500');
  await expect(page.getByRole('link', { name: /^Remove filter: From/ })).toBeVisible();
  await page.getByRole('link', { name: /^Remove filter: Up to/ }).click();
  await expect(page).toHaveURL('/shop?price-min=1500');
});
