import { execFileSync } from 'node:child_process';

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

/**
 * Phase 9c — the interactive buy box: the variant selector (§7.7.2/§7.7.3), the quantity
 * stepper (§7.7.1) and the sticky mobile buy bar (§7.29). The three-variant fixture is
 * `churning-of-the-ocean-print-run` (9a §2.4): `30x40-cm-unframed` (default, ₹5,200,
 * qty 3) · `30x40-cm-oak-frame` (₹7,600, qty 0 — the out-of-stock chip) ·
 * `56x76-cm-unframed` (₹8,800, qty 2); 56×76 oak DOES NOT EXIST.
 *
 * Two tests mutate the 30x40 InventoryItem and restore in `finally` (the 9b pattern) —
 * a parallel spec observing the flip window can flake once; the standing re-run posture
 * applies. The suite is `fullyParallel`, so this file OPTS BACK into in-order, one-worker
 * execution (`mode: 'default'`) — its own tests must never race their own DB mutations.
 */

test.describe.configure({ mode: 'default' });

const VARIANTS = 'churning-of-the-ocean-print-run';
const OOAK = 'the-churning-of-the-ocean'; // single default variant, ONE_OF_A_KIND
const SOLD = 'hanuman-carries-the-mountain'; // SOLD_ARCHIVED with soldAt; no other spec mutates it

const SIZE_LARGE = '56 x 76 cm';

function psql(sql: string): string {
  return execFileSync(
    'docker',
    [
      'exec',
      'bua-postgres-1',
      'psql',
      '-p',
      '55432',
      '-U',
      'bua',
      '-d',
      'bua',
      '-v',
      'ON_ERROR_STOP=1',
      '-Atc',
      sql,
    ],
    { encoding: 'utf8' },
  ).trim();
}

/** Set (quantity, reservedQuantity) on one variant of the three-variant fixture. */
function setStock(variantSlug: string, quantity: number, reserved: number): void {
  psql(
    `UPDATE "InventoryItem" SET "quantity" = ${String(quantity)}, "reservedQuantity" = ${String(reserved)}
      WHERE "variantId" = (SELECT v."id" FROM "ProductVariant" v
        JOIN "Product" p ON p."id" = v."productId"
        WHERE p."slug" = '${VARIANTS}' AND v."variantSlug" = '${variantSlug}')`,
  );
}

const STUB_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGN4cf8SSYhhVMOohuGrAQCctpkfJQdk1QAAAABJRU5ErkJggg==',
  'base64',
);

async function stubMediaHost(page: Page): Promise<void> {
  await page.route('https://res.cloudinary.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: STUB_PNG }),
  );
}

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

/** Cumulative layout shift since navigation, excluding input-adjacent entries (the metric). */
async function measureCls(page: Page, settleMs = 800): Promise<number> {
  return page.evaluate(
    (settle) =>
      new Promise<number>((resolve) => {
        let total = 0;
        type LayoutShift = PerformanceEntry & { value: number; hadRecentInput: boolean };
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as LayoutShift[]) {
            if (!entry.hadRecentInput) total += entry.value;
          }
        });
        observer.observe({ type: 'layout-shift', buffered: true });
        setTimeout(() => {
          observer.disconnect();
          resolve(total);
        }, settle);
      }),
    settleMs,
  );
}

const price = (page: Page) => page.locator('[data-testid="pdp-price"]');
const badge = (page: Page) => page.locator('[data-testid="pdp-badge"]');
// D1 (14g): M1 is enquiry-only. `addToCart` survives only so its ABSENCE can be asserted.
const addToCart = (page: Page) => page.locator('[data-testid="add-to-cart"]');
const enquiryCta = (page: Page) => page.locator('[data-testid="enquiry-cta"]');
const statusRegion = (page: Page) => page.locator('[data-testid="buybox-status"]');
const dynamicZone = (page: Page) => page.locator('[data-testid="buybox-dynamic"]');
const stickyBar = (page: Page) => page.locator('[data-testid="sticky-buy-bar"]');
const quantityField = (page: Page) => page.getByRole('textbox', { name: 'Quantity' });

