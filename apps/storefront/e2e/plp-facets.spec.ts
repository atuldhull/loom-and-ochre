import { expect, test, type Page } from '@playwright/test';

/**
 * Phase 7E — the desktop facet rail (§2.1/§2.6/§2.7; AC 4, AC 10): real `<a href>` controls,
 * true counts reflected exactly in the grid, the §6.4.2 shown/hidden/disabled table as the
 * repository decided it, and the price bands + min/max with the range overriding the bands.
 *
 * Seed facts this leans on (After 06b/07b): `material=silk` has 0 published pieces —
 * shown-disabled on /shop, hidden on a scoped PLP; madhubani-mithila has 19 pieces.
 */

const RAIL = '.ui-facet-rail';
const CARD = '.ui-product-card';

async function shownCount(page: Page): Promise<number> {
  const text = await page.locator('[data-plp-total]').textContent();
  return Number(/\d+/.exec(text ?? '')?.[0]);
}

test('ticking a facet from the rail navigates, filters the grid, and unticking restores it', async ({
  page,
}) => {
  await page.goto('/shop/madhubani-mithila');
  const before = await shownCount(page);
  expect(before).toBeGreaterThan(0);

  // Colour family is expanded by default (§6.4.7); Ochre is an anchor whose accessible name
  // carries the true count.
  const ochre = page.locator(RAIL).getByRole('link', { name: /^Ochre, \d+ piece/ });
  const promised = Number(/\d+/.exec((await ochre.getAttribute('aria-label')) ?? '')?.[0]);
  expect(promised).toBeGreaterThan(0);

  await ochre.click();
  await expect(page).toHaveURL('/shop/madhubani-mithila?colour-family=ochre');
  expect(await shownCount(page)).toBe(promised);
  await expect(page.locator(CARD)).toHaveCount(promised);

  // Untick: the same control is now selected (aria-current) and removes the value.
  await page
    .locator(RAIL)
    .getByRole('link', { name: /^Ochre, \d+ piece/ })
    .click();
  await expect(page).toHaveURL('/shop/madhubani-mithila');
  expect(await shownCount(page)).toBe(before);
});

test('a facet count is exact: selecting a value yields exactly the count it showed (FR-SRCH-003)', async ({
  page,
}) => {
  await page.goto('/shop');
  // Availability is expanded; "One of a kind" is the seed's biggest bucket (27 published).
  const option = page.locator(RAIL).getByRole('link', { name: /^One of a kind, \d+ piece/ });
  const label = (await option.getAttribute('aria-label')) ?? '';
  const promised = Number(/(\d+) piece/.exec(label)?.[1]);
  expect(promised).toBeGreaterThan(0);
  await option.click();
  await expect(page).toHaveURL('/shop?availability=one-of-a-kind');
  expect(await shownCount(page)).toBe(promised);
  await expect(page.locator(CARD)).toHaveCount(Math.min(promised, 24));
});

test('zero-count values are disabled, FOCUSABLE, announced "…, 0 pieces, unavailable", and inert (FR-SRCH-004)', async ({
  page,
}) => {
  await page.goto('/shop');
  // Silk has 0 published pieces; Material is shown-disabled on /shop (§6.4.2).
  const silk = page.locator(RAIL).getByRole('button', { name: 'Silk, 0 pieces, unavailable' });
  await expect(silk).toHaveAttribute('aria-disabled', 'true');
  await expect(silk).not.toHaveCSS('display', 'none');

  await silk.focus();
  await expect(silk).toBeFocused();

  const url = page.url();
  await silk.click();
  expect(page.url()).toBe(url); // activating it does nothing and changes no URL
});

test('material/technique zero-counts: shown-disabled on /shop, HIDDEN on a scoped PLP (§6.4.2)', async ({
  page,
}) => {
  await page.goto('/shop');
  // The full 9-value material register renders on ALL — zeros included, shown-disabled.
  const materialGroup = page
    .locator(`${RAIL} .ui-facet-group`)
    .filter({ has: page.locator('summary', { hasText: 'Material' }) });
  await expect(materialGroup.locator('.ui-facet-option')).toHaveCount(9);
  await expect(
    materialGroup.getByRole('button', { name: 'Silk, 0 pieces, unavailable' }),
  ).toHaveCount(1);

  // On an L1 PLP a zero-count material value is simply absent — no disabled rows at all.
  await page.goto('/shop/madhubani-mithila');
  const scopedMaterialGroup = page
    .locator(`${RAIL} .ui-facet-group`)
    .filter({ has: page.locator('summary', { hasText: 'Material' }) });
  await expect(
    scopedMaterialGroup.getByRole('button', { name: 'Silk, 0 pieces, unavailable' }),
  ).toHaveCount(0);
  await expect(scopedMaterialGroup.locator('.ui-facet-option--disabled')).toHaveCount(0);
  const scopedTechniqueGroup = page
    .locator(`${RAIL} .ui-facet-group`)
    .filter({ has: page.locator('summary', { hasText: 'Technique' }) });
  await expect(scopedTechniqueGroup.locator('.ui-facet-option--disabled')).toHaveCount(0);
});

test('every filter change announces the new count in a polite role="status" region (AC 7)', async ({
  page,
}) => {
  await page.goto('/shop/madhubani-mithila');
  const ochre = page.locator(RAIL).getByRole('link', { name: /^Ochre, \d+ piece/ });
  const promised = Number(/\d+/.exec((await ochre.getAttribute('aria-label')) ?? '')?.[0]);

  // Tick (a client-side navigation via next/link): the live region announces the new count.
  await ochre.click();
  await expect(page).toHaveURL('/shop/madhubani-mithila?colour-family=ochre');
  const status = page.getByRole('status').filter({ hasText: /^Showing / });
  await expect(status).toHaveText(`Showing ${String(promised)} pieces.`);

  // Removing the chip announces again.
  await page.getByRole('link', { name: 'Remove filter: Ochre' }).click();
  await expect(status).toHaveText('Showing 19 pieces.');
});

test('the price facet is bands + numeric min/max, and the range OVERRIDES the bands (AC 10)', async ({
  page,
}) => {
  // Start with a band applied.
  await page.goto('/shop?price-band=under-3000');
  await expect(page.getByRole('link', { name: /^Remove filter: Under/ })).toBeVisible();

  // Apply a numeric range from the rail's form: the band disappears from the canonical URL.
  const rail = page.locator(RAIL);
  await rail.locator('input[name="price-min"]').fill('1500');
  await rail.locator('input[name="price-max"]').fill('9000');
  await rail.getByRole('button', { name: 'Apply price range' }).click();

  await expect(page).toHaveURL('/shop?price-max=9000&price-min=1500');
  const count = await shownCount(page);
  await expect(page.locator(CARD)).toHaveCount(Math.min(count, 24));

  // No dual-handle slider exists anywhere (§2.6 — WCAG 2.5.7/2.5.8).
  await expect(page.locator('input[type="range"]')).toHaveCount(0);
  await expect(page.locator('[role="slider"]')).toHaveCount(0);
});
