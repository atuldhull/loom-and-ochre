import { expect, test } from '@playwright/test';

/**
 * Phase 07c §6 — the three listing shapes against the SEED counts 7B reported (proven live in
 * the 07b verification): /shop = 41, /shop/madhubani-mithila = 19,
 * /shop/gond/gond-birds-and-beasts = 5. Needs `pnpm db:seed` state (the dev DB default).
 */

const CARD = '.ui-product-card';

test.describe('the three listing shapes (AC 1)', () => {
  test('given /shop, when it renders, then it shows the whole published catalogue: "Showing 42 pieces" and a 24-card first page', async ({
    page,
  }) => {
    await page.goto('/shop');

    await expect(page.getByText('Showing 42 pieces')).toBeVisible();
    await expect(page.locator(CARD)).toHaveCount(24);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shop');
  });

  test('given the L1 /shop/madhubani-mithila, when it renders, then it shows itself + its leaves: 19 pieces', async ({
    page,
  }) => {
    await page.goto('/shop/madhubani-mithila');

    await expect(page.getByText('Showing 19 pieces')).toBeVisible();
    await expect(page.locator(CARD)).toHaveCount(19);
  });

  test('given the L2 /shop/gond/gond-birds-and-beasts, when it renders, then ONLY that leaf lists: 5 pieces', async ({
    page,
  }) => {
    await page.goto('/shop/gond/gond-birds-and-beasts');

    await expect(page.getByText('Showing 5 pieces')).toBeVisible();
    await expect(page.locator(CARD)).toHaveCount(5);
  });
});

test.describe('the chip rows (§2.4 items 3 and 8)', () => {
  test('given an L1 page, when a leaf chip is followed, then it navigates by PATH — never a query param', async ({
    page,
  }) => {
    await page.goto('/shop/madhubani-mithila');

    const chip = page
      .getByRole('navigation', { name: 'Browse Madhubani / Mithila' })
      .getByRole('link', { name: 'Tree of Life & Nature' });
    await expect(chip).toHaveAttribute('href', '/shop/madhubani-mithila/mithila-tree-of-life');

    await chip.click();
    await expect(page).toHaveURL('/shop/madhubani-mithila/mithila-tree-of-life');
    expect(new URL(page.url()).search).toBe('');
  });

  test('given an L2 page, when it renders, then the "Also in {L1}" row lists the SIBLING leaves only', async ({
    page,
  }) => {
    await page.goto('/shop/gond/gond-birds-and-beasts');

    await expect(page.getByRole('heading', { name: 'Also in Gond' })).toBeVisible();
    const row = page.getByRole('navigation', { name: 'Also in Gond' });
    const hrefs = await row
      .getByRole('link')
      .evaluateAll((links) => links.map((link) => link.getAttribute('href')));
    expect(hrefs).toEqual(['/shop/gond/gond-trees-and-forest', '/shop/gond/gond-narrative']);
  });
});

test.describe('unknown slugs (AC 2)', () => {
  test('given an unknown L1 slug, when requested, then the response is a real 404', async ({
    page,
  }) => {
    const response = await page.goto('/shop/not-a-tradition');
    expect(response?.status()).toBe(404);
  });

  test('given a real leaf under the WRONG parent, when requested, then 404 — the path IS the tree', async ({
    page,
  }) => {
    const response = await page.goto('/shop/gond/mithila-small-works');
    expect(response?.status()).toBe(404);
  });
});
