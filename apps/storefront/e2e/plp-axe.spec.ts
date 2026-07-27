import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/**
 * Phase 07c AC 11 — zero critical/serious axe violations on the three listing shapes, plus
 * the keyboard basics: the whole page tabs, and the focus ring is the tokens.css one.
 */

async function assertNoSeriousAxeViolations(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();

  const blocking = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious',
  );

  expect(
    blocking.map((violation) => `${violation.id}: ${violation.help}`),
    `axe found critical/serious violations on ${label}`,
  ).toEqual([]);
}

// '/shop?page=2' joined the set in phase 7D (AC 13): the paginated PLP now carries the sort
// control and the Load-more island, and it must stay as clean as page 1.
// The faceted URL joined in 7E (AC 11): six applied values ⇒ six chips + the rail's selected
// states + the notices region, all live at once.
for (const path of [
  '/shop',
  '/shop/madhubani-mithila',
  '/shop/gond/gond-birds-and-beasts',
  '/shop?page=2',
  '/shop?availability=one-of-a-kind&colour-family=indigo,ochre&material=handmade-paper&size-class=medium,small',
]) {
  test(`given ${path}, when axe runs, then zero critical/serious violations`, async ({ page }) => {
    await page.goto(path);
    await assertNoSeriousAxeViolations(page, path);
  });
}

test('given a card link, when focused by keyboard, then the focus ring is visible (2px, focus.ring)', async ({
  page,
}) => {
  await page.goto('/shop/gond/gond-birds-and-beasts');

  const link = page.locator('.ui-product-card__link').first();
  await link.focus();
  const outline = await link.evaluate((element) => {
    const style = getComputedStyle(element);
    return { width: style.outlineWidth, style: style.outlineStyle };
  });
  expect(outline.style).toBe('solid');
  expect(outline.width).toBe('2px');
});

test('given the pagination anchors, when measured, then every target is at least 24×24 CSS px', async ({
  page,
}) => {
  await page.goto('/shop');

  const nav = page.getByRole('navigation', { name: 'Pagination' });
  const boxes = await nav.getByRole('link').evaluateAll((links) =>
    links.map((link) => {
      const rect = link.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    }),
  );
  expect(boxes.length).toBeGreaterThan(0);
  for (const box of boxes) {
    expect(box.width).toBeGreaterThanOrEqual(24);
    expect(box.height).toBeGreaterThanOrEqual(24);
  }
});

test('given the 7E facet controls, when measured, then chips are ≥24px and swatch chips ≥44px (AC 11)', async ({
  page,
}) => {
  await page.goto('/shop?colour-family=indigo,ochre&material=handmade-paper');

  const chips = await page
    .locator('[data-slot="applied-chips"] a')
    .evaluateAll((links) => links.map((link) => link.getBoundingClientRect().height));
  expect(chips.length).toBeGreaterThanOrEqual(3); // 3 value chips + Clear all
  for (const height of chips) expect(height).toBeGreaterThanOrEqual(24);

  // The colour-family swatch chips: ≥ 44×44 (§2.6 — FLOW-02's swatch floor).
  const swatches = await page
    .locator('.ui-facet-rail .ui-facet-option--swatch')
    .evaluateAll((controls) => controls.map((control) => control.getBoundingClientRect().height));
  expect(swatches.length).toBeGreaterThan(0);
  for (const height of swatches) expect(height).toBeGreaterThanOrEqual(44);
});