test.describe('AC 1 — a single hidden Default variant shows NO selector', () => {
  test('given the one-of-one PDP, then no variant selector and no quantity control exist at all', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${OOAK}`);
    await expect(page.locator('[data-testid="buy-box"]')).toBeVisible();
    await expect(page.locator('[data-testid="variant-selector"]')).toHaveCount(0);
    // AC 5: ONE_OF_A_KIND renders no quantity control — quantity is fixed at 1 (§7.7.1).
    await expect(page.locator('[data-testid="quantity-stepper"]')).toHaveCount(0);
  });
});

test.describe('AC 2 — the atomic variant update (AC-PDP-18, less dimensions/weight/gallery — see the 9c report)', () => {
  test('given the three-variant PDP, when a chip is clicked, then URL, price, SKU, badge, sub-line, CTA move in one paint with NO navigation, announced once, CLS = 0', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${VARIANTS}`);
    await expect(price(page)).toContainText('₹5,200'); // cheapest available preselected
    await expect(dynamicZone(page)).toHaveAttribute('data-selected-sku', 'PK-CHN-P30');

    // A reload would destroy this marker — its survival proves no navigation happened.
    await page.evaluate(() => {
      (window as Window & { __pdpMarker?: number }).__pdpMarker = 42;
    });

    await page.getByRole('button', { name: SIZE_LARGE, exact: true }).click();

    await expect(page).toHaveURL(new RegExp(`/products/${VARIANTS}\\?variant=56x76-cm-unframed$`));
    await expect(price(page)).toContainText('₹8,800');
    await expect(dynamicZone(page)).toHaveAttribute('data-selected-sku', 'PK-CHN-P56');
    await expect(dynamicZone(page)).toHaveAttribute('data-selected-variant', '56x76-cm-unframed');
    await expect(badge(page)).toHaveText('Small batch'); // still LIMITED_STOCK, batchSize null
    await expect(addToCart(page)).toHaveCount(0); // D1
    await expect(enquiryCta(page)).toHaveText('Enquire about this piece');
    // Announced exactly once, in the ONE polite region (AC-PDP-26).
    await expect(statusRegion(page)).toHaveText('Selected 56 by 76 cm, unframed. ₹8,800.');
    await expect(page.locator('[role="status"]').filter({ hasText: 'Selected' })).toHaveCount(1);

    const marker = await page.evaluate(
      () => (window as Window & { __pdpMarker?: number }).__pdpMarker,
    );
    expect(marker).toBe(42); // no reload, no navigation event

    // The canonical NEVER gains ?variant= (§7.7.2, SEO-016).
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      new RegExp(`/products/${VARIANTS}$`),
    );

    const cls = await measureCls(page);
    expect(cls).toBeLessThanOrEqual(0.01);
  });

  test('given ?variant= on load, then the chip is preselected; given ?variant=nonsense, then graceful fallback, never a 404', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${VARIANTS}?variant=56x76-cm-unframed`);
    await expect(page.getByRole('button', { name: SIZE_LARGE, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(price(page)).toContainText('₹8,800');

    const response = await page.goto(`/products/${VARIANTS}?variant=nonsense`);
    expect(response?.status()).toBe(200);
    await expect(price(page)).toContainText('₹5,200'); // the cheapest available variant
  });
});

test.describe('AC 3 — the out-of-stock chip is SELECTABLE (§7.7.3, AC-PDP-17)', () => {
  test('given the qty-0 oak frame, then the chip is not disabled, not aria-disabled, keyboard-selectable — the selection is captured with ZERO add-to-cart (D1)', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${VARIANTS}`);
    const chip = page.getByRole('button', { name: 'Oak frame, sold out' });
    await expect(chip).toBeVisible();
    await expect(chip).toBeEnabled();
    await expect(chip).not.toHaveAttribute('aria-disabled');
    // §7.7.2 (frame row): the price delta prints ON the button.
    await expect(chip).toHaveText('Oak frame (+₹2,400)');

    await chip.focus();
    await page.keyboard.press('Enter');

    // D1: the waitlist is phase 41; the CTA is the enquiry link in every state.
    await expect(enquiryCta(page)).toHaveText('Enquire about this piece');
    await expect(addToCart(page)).toHaveCount(0); // the control is nowhere in the DOM
    await expect(page).toHaveURL(/\?variant=30x40-cm-oak-frame$/);
    await expect(price(page)).toContainText('₹7,600');
    await assertNoSeriousAxeViolations(page, `${VARIANTS} (out-of-stock variant selected)`);
  });
});

