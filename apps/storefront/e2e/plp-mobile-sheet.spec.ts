import { expect, test, type Page } from '@playwright/test';

/**
 * Phase 7E §2.2/§2.3/§2.5 (AC 6) — at 320×640: 2-up grid, no horizontal scroll, the sticky
 * Filter/Sort bar in the thumb zone, the STAGED filter sheet with its four dismissals, focus
 * trap + focus return, the disabled `No pieces match` footer, and the mobile sort sheet.
 */

test.use({ viewport: { width: 320, height: 640 }, hasTouch: true });

const SHEET = 'dialog.ui-filter-sheet[aria-label="Filters"]';

/** The bar appears once the grid's first row scrolls past (§6.4.6) — scroll it past. */
async function revealBar(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.scrollTo(0, 1200);
  });
  await expect(page.getByRole('button', { name: /^Filter/ })).toBeVisible();
}

async function openSheet(page: Page): Promise<void> {
  await revealBar(page);
  await page.getByRole('button', { name: /^Filter/ }).click();
  await expect(page.locator(SHEET)).toBeVisible();
}

test('320×640: the grid is 2-up and there is NO horizontal scroll', async ({ page }) => {
  await page.goto('/shop');

  const overflow = await page.evaluate(
    () => (document.scrollingElement?.scrollWidth ?? 0) - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  const tops = await page
    .locator('.ui-product-grid > li')
    .evaluateAll((cards) => cards.slice(0, 3).map((card) => card.getBoundingClientRect().top));
  expect(tops[0]).toBe(tops[1]); // cards 1+2 share a row (2-up)
  expect(tops[2]).toBeGreaterThan(tops[1] ?? 0); // card 3 wraps
});

test('the sheet stages: ticking updates the button count but applies NOTHING until Show', async ({
  page,
}) => {
  await page.goto('/shop');
  await openSheet(page);

  const url = page.url();
  // Availability is the open accordion; tick "One of a kind" (26 published in the seed).
  await page
    .locator(SHEET)
    .getByRole('checkbox', { name: /^One of a kind/ })
    .check();

  // The footer button's count updates to the staged TRUE count without navigating.
  const apply = page.locator(SHEET).getByRole('button', { name: /^Show \d+ piece/ });
  await expect(apply).toHaveText(/Show 26 pieces/, { timeout: 10_000 });
  expect(page.url()).toBe(url); // nothing applied yet

  // Apply: the plain GET form navigates and the filter is live.
  await apply.click();
  await page.waitForURL(/availability=one-of-a-kind/);
  await expect(page.locator('[data-plp-total]')).toContainText('Showing 26 pieces');
});

test('dismissing applies nothing — ×, Esc, scrim tap and swipe-down all close, focus returns (AC 6)', async ({
  page,
}) => {
  await page.goto('/shop');
  const url = page.url();

  // 1 — the × button.
  await openSheet(page);
  await page
    .locator(SHEET)
    .getByRole('checkbox', { name: /^One of a kind/ })
    .check();
  await page.locator(SHEET).getByRole('button', { name: 'Close filters' }).click();
  await expect(page.locator(SHEET)).not.toBeVisible();
  expect(page.url()).toBe(url);
  await expect(page.getByRole('button', { name: /^Filter/ })).toBeFocused();

  // 2 — Esc.
  await page.getByRole('button', { name: /^Filter/ }).click();
  await expect(page.locator(SHEET)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator(SHEET)).not.toBeVisible();
  expect(page.url()).toBe(url);
  await expect(page.getByRole('button', { name: /^Filter/ })).toBeFocused();

  // 3 — a tap on the scrim (the top of the viewport is backdrop; the sheet rises ≤ 85vh).
  await page.getByRole('button', { name: /^Filter/ }).click();
  await expect(page.locator(SHEET)).toBeVisible();
  await page.mouse.click(160, 10);
  await expect(page.locator(SHEET)).not.toBeVisible();
  expect(page.url()).toBe(url);

  // 4 — swipe-down on the grip.
  await page.getByRole('button', { name: /^Filter/ }).click();
  await expect(page.locator(SHEET)).toBeVisible();
  await page.evaluate(() => {
    const grip = document.querySelector('.ui-filter-sheet__grip');
    if (!grip) throw new Error('no grip');
    const touch = (type: string, clientY: number) => {
      const point = new Touch({ identifier: 1, target: grip, clientX: 160, clientY });
      grip.dispatchEvent(
        new TouchEvent(type, {
          bubbles: true,
          cancelable: true,
          touches: type === 'touchend' ? [] : [point],
          changedTouches: [point],
        }),
      );
    };
    touch('touchstart', 80);
    touch('touchmove', 140);
    touch('touchmove', 240);
    touch('touchend', 240);
  });
  await expect(page.locator(SHEET)).not.toBeVisible();
  expect(page.url()).toBe(url);
});

test('the sheet traps focus while open (native showModal)', async ({ page }) => {
  await page.goto('/shop');
  await openSheet(page);

  // Tab a good number of times: focus must stay inside the dialog.
  for (let i = 0; i < 15; i += 1) {
    await page.keyboard.press('Tab');
    const inside = await page.evaluate(() => {
      const dialog = document.querySelector('dialog.ui-filter-sheet[aria-label="Filters"]');
      return dialog !== null && dialog.contains(document.activeElement);
    });
    expect(inside, `tab ${String(i + 1)} escaped the sheet`).toBe(true);
  }
});

test('at 0 staged matches the footer is DISABLED, reads "No pieces match", with the loosen line', async ({
  page,
}) => {
  await page.goto('/shop');
  await openSheet(page);
  const sheet = page.locator(SHEET);

  // Monochrome (1 piece) + Statement (1 piece) intersect to 0 in the seed.
  await sheet.getByRole('button', { name: 'Colour family' }).click();
  await sheet.getByRole('checkbox', { name: /^Monochrome/ }).check();
  await sheet.getByRole('button', { name: 'Size' }).click();
  await sheet.getByRole('checkbox', { name: /^Statement/ }).check();

  const apply = sheet.getByRole('button', { name: 'No pieces match' });
  await expect(apply).toBeVisible({ timeout: 10_000 });
  await expect(apply).toBeDisabled();
  await expect(sheet).toContainText("Loosen a filter, or tell me when there's a match.");
});

test('the mobile sort sheet: radios over the five keys; Apply preserves filters and resets page', async ({
  page,
}) => {
  await page.goto('/shop?colour-family=ochre');
  await revealBar(page);
  await page.getByRole('button', { name: 'Sort', exact: true }).click();

  const sortSheet = page.locator('dialog.ui-filter-sheet[aria-label="Sort"]');
  await expect(sortSheet).toBeVisible();
  const radios = sortSheet.getByRole('radio');
  await expect(radios).toHaveCount(5);

  await sortSheet.getByRole('radio', { name: 'Price: high to low' }).check();
  // Staged: nothing navigates until Apply (arrow keys must never navigate by themselves).
  expect(new URL(page.url()).search).toBe('?colour-family=ochre');

  await sortSheet.getByRole('button', { name: 'Apply' }).click();
  await page.waitForURL('/shop?colour-family=ochre&sort=price-desc');
});
