import { expect, test } from '@playwright/test';

/**
 * Phase 7E §2.9 (AC 2, AC 3) — unknown filters are quiet, not fatal, and the 8-value cap
 * applies a SPECIFIC first 8 in canonical order (params alphabetical, values alphabetical
 * within a param), said in its own sentence. Always 200, never a 4xx/5xx.
 */

const NOTICES = '[data-slot="filter-notices"]';

test('one junk value → dropped, valid filters applied, the verbatim one-filter line, 200 (AC 2)', async ({
  page,
}) => {
  const response = await page.goto(
    '/shop/madhubani-mithila?material=unobtanium&colour-family=ochre',
  );
  expect(response?.status()).toBe(200);

  await expect(page.locator(NOTICES)).toContainText("We ignored one filter we don't recognise.");
  // The valid filter is applied: its chip is live.
  await expect(page.getByRole('link', { name: 'Remove filter: Ochre' })).toBeVisible();
});

test('two junk params → "We ignored 2 filters we don\'t recognise." (AC 2)', async ({ page }) => {
  const response = await page.goto('/shop?nonsense=1&material=unobtanium&colour-family=ochre');
  expect(response?.status()).toBe(200);
  await expect(page.locator(NOTICES)).toContainText("We ignored 2 filters we don't recognise.");
});

test('20 facet values → EXACTLY the first 8 in canonical order, the cap sentence, 200 (AC 3)', async ({
  page,
}) => {
  // 5 availability + 5 care + 10 colour-family = 20 values. Canonical order sorts params
  // alphabetically (availability < care < colour-family) and values alphabetically within
  // each, so the surviving 8 are all 5 availability values + care's first 3.
  const response = await page.goto(
    '/shop?colour-family=ivory,ochre,terracotta,vermilion,indigo,forest-green,mustard,charcoal,monochrome,multicolour' +
      '&care=keep-out-of-direct-sun,dust-gently,avoid-damp-walls,frame-under-glass,roll-do-not-fold' +
      '&availability=one-of-a-kind,limited-stock,made-to-order,pre-order,sold-archived',
  );
  expect(response?.status()).toBe(200);

  await expect(page.locator(NOTICES)).toContainText(
    "We're showing the first 8 filters — any more and the results stop meaning much.",
  );

  // WHICH 8 — asserted by the applied chips' accessible names, in order.
  const names = await page
    .locator('[data-slot="applied-chips"] ul a')
    .evaluateAll((links) => links.map((link) => link.getAttribute('aria-label')));
  expect(names).toEqual([
    'Remove filter: Limited stock',
    'Remove filter: Made to order',
    'Remove filter: One of a kind',
    'Remove filter: Pre-order',
    'Remove filter: Sold (archive)',
    'Remove filter: Avoid damp walls',
    'Remove filter: Dust gently',
    'Remove filter: Frame under glass',
  ]);
});

test('junk and valid together never 4xx/5xx across the register', async ({ page }) => {
  for (const query of [
    '?material=unobtanium',
    '?room=spaceship&occasion=doomsday',
    '?price-band=under-9999999',
    '?under-3=maybe',
    '?orientation=diagonal',
  ]) {
    const response = await page.goto(`/shop${query}`);
    expect(response?.status(), query).toBe(200);
  }
});