test.describe('AC 4 — the combination that does not exist (§7.7.3)', () => {
  test('given 56×76 selected, then the oak chip is aria-disabled, focusable, does nothing and explains itself', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${VARIANTS}?variant=56x76-cm-unframed`);
    const chip = page.getByRole('button', { name: `Oak frame, not made in ${SIZE_LARGE}` });
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAttribute('aria-disabled', 'true');
    // Focusable and NOT `disabled` (§7.7.3) — the DOM property, not the aria state.
    expect(await chip.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
    await chip.focus();
    await expect(chip).toBeFocused();
    await page.keyboard.press('Enter');
    // Activating does nothing: the selection did not move…
    await expect(dynamicZone(page)).toHaveAttribute('data-selected-variant', '56x76-cm-unframed');
    await expect(price(page)).toContainText('₹8,800');
    // …and the quiet inline line explains, with the commission link.
    const note = page.locator('[data-testid="not-made-note"]');
    await expect(note).toHaveText(
      new RegExp(`^I don't make Oak frame in ${SIZE_LARGE}\\. Commission one\\?$`),
    );
    // D1 (14g): /commissions/request is phase 43 (M4) — the invitation lands on the contact
    // page, carrying the piece, like every other enquiry CTA on the site.
    await expect(note.locator('a')).toHaveAttribute('href', `/pages/contact?ref=${VARIANTS}`);
  });
});

