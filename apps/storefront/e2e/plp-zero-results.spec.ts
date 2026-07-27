import { expect, test, type Page } from '@playwright/test';

/**
 * Phase 7E §2.8 (AC 1) — the zero-results recovery block: all six elements, TRUE
 * server-computed relaxation counts (click one and count the cards), and nothing ever
 * auto-clears the user's filters.
 *
 * Seed fact: `material=silk` has 0 published pieces, so silk + pooja-room + statement is a
 * guaranteed zero-result combination (the §7.4 hand-check URL).
 */

const ZERO_URL = '/shop?material=silk&room=pooja-room&size-class=statement';
const BLOCK = '[data-slot="zero-results"]';

async function shownCount(page: Page): Promise<number> {
  const text = await page.locator('[data-plp-total]').textContent();
  return Number(/\d+/.exec(text ?? '')?.[0]);
}

test('all six §6.4.4 elements render, in the studio voice — no Oops, no sad box', async ({
  page,
}) => {
  const response = await page.goto(ZERO_URL);
  expect(response?.status()).toBe(200);

  const block = page.locator(BLOCK);
  // 1. The heading, verbatim.
  await expect(
    block.getByRole('heading', { name: 'Nothing matches that combination.' }),
  ).toBeVisible();
  // 2. The restated filters, in words.
  await expect(block).toContainText('You asked for:');
  await expect(block).toContainText('Silk');
  await expect(block).toContainText('Pooja room');
  await expect(block).toContainText('Statement');
  // 3. The named blocker sentence.
  await expect(block).toContainText('is the filter to loosen');
  // 4. The relaxation ladder with ≥ 1 true-count option.
  await expect(block.getByRole('link', { name: /^Drop "Silk" → \d+ piece/ })).toBeVisible();
  // 5. One-tap removal + Clear all.
  await expect(block.getByRole('link', { name: 'Remove "Silk"' })).toBeVisible();
  await expect(block.getByRole('link', { name: 'Clear all filters' })).toBeVisible();
  // 6. The two ways forward: waitlist + commission.
  await expect(block.getByText("Tell me when there's one")).toBeVisible();
  const commission = block.getByRole('link', { name: 'Commission something like this' });
  await expect(commission).toHaveAttribute('href', '/commissions/request?ref=filters');

  // Never: "Oops", an illustration, "bestsellers".
  await expect(block).not.toContainText(/oops/i);
  await expect(block).not.toContainText(/bestseller/i);
  await expect(block.locator('img, svg')).toHaveCount(0);
});

test('a relaxation option keeps its promise: clicking it yields EXACTLY the count it showed (AC 1)', async ({
  page,
}) => {
  await page.goto(ZERO_URL);
  const option = page.locator(BLOCK).getByRole('link', { name: /^Drop "Silk" → \d+ piece/ });
  const promised = Number(/→ (\d+) piece/.exec((await option.textContent()) ?? '')?.[1]);
  expect(promised).toBeGreaterThan(0);

  await option.click();
  await expect(page).toHaveURL('/shop?room=pooja-room&size-class=statement');
  expect(await shownCount(page)).toBe(promised);
  await expect(page.locator('.ui-product-card')).toHaveCount(promised);
});

test('nothing auto-clears: the zero-result URL keeps every filter and every chip', async ({
  page,
}) => {
  await page.goto(ZERO_URL);
  // The URL is untouched (params stay in alphabetical canonical order).
  expect(new URL(page.url()).search).toBe('?material=silk&room=pooja-room&size-class=statement');
  // The chips still show all three applied values.
  await expect(page.locator('[data-slot="applied-chips"] ul a')).toHaveCount(3);
  // And the grid area shows the recovery block, not an empty apology.
  await expect(page.locator(BLOCK)).toBeVisible();
});

test('"Clear all filters" from the zero state lands on the clean listing', async ({ page }) => {
  await page.goto(ZERO_URL);
  await page.locator(BLOCK).getByRole('link', { name: 'Clear all filters' }).click();
  await expect(page).toHaveURL('/shop');
  await expect(page.locator('.ui-product-card').first()).toBeVisible();
});
