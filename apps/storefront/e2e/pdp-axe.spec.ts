import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

/**
 * Phase 08b AC 7 — zero critical/serious axe violations on the PDP — plus the §2.1 summary
 * modules the phase renders: title, subtitle, piece-code / edition line, the colour-fidelity
 * note and the condensed breadcrumb.
 */

const FLAGSHIP = '/products/the-tree-of-life-at-first-light'; // ONE_OF_A_KIND, 8 shots
const EDITIONED = '/products/tree-of-life-giclee-no-1'; // Edition of 12 · No. 1

// 16×16, not 1×1 — naturalWidth is density-corrected (see pdp-gallery.spec.ts).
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

test('given the flagship PDP on desktop, when axe runs, then zero critical/serious violations', async ({
  page,
}) => {
  await stubMediaHost(page);
  await page.goto(FLAGSHIP);
  await assertNoSeriousAxeViolations(page, `${FLAGSHIP} (desktop)`);
});

test('given the degraded PDP (media host dead), when axe runs, then still zero critical/serious violations', async ({
  page,
}) => {
  await page.route('https://res.cloudinary.com/**', (route) => route.abort());
  await page.goto(FLAGSHIP);
  // 15e: the degraded slide is the designed placeholder motif in the exact aspect box — the
  // 8b "linen block with the alt text inside" is gone, because alt text is an attribute.
  await expect(page.locator('.ui-gallery__frame .ui-image-frame__motif').first()).toBeVisible();
  await assertNoSeriousAxeViolations(page, `${FLAGSHIP} (degraded)`);
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('given the flagship PDP on mobile, when axe runs, then zero critical/serious violations', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(FLAGSHIP);
    await assertNoSeriousAxeViolations(page, `${FLAGSHIP} (mobile)`);
  });
});

test('the summary block: one H1, the subtitle, the piece code line and the colour-fidelity note', async ({
  page,
}) => {
  await stubMediaHost(page);
  await page.goto(FLAGSHIP);

  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('h1')).toHaveText('The Tree of Life at First Light');
  await expect(
    page.getByText('The signature Madhubani tree, painted over three weeks'),
  ).toBeVisible();

  // §7.3: the piece code Julian will quote — never a UUID (DM-03).
  await expect(page.getByText(/^Piece LO-P-\d{4}$/)).toBeVisible();

  // §7.2.3 in its Paintings form (AMENDMENT-02: the wool copy patterns are retired).
  const note = page.locator('.ui-pdp__colour-note');
  await expect(note).toContainText('On colour.');
  await expect(note).toContainText(
    'This was photographed in north daylight, on a colour-managed screen, with no filter and no grading.',
  );
  await expect(note).not.toContainText('Wool');
  await expect(note.locator('a[href="#ask"]')).toHaveText('ask me for a photo in daylight');

  // §7.30: the trail is the leaf Category and its parent, current crumb not a link.
  const crumbs = page.locator('nav[aria-label="Breadcrumb"]');
  await expect(crumbs.locator('a[href="/shop"]')).toHaveText('Shop');
  await expect(crumbs.locator('a[href="/shop/madhubani-mithila"]')).toHaveText(
    'Madhubani / Mithila',
  );
  await expect(crumbs.locator('a[href="/shop/madhubani-mithila/mithila-tree-of-life"]')).toHaveText(
    'Tree of Life & Nature',
  );
  await expect(crumbs.locator('[aria-current="page"]')).toHaveText(
    'The Tree of Life at First Light',
  );
});

test('an editioned product shows the edition line, not the piece code (§7.3, the phase file’s "or")', async ({
  page,
}) => {
  await stubMediaHost(page);
  await page.goto(EDITIONED);
  // Re-cut by phase 9b (deliberately): the string now ALSO appears as the §7.5 editioned
  // BADGE (`Edition of 12 · No. 1` is that row's exact badge copy), so the bare getByText
  // is ambiguous. Phase 8's §7.3 edition LINE (accent micro) renders exactly once — it
  // moved into the buy box's edition strip.
  await expect(page.locator('.ui-edition-strip p').first()).toHaveText('Edition of 12 · No. 1');
  await expect(page.getByText(/^Piece LO-P-/)).toHaveCount(0);
});
