import { expect, test } from '@playwright/test';

/**
 * Phase 7E AC 8 — the zero-JS baseline (§4.2, conflict (c)): with JavaScript disabled,
 * ticking a facet link changes the grid, the sort form still works, and pagination still
 * works. This is the whole reason every facet control is an `<a href>` and not a `<button>`.
 */

test.use({ javaScriptEnabled: false });

test('with JS off, ticking a facet link changes the grid', async ({ page }) => {
  await page.goto('/shop/madhubani-mithila');
  await expect(page.locator('.ui-product-card')).toHaveCount(19);

  // The rail's facet controls are real anchors; colour family is expanded by default.
  const ochre = page.locator('.ui-facet-rail').getByRole('link', { name: /^Ochre, \d+ piece/ });
  const promised = Number(/\d+/.exec((await ochre.getAttribute('aria-label')) ?? '')?.[0]);
  expect(promised).toBeGreaterThan(0);

  await ochre.click();
  await expect(page).toHaveURL('/shop/madhubani-mithila?colour-family=ochre');
  await expect(page.locator('.ui-product-card')).toHaveCount(promised);
  // And the applied chip is there — a server-rendered anchor, no hydration needed.
  await expect(page.getByRole('link', { name: 'Remove filter: Ochre' })).toBeVisible();
});

test('with JS off, the sort control still works (a plain GET form)', async ({ page }) => {
  await page.goto('/shop/madhubani-mithila?colour-family=ochre');
  await page.selectOption('#plp-sort', 'price-desc');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page).toHaveURL('/shop/madhubani-mithila?colour-family=ochre&sort=price-desc');
});

test('with JS off, pagination still works (numbered anchors; no Load-more button exists)', async ({
  page,
}) => {
  await page.goto('/shop');
  // Hydration-gated: server HTML carries NO "Load more" (7D — a dead button would be a lie).
  await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0);

  await page.getByRole('link', { name: 'Page 2' }).click();
  await expect(page).toHaveURL('/shop?page=2');
  await expect(page.locator('.ui-product-card')).toHaveCount(18);
});

test('with JS off, the price range form applies and overrides the bands', async ({ page }) => {
  await page.goto('/shop?price-band=under-3000');
  const rail = page.locator('.ui-facet-rail');
  await rail.locator('input[name="price-min"]').fill('1500');
  await rail.locator('input[name="price-max"]').fill('9000');
  await rail.getByRole('button', { name: 'Apply price range' }).click();
  await expect(page).toHaveURL('/shop?price-max=9000&price-min=1500');
});
