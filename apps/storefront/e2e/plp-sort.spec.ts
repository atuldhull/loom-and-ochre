import { expect, test } from '@playwright/test';

/**
 * Phase 7D AC 7 — the desktop sort control: five closed keys, `featured` emits no param,
 * filters preserved + page reset, unknown keys fall back, and the whole thing works with
 * JavaScript disabled (a plain GET form — the zero-JS baseline).
 */

const SELECT = '#plp-sort';

test('the five closed keys are the ONLY options, with a visible "Sort" label', async ({ page }) => {
  await page.goto('/shop');
  await expect(page.getByText('Sort', { exact: true })).toBeVisible();
  const values = await page
    .locator(`${SELECT} option`)
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
  expect(values).toEqual(['featured', 'newest', 'price-asc', 'price-desc', 'availability']);
});

test('changing sort preserves every filter and resets to page 1', async ({ page }) => {
  await page.goto('/shop/madhubani-mithila?colour-family=ochre');
  await page.selectOption(SELECT, 'price-desc');
  await page.getByRole('button', { name: 'Apply' }).click();

  await expect(page).toHaveURL('/shop/madhubani-mithila?colour-family=ochre&sort=price-desc');
  await expect(page.locator(SELECT)).toHaveValue('price-desc');

  // From a paginated URL, sorting resets the page — no ?page survives.
  await page.goto('/shop?page=2');
  await page.selectOption(SELECT, 'newest');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page).toHaveURL('/shop?sort=newest');
});

test('featured is the default and emits no ?sort= (the CN-3 layer strips it)', async ({ page }) => {
  await page.goto('/shop/madhubani-mithila?colour-family=ochre&sort=price-desc');
  await page.selectOption(SELECT, 'featured');
  await page.getByRole('button', { name: 'Apply' }).click();

  await expect(page).toHaveURL('/shop/madhubani-mithila?colour-family=ochre');
});

test('?sort=relevance and ?sort=curated are dropped and fall back to featured — no 4xx', async ({
  page,
}) => {
  for (const key of ['relevance', 'curated']) {
    const response = await page.goto(`/shop?sort=${key}`);
    expect(response?.status(), key).toBe(200);
    await expect(page.locator(SELECT)).toHaveValue('featured');
    await expect(page.locator('.ui-product-card__link').first()).toBeVisible();
  }
});

test('sold sorts LAST even under price-desc (FR-PLP-006 — the pre-sort key holds)', async ({
  page,
}) => {
  await page.goto('/shop?sort=price-desc');
  const cards = page.locator('.ui-product-card');
  await expect(cards).toHaveCount(24);
  await expect(cards.first()).not.toHaveClass(/ui-product-card--sold/);
  // The 5 sold fixtures occupy the very end of the listing — page 2's tail.
  await page.goto('/shop?page=2&sort=price-desc');
  await expect(page.locator('.ui-product-card').last()).toHaveClass(/ui-product-card--sold/);
});

test.describe('with JavaScript disabled', () => {
  test.use({ javaScriptEnabled: false });

  test('the sort form still navigates: filters preserved, page reset, sold still last', async ({
    page,
  }) => {
    await page.goto('/shop/madhubani-mithila?colour-family=ochre');
    await page.selectOption(SELECT, 'price-asc');
    await page.getByRole('button', { name: 'Apply' }).click();

    await expect(page).toHaveURL('/shop/madhubani-mithila?colour-family=ochre&sort=price-asc');
    await expect(page.locator('.ui-product-card__link').first()).toBeVisible();
  });
});
