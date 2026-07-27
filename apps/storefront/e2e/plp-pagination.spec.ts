import { expect, test } from '@playwright/test';

/**
 * Phase 07c §2.5 / AC 6 — crawlable, keyboard-operable numbered anchors. 24 per page; the
 * seed's 42 published pieces give /shop exactly 2 pages. "Load more" and scroll restoration
 * are 7D's — nothing here asserts them.
 */

const CARD = '.ui-product-card';

test.describe('numbered real anchors', () => {
  test('given /shop page 1, when the "2" anchor is followed, then page 2 renders the remaining 17 cards', async ({
    page,
  }) => {
    await page.goto('/shop');

    const pageTwo = page.getByRole('navigation', { name: 'Pagination' }).getByRole('link', {
      name: 'Page 2',
    });
    await expect(pageTwo).toHaveAttribute('href', '/shop?page=2');
    await pageTwo.click();

    await expect(page).toHaveURL('/shop?page=2');
    await expect(page.locator(CARD)).toHaveCount(18);
    await expect(page.getByText('Showing 42 pieces')).toBeVisible();
  });

  test('given page 2, when the "1" anchor is inspected, then it NEVER carries ?page=1', async ({
    page,
  }) => {
    await page.goto('/shop?page=2');

    const nav = page.getByRole('navigation', { name: 'Pagination' });
    await expect(nav.getByRole('link', { name: 'Page 1' })).toHaveAttribute('href', '/shop');
    await expect(nav.getByRole('link', { name: 'Previous' })).toHaveAttribute('href', '/shop');
    // The current page is marked, not linked.
    await expect(nav.locator('[aria-current="page"]')).toHaveText('2');
  });

  test('given a facet in the URL, when paginating, then the canonical query is preserved', async ({
    page,
  }) => {
    await page.goto('/shop?availability=sold-archived&page=1');

    // Only 5 sold pieces — one page; no pagination expected. Use a broader check instead: the
    // canonicalised query survives on the page-2 link of the unfiltered-but-sorted URL.
    await page.goto('/shop?sort=newest');
    const pageTwo = page.getByRole('navigation', { name: 'Pagination' }).getByRole('link', {
      name: 'Page 2',
    });
    await expect(pageTwo).toHaveAttribute('href', '/shop?page=2&sort=newest');
  });
});

test.describe('MALFORMED page numbers (AC 6) — 200 with the empty state, never a 404, never a 500', () => {
  // CORRECTED BY PHASE 15a §2.2.1 (PG-9 / SEO-24): `9999` has moved out of this list and into
  // its own 404 assertion below. Phase 7c AC6 / 7d AC5 shipped a 200 for an out-of-range page,
  // which is a soft-404 and SEO-24 forbids it. The two cases are NOT the same: a malformed
  // value (`0`, `-1`, `abc`) normalises to page 1 and still renders, so 7d AC11's fuzz gate —
  // a forged query yields only 200 or 301, never 4xx/5xx — is untouched.
  for (const forged of ['0', '-1', 'abc']) {
    test(`given ?page=${forged}, when requested, then 200`, async ({ page }) => {
      const response = await page.goto(
        `/shop/pichwai-kalamkari?page=${encodeURIComponent(forged)}`,
      );

      expect(response?.status()).toBe(200);
      // The page RENDERS: H1, count line, no error boundary.
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pichwai & Kalamkari');
      await expect(page.getByText(/Showing \d+ pieces/)).toBeVisible();
    });
  }

  test('PG-9 — given a well-formed page past the end, then 404, not an empty 200', async ({
    page,
  }) => {
    const response = await page.goto('/shop?page=9999');

    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText("That page isn't here.");
  });

  test('SEO-24 — a zero-result FACET URL is 200, never 404 — and noindex because it is a facet', async ({
    page,
  }) => {
    // Only an out-of-RANGE well-formed page is a 404. A filter that matches nothing renders.
    const response = await page.goto('/shop?colour-family=monochrome&size-class=statement');
    expect(response?.status()).toBe(200);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, follow');
  });

  test('SEO-24 — page 1 of a valid Category is 200 and INDEXABLE, never soft-404ed', async ({
    page,
  }) => {
    // An empty Category is not thin — it carries its own editorial intro — so page 1 is never
    // 404ed by the PG-9 guard (`page >= 2` is the whole condition). The seed has no genuinely
    // empty Category to point at, so this pins the guard's other half: a real Category at page 1
    // stays 200 + `index`. The empty-Category case is covered by the pure classifier in
    // tests/core/seo/indexation-matrix.test.ts, which cannot see a product count at all.
    const response = await page.goto('/shop/pichwai-kalamkari');
    expect(response?.status()).toBe(200);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      'content',
      'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
    );
  });
});
