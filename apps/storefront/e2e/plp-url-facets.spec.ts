import { expect, test } from '@playwright/test';

/**
 * Phase 07c AC 5 — facets are honoured FROM THE URL with no facet UI on the page. The parse
 * and the query are 7A/7B's; this proves the routes actually wire them. The visible "We
 * ignored one filter" line is 7E's — nothing here asserts a notice.
 */

const CARD = '.ui-product-card';

async function shownCount(page: import('@playwright/test').Page): Promise<number> {
  const text = await page.getByText(/Showing \d+ piece/).textContent();
  return Number(/\d+/.exec(text ?? '')?.[0]);
}

test('given a hand-typed facet URL, when it renders, then the grid filters and "Showing N pieces" matches it', async ({
  page,
}) => {
  await page.goto('/shop/madhubani-mithila?colour-family=ochre');

  const count = await shownCount(page);
  expect(count).toBeGreaterThan(0);
  expect(count).toBeLessThan(19); // strictly narrower than the unfiltered L1
  await expect(page.locator(CARD)).toHaveCount(count);
  // 7E filled the notices slot: a CLEAN facet URL shows the chip but no quiet notice line.
  await expect(page.locator('[data-slot="filter-notices"]')).not.toContainText('We ignored');
  await expect(page.getByRole('link', { name: 'Remove filter: Ochre', exact: true })).toBeVisible();
});

test('given the AC-5 pair colour-family=ochre&size-class=large, when it renders, then 200 and a consistent count/grid', async ({
  page,
}) => {
  const response = await page.goto('/shop/madhubani-mithila?colour-family=ochre&size-class=large');

  expect(response?.status()).toBe(200);
  const count = await shownCount(page);
  await expect(page.locator(CARD)).toHaveCount(count);
});

test('given junk params (?material=unobtanium&nonsense=1), when it renders, then they are dropped (7E adds the quiet line), valid filters still apply, and the page is 200', async ({
  page,
}) => {
  const response = await page.goto(
    '/shop/madhubani-mithila?material=unobtanium&nonsense=1&colour-family=ochre',
  );

  expect(response?.status()).toBe(200);
  const junkCount = await shownCount(page);

  await page.goto('/shop/madhubani-mithila?colour-family=ochre');
  expect(await shownCount(page)).toBe(junkCount);
});

test('given an inverted price range, when it renders, then both bounds drop and the page never 500s', async ({
  page,
}) => {
  const response = await page.goto('/shop/madhubani-mithila?price-min=9000&price-max=100');

  expect(response?.status()).toBe(200);
  expect(await shownCount(page)).toBe(19);
});