test.describe('AC 6/7 — the stepper ceiling comes from available, never raw quantity (AC-PDP-05a)', () => {
  // D1 (phase 14g): a stepper with no cart is dead UI, so NONE renders in M1 — in any state, at
  // any stock level. The ceiling contract itself (quantityMax = available, the clamp line, the
  // trade line) is unchanged and is proven against the real component in
  // `tests/ui/pdp/quantity-stepper.test.tsx`; phase 17 restores this browser-level coverage when
  // it wires the cart and the server-side clamp.
  test('given quantity 8 / reserved 6 — the state that WOULD have shown a stepper — then no quantity control renders at all', async ({
    page,
  }) => {
    await stubMediaHost(page);
    setStock('30x40-cm-unframed', 8, 6);
    try {
      await page.goto(`/products/${VARIANTS}`);
      await expect(price(page)).toContainText('₹5,200');
      await expect(page.locator('[data-testid="quantity-stepper"]')).toHaveCount(0);
      await expect(quantityField(page)).toHaveCount(0);
      await expect(enquiryCta(page)).toBeVisible();
    } finally {
      setStock('30x40-cm-unframed', 3, 0);
    }
  });

  test('given reservedQuantity = quantity, then NO stepper at all — no -1, no crash, the enquiry CTA', async ({
    page,
  }) => {
    await stubMediaHost(page);
    setStock('30x40-cm-unframed', 8, 8);
    try {
      const response = await page.goto(`/products/${VARIANTS}?variant=30x40-cm-unframed`);
      expect(response?.status()).toBe(200);
      await expect(page.locator('[data-testid="quantity-stepper"]')).toHaveCount(0);
      await expect(addToCart(page)).toHaveCount(0);
      await expect(enquiryCta(page)).toBeVisible(); // D1
    } finally {
      setStock('30x40-cm-unframed', 3, 0);
    }
  });

  // D1: the trade line lives inside the stepper, so it does not render either — and it must not,
  // because it links to `/trade`, which is phase 43 (M4). Phase 17 brings both back together.
  test('given the qty-2 variant, then neither the stepper nor its /trade line is anywhere in the DOM', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${VARIANTS}?variant=56x76-cm-unframed`);
    await expect(page.locator('[data-testid="quantity-stepper"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="trade-line"]')).toHaveCount(0);
    expect(await page.content()).not.toContain('href="/trade"');
  });
});

test.describe('AC 8 — the sticky mobile buy bar (§7.29, WCAG 2.4.11)', () => {
  test.describe('at 360×640', () => {
    test.use({ viewport: { width: 360, height: 640 } });

    test('given the PDP, then the bar is absent on first paint, appears once the CTA scrolls out, and hides again', async ({
      page,
    }) => {
      await stubMediaHost(page);
      await page.goto(`/products/${VARIANTS}`);
      await expect(enquiryCta(page)).toHaveCount(1); // D1: the buy box's one control
      await expect(stickyBar(page)).toHaveCount(0); // §7.29: never on first paint

      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await expect(stickyBar(page)).toBeVisible();
      // D1: the bar mirrors the CURRENT CTA state — which in M1 is the enquiry CTA, in
      // every state — same price. It keeps its own test id so "which bar control?" stays
      // answerable; the bar SURVIVES (good UX), only its purchase control is gone.
      await expect(stickyBar(page).locator('[data-testid="sticky-bar-enquiry"]')).toHaveText(
        'Enquire about this piece',
      );
      await expect(stickyBar(page)).toContainText('₹5,200');

      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(stickyBar(page)).toHaveCount(0); // CTA back in view → the bar yields
    });

    test('given the bar is visible, then tabbing to the last buy-box focusable leaves it fully visible (WCAG 2.4.11)', async ({
      page,
    }) => {
      await stubMediaHost(page);
      await page.goto(`/products/${VARIANTS}`);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await expect(stickyBar(page)).toBeVisible();

      // The returns-policy link sits BELOW the CTA in the flow — focusing it scrolls it
      // into view with scroll-margin-bottom: var(--sticky-bar-height) applied.
      const returnsLink = page.locator('[data-testid="returns-one-liner"] a');
      await returnsLink.focus();
      await expect(returnsLink).toBeFocused();
      const linkBox = await returnsLink.boundingBox();
      const barBox =
        (await stickyBar(page).count()) > 0 ? await stickyBar(page).boundingBox() : null;
      expect(linkBox).not.toBeNull();
      if (barBox !== null && linkBox !== null) {
        // Not even partially obscured: the focused element sits fully above the bar.
        expect(linkBox.y + linkBox.height).toBeLessThanOrEqual(barBox.y + 1);
      }
    });

    test('given the phase-8 lightbox opens (dialog:modal), then the bar hides — the platform signal, no second store', async ({
      page,
    }) => {
      await stubMediaHost(page);
      await page.goto(`/products/${VARIANTS}`);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await expect(stickyBar(page)).toBeVisible();

      // Open the lightbox WITHOUT scrolling (a scroll would hide the bar for the wrong
      // reason): dispatch the real trigger's click programmatically.
      await page.evaluate(() => {
        document.querySelector<HTMLButtonElement>('.ui-gallery__open[tabindex="0"]')?.click();
      });
      await expect(page.locator('dialog[open]')).toBeVisible();
      await expect(stickyBar(page)).toBeHidden(); // :root:has(dialog:modal) rule

      await page.keyboard.press('Escape');
      // Close returns focus to the trigger at the page top (8c AC 3) — the resulting
      // scroll brings the CTA back into view, so the bar correctly stays away here.
      await expect(page.locator('dialog[open]')).toHaveCount(0);
    });

    test('given the sold PDP, then the bar carries the enquiry link and NO add-to-cart control (§7.29, D1)', async ({
      page,
    }) => {
      await stubMediaHost(page);
      await page.goto(`/products/${SOLD}`);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await expect(stickyBar(page)).toBeVisible();
      await expect(stickyBar(page).locator('[data-testid="sticky-bar-enquiry"]')).toHaveText(
        'Enquire about this piece',
      );
      await expect(addToCart(page)).toHaveCount(0); // page-wide, bar included
      await assertNoSeriousAxeViolations(page, `${SOLD} (mobile, sticky bar visible)`);
    });

    test('given prefers-reduced-motion, then the bar does not slide — opacity only', async ({
      page,
    }) => {
      await stubMediaHost(page);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto(`/products/${VARIANTS}`);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await expect(stickyBar(page)).toBeVisible();
      const animation = await stickyBar(page).evaluate((element) => {
        const style = window.getComputedStyle(element);
        return { name: style.animationName, duration: style.animationDuration };
      });
      expect(animation.name).toBe('ui-sticky-bar-fade'); // never the translate keyframes
      expect(animation.duration).toBe('0s'); // the §5 duration tokens zero out too
    });

    test('given the bar is visible, then axe still reports zero critical/serious violations', async ({
      page,
    }) => {
      await stubMediaHost(page);
      await page.goto(`/products/${VARIANTS}`);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await expect(stickyBar(page)).toBeVisible();
      await assertNoSeriousAxeViolations(page, `${VARIANTS} (mobile, sticky bar visible)`);
    });
  });

  test('given a DESKTOP viewport, then there is NO sticky bar at any scroll position (§7.29)', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${VARIANTS}`);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    // Give any (wrong) mount a beat to happen, then assert it never did.
    await page.waitForTimeout(400);
    await expect(stickyBar(page)).toHaveCount(0);
  });
});

test.describe('AC 10 — axe on the three-variant fixture (the five availability fixtures are pdp-availability.spec.ts)', () => {
  // D1 (14g): the stepper is gone from every state, so the fixture on screen is the selector
  // plus the enquiry CTA. Axe still runs over exactly the surface that ships.
  test('given the three-variant PDP with the selector and the enquiry CTA on screen, then zero critical/serious violations', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${VARIANTS}`);
    await expect(page.locator('[data-testid="variant-selector"]')).toBeVisible();
    await expect(enquiryCta(page)).toBeVisible();
    await assertNoSeriousAxeViolations(page, VARIANTS);
  });
});
