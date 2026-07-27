import { devices, expect, test } from '@playwright/test';

import { DAM_SKIP_REASON, damDeliversImages } from './_dam';

/**
 * Phase 07c §6 — the card against the NAMED seed fixtures (06b/07b): the badge is what the
 * customer can actually buy (AC 3), the Sold treatment sorts last (AC 4), money renders with
 * lakh grouping and an en dash (AC 7), and hover behaves (AC 9).
 */

const CARD = '.ui-product-card';

function cardFor(slug: string) {
  return `${CARD}:has(a[href="/products/${slug}"])`;
}

test.describe('the availability badge (AC 3, NN-02)', () => {
  test('given quantity 6 / reserved 2 / batch 12, when rendered, then "Small batch · 4 of 12 remaining" — never 6', async ({
    page,
  }) => {
    await page.goto('/shop/gond/gond-birds-and-beasts');

    const badge = page.locator(cardFor('gond-birds-giclee-run')).locator('.ui-badge');
    await expect(badge).toHaveText('Small batch · 4 of 12 remaining');
  });

  test('given 9 available of 12 (above the ≤5 truth threshold), when rendered, then "Small batch" with NO count (PRD §7.5, phase 9a ESC-01)', async ({
    page,
  }) => {
    // gond-night-sky-giclee-run lives on gond-narrative. (07c's version of this test pointed
    // at gond-birds-and-beasts and asserted toHaveCount(0) — which passed VACUOUSLY with the
    // card absent; the positive Small-batch assertion below cannot.)
    await page.goto('/shop/gond/gond-narrative');

    const card = page.locator(cardFor('gond-night-sky-giclee-run'));
    await expect(card).toHaveCount(1);
    const badge = card.locator('.ui-badge');
    await expect(badge).toHaveText('Small batch');
  });

  test('given 1 available, when rendered, then "Last one"', async ({ page }) => {
    await page.goto('/shop/pichwai-kalamkari/kalamkari-narrative');

    const badge = page.locator(cardFor('kalamkari-panel-giclee-run')).locator('.ui-badge');
    await expect(badge).toHaveText('Last one');
  });
});

test.describe('the Sold treatment (AC 4, canon §5.2)', () => {
  test('given /shop/madhubani-mithila with NO availability facet, when it renders, then the sold card is present, scrimmed, struck-but-visible and LAST', async ({
    page,
  }) => {
    await page.goto('/shop/madhubani-mithila');

    const last = page.locator(CARD).last();
    await expect(last).toHaveClass(/ui-product-card--sold/);
    await expect(last.locator('.ui-product-card__scrim')).toHaveCount(1);
    const badge = last.locator('.ui-badge');
    await expect(badge).toHaveText('Sold');
    await expect(badge).toHaveClass(/ui-badge--sold/);
    // Struck but STILL VISIBLE (hiding it reads as evasive).
    const price = last.locator('.ui-price');
    await expect(price).toHaveClass(/ui-price--struck/);
    await expect(price).toBeVisible();
    await expect(price).not.toHaveText('');
    // And every sold card sorts after every purchasable one.
    const soldFlags = await page
      .locator(CARD)
      .evaluateAll((cards) =>
        cards.map((card) => card.classList.contains('ui-product-card--sold')),
      );
    const firstSold = soldFlags.indexOf(true);
    expect(firstSold).toBeGreaterThan(-1);
    expect(soldFlags.slice(firstSold).every(Boolean)).toBe(true);
  });
});

test.describe('money on the card (AC 7)', () => {
  test('given the ₹1,20,000 fixture, when rendered, then Indian lakh grouping', async ({
    page,
  }) => {
    await page.goto('/shop/pichwai-kalamkari');

    await expect(
      page.locator(cardFor('srinathji-at-sharad-purnima')).locator('.ui-price'),
    ).toHaveText('₹1,20,000');
  });

  test('given the two-variant fixture, when rendered, then an en-dash range — not a hyphen', async ({
    page,
  }) => {
    await page.goto('/shop/madhubani-mithila/mithila-kohbar-ritual');

    const price = page.locator(cardFor('a-kohbar-painted-to-order')).locator('.ui-price');
    await expect(price).toHaveText('₹3,200 – ₹4,800');
  });
});

test.describe('hover (AC 9) — desktop, pointer: fine', () => {
  test('given a 2+ image card, when hovered, then the second image cross-fades in over motion.base and the image scales 1.02', async ({
    page,
  }) => {
    test.skip(!(await damDeliversImages(page.request)), DAM_SKIP_REASON);
    await page.goto('/shop/gond/gond-birds-and-beasts');

    const card = page.locator(cardFor('hornbill-in-the-flame-tree'));
    const hover = card.locator('.ui-product-card__hover');
    await expect(hover).toHaveCount(1);
    // UX-002: the second image's URL is NOT applied (and so not fetched) before hover.
    await expect(hover).toHaveCSS('background-image', 'none');
    await expect(hover).toHaveCSS('opacity', '0');

    await card.locator('a').hover();
    await expect(hover).toHaveCSS('opacity', '1');
    await expect(hover).toHaveCSS('background-image', /url\(/);
    await expect(card.locator('.ui-product-card__image')).toHaveCSS(
      'transform',
      'matrix(1.02, 0, 0, 1.02, 0, 0)',
    );
  });

  test('given prefers-reduced-motion: reduce, when hovered, then NO scale and no fade animation', async ({
    page,
  }) => {
    test.skip(!(await damDeliversImages(page.request)), DAM_SKIP_REASON);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/shop/gond/gond-birds-and-beasts');

    const card = page.locator(cardFor('hornbill-in-the-flame-tree'));
    await card.locator('a').hover();
    await expect(card.locator('.ui-product-card__image')).toHaveCSS('transform', 'none');
    await expect(card.locator('.ui-product-card__hover')).toHaveCSS('transition-duration', '0s');
  });
});

test.describe('touch (AC 9) — pointer: coarse', () => {
  // `devices['Pixel 5']` carries defaultBrowserType, which a describe-level use() may not
  // change — strip it and keep the emulation (viewport, touch, mobile, UA).
  const pixel5 = { ...devices['Pixel 5'] };
  delete (pixel5 as Partial<typeof pixel5>).defaultBrowserType;
  test.use(pixel5);

  test('given a touch device, when a card is tapped once, then it NAVIGATES — no hover emulation, no tap-to-reveal', async ({
    page,
  }) => {
    await page.goto('/shop/gond/gond-birds-and-beasts');

    const link = page.locator(cardFor('hornbill-in-the-flame-tree')).locator('a');
    await link.tap();
    await page.waitForURL('/products/hornbill-in-the-flame-tree');
    expect(new URL(page.url()).pathname).toBe('/products/hornbill-in-the-flame-tree');
  });
});
