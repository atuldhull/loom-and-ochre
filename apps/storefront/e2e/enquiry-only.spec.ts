import { expect, test, type APIRequestContext } from '@playwright/test';

/**
 * GATE 1 (phase 14g §3.1) — THE PURCHASE-AFFORDANCE GATE, OVER THE REAL RENDERED HTML.
 *
 * 13b's home.spec.ts already asserted `curl / | grep -ci "add to cart"` returns 0. §3.1 extends
 * that gate to the PDP and the PLP and adds three phrases — `add to bag`, `buy now`, `checkout`.
 * This file is that extension, run the way the deviation states it: over the bytes the server
 * sends, for every availability state the catalogue can be in, not over a component in jsdom.
 * (`tests/ui/enquiry-only.test.tsx` is the unit-level half, and runs on every `pnpm test`.)
 *
 * M1's promise, restated: nobody can buy anything. There is no cart, no checkout, no payment,
 * no account, no wishlist, no waitlist, no commission form. A control that says otherwise is a
 * lie told to a visitor, and one that survives review because everyone reads the diff and not
 * the page. This spec reads the page.
 */

/** §3.1's four phrases. `checkout` is included deliberately — there is no checkout in M1. */
const BANNED = ['add to cart', 'add to bag', 'buy now', 'checkout'] as const;

/** One slug per availability state the seed carries (the 9b/9c fixture set). */
const PDPS = {
  oneOfAKind: 'the-churning-of-the-ocean',
  editioned: 'tree-of-life-giclee-no-7',
  smallBatch: 'tree-of-life-giclee-print-run',
  madeToOrderSlots: 'a-small-godna-study-to-order',
  madeToOrderFull: 'a-lotus-pichwai-to-order',
  sold: 'raja-salhesh-in-procession',
  variants: 'churning-of-the-ocean-print-run',
} as const;

async function assertNoPurchaseAffordance(request: APIRequestContext, path: string): Promise<void> {
  const response = await request.get(path);
  expect(response.status(), `${path} must render`).toBe(200);
  const html = (await response.text()).toLowerCase();
  for (const phrase of BANNED) {
    expect(html, `${path} must not contain "${phrase}"`).not.toContain(phrase);
  }
  // The controls themselves, by test id — a renamed label must not smuggle one back in.
  expect(html, `${path} must not carry an add-to-cart control`).not.toContain(
    'data-testid="add-to-cart"',
  );
  expect(html, `${path} must not carry a quantity stepper`).not.toContain(
    'data-testid="quantity-stepper"',
  );
}

test.describe('D1 — no purchase affordance anywhere in the rendered HTML', () => {
  test('given the homepage, then none of the four phrases and no purchase control', async ({
    request,
  }) => {
    await assertNoPurchaseAffordance(request, '/');
  });

  test('given the PLP (all three shapes), then none of the four phrases and no purchase control', async ({
    request,
  }) => {
    for (const path of ['/shop', '/shop/madhubani-mithila', '/shop/gond/gond-birds-and-beasts']) {
      await assertNoPurchaseAffordance(request, path);
    }
  });

  test('given EVERY PDP availability state, then none of the four phrases and no purchase control', async ({
    request,
  }) => {
    for (const slug of Object.values(PDPS)) {
      await assertNoPurchaseAffordance(request, `/products/${slug}`);
    }
  });

  test('given every PDP, then the ONE control it does carry is an enquiry link to the contact page carrying the piece', async ({
    request,
  }) => {
    for (const slug of Object.values(PDPS)) {
      const html = await request.get(`/products/${slug}`).then((response) => response.text());
      expect(html, `${slug} must offer an enquiry CTA`).toContain('data-testid="enquiry-cta"');
      expect(html, `${slug}'s enquiry CTA must carry the piece`).toContain(
        `href="/pages/contact?ref=${slug}"`,
      );
      expect(html).toContain('Enquire about this piece');
    }
  });
});

test.describe('D1 — the chrome carries no dead affordance', () => {
  test('given any page, then the header has no cart, wishlist or search control', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('header a[href="/cart"]')).toHaveCount(0);
    await expect(page.locator('header a[href="/wishlist"]')).toHaveCount(0);
    await expect(page.locator('header a[href="/commissions"]')).toHaveCount(0);
    await expect(page.locator('header a[href="/collections"]')).toHaveCount(0);
    await expect(page.locator('header [aria-label="Search"]')).toHaveCount(0);
    await expect(page.locator('header [aria-label="Cart"]')).toHaveCount(0);
  });

  test('given the 404 page, then every recovery link it offers actually resolves', async ({
    page,
    request,
  }) => {
    const response = await page.goto('/no-such-page-14g');
    expect(response?.status()).toBe(404);
    const hrefs = await page
      .locator('main a[href^="/"]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href') ?? ''));
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) {
      const status = await request.get(href).then((result) => result.status());
      expect(status, `the 404 page's recovery link ${href} must not itself 404`).toBe(200);
    }
  });
});
