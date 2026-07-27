import { execFileSync } from 'node:child_process';

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

/**
 * Phase 9b — the buy box walked across the five `AvailabilityType`s, diffed against a
 * string table copied from PRD §7.5 (badges + sub-lines, `·` = U+00B7) and §7.6 (the
 * delivery shapes — the words are locked, the dates are computed). Plus: the sold
 * treatment (AC 7), the LIMITED_STOCK-at-zero floor (AC 3), variant preselection and the
 * graceful `?variant=` fallback (AC 11), the per-request flip (AC 10), the 360×640 fold
 * (AC 6a / FR-PDP-001 §3.1.3) and axe on every fixture (AC 13).
 *
 * DB fixtures run through the dev stack's own psql (the 8b pattern): each mutating test
 * builds its OWN fixture and restores in `finally`. The PRE_ORDER fixture is a temporary
 * flip of `festival-elephants-giclee-run` (the seed carries 0 PRE_ORDER rows — AMENDMENT-02
 * §5's mix); the AC 10 flip uses `the-churning-of-the-ocean` (no other spec asserts on
 * either slug). A parallel PLP spec observing the flip window could flake — the standing
 * re-run posture applies.
 *
 * The dev server resolves the §7.6.2 destination from `x-vercel-ip-country`, defaulting to
 * IN (the INR-only launch market) — so the positive date-range shapes render with no header,
 * and an unknown country header exercises the verbatim SHIP_DATE_ONLY sentence live.
 */

const OOAK = 'the-churning-of-the-ocean'; // ONE_OF_A_KIND, qty 1, Piece LO-P-0031
const EDITIONED = 'tree-of-life-giclee-no-7'; // Edition of 12 · No. 7
const LS_COUNT = 'tree-of-life-giclee-print-run'; // 4 of 12 (batchSize 12)
const LS_LAST = 'kalamkari-panel-giclee-run'; // quantity 1 → Last one
const MTO_SLOTS = 'a-small-godna-study-to-order'; // exactly 4 slots left this month
const MTO_FULL = 'a-lotus-pichwai-to-order'; // capacity 1, month full → next month
const SOLD = 'raja-salhesh-in-procession'; // SOLD_ARCHIVED with soldAt
const VARIANTS = 'churning-of-the-ocean-print-run'; // 3 variants; oak frame qty 0
const PREORDER = 'festival-elephants-giclee-run'; // flipped to PRE_ORDER inside its test

/** PRD §7.5, copied character-for-character (the table, not the component's constants). */
const PRD_7_5 = {
  oneOfOneBadge: 'One of one',
  oneOfOneSubLine:
    'There is one of these and there will not be another. A similar piece can be commissioned, but it will not be this one.',
  editionBadge: 'Edition of 12 · No. 7',
  editionSubLine: 'Signed and numbered on the back. Eleven others exist; none is identical.',
  smallBatchCountBadge: 'Small batch · 4 of 12 remaining',
  smallBatchSubLine:
    'Made in one dye lot. When this lot is gone, the next will be a close sibling, not an identical twin.',
  lastOneBadge: 'Last one',
  lastOneSubLine: 'This is the last of this lot.',
  madeToOrderSubLine: 'I start making this after you order. It is not sitting on a shelf.',
  preOrderBadge: 'Pre-order · releases 14 Aug',
  preOrderSubLine:
    'This is already made (or already scheduled). You are buying it before it is released on 14 August.',
  soldBadge: 'Sold',
} as const;

/** §7.6.2 row 4, verbatim — the ships-by-only sentence (dates computed, words locked). */
const SHIP_DATE_ONLY_SHAPE =
  /^Ships by \d{1,2} [A-Z][a-z]{2}\. \[Enter your pincode\] for an arrival date\.$/;

/** §7.6.1 shapes — `→` between clauses, a date RANGE (en dash), never a speed. */
const SHIPS_BY_SHAPE = /^Ships by \d{1,2} [A-Z][a-z]{2} → arrives .+–.+\.$/;
const MADE_BY_SHAPE = /Made by \d{1,2} [A-Z][a-z]{2} → arrives .+–.+\.$/;
const RELEASES_SHAPE = /^Releases 14 Aug → arrives .+–.+\.$/;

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

/** The month name (en, long) of the current Asia/Kolkata civil date + `offset` months. */
function istMonthName(offset = 0): string {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() + offset, 1)).toLocaleString(
    'en-US',
    { month: 'long', timeZone: 'UTC' },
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

const badge = (page: Page) => page.locator('[data-testid="pdp-badge"]');
const subLine = (page: Page) => page.locator('[data-testid="pdp-sub-line"]');
const deliveryLine = (page: Page) => page.locator('.ui-buybox__delivery-line');
// D1 (14g): M1 is enquiry-only. `addToCart` still exists as a locator because every test
// below asserts its ABSENCE; `enquiryCta` is the one control the buy box now renders.
const addToCart = (page: Page) => page.locator('[data-testid="add-to-cart"]');
const enquiryCta = (page: Page) => page.locator('[data-testid="enquiry-cta"]');

test.describe('criterion 1 — the §7.5/§7.6 walk', () => {
  test('given the one-of-one fixture, then badge, sub-line, CTA and SHIPS_BY line match the tables', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${OOAK}`);
    await expect(badge(page)).toHaveText(PRD_7_5.oneOfOneBadge);
    await expect(subLine(page)).toHaveText(PRD_7_5.oneOfOneSubLine);
    // D1: no add-to-cart control in the DOM in ANY state — one enquiry LINK instead.
    await expect(addToCart(page)).toHaveCount(0);
    await expect(enquiryCta(page)).toHaveText('Enquire about this piece');
    await expect(enquiryCta(page)).toHaveAttribute('href', `/pages/contact?ref=${OOAK}`);
    await expect(deliveryLine(page)).toHaveText(SHIPS_BY_SHAPE);
    // NN-05: a date, never a speed — and no invented tax line anywhere (OQ-02).
    await expect(page.locator('.ui-buybox')).not.toContainText(/business days|working days|GST/);
    await assertNoSeriousAxeViolations(page, OOAK);
  });

  test('given the editioned fixture, then the §7.5 editioned row and the live strip from getEditionAvailability', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${EDITIONED}`);
    const strip = page.locator('[data-testid="edition-strip"]');
    await expect(strip.locator('p').first()).toHaveText(PRD_7_5.editionBadge);
    await expect(badge(page)).toHaveText(PRD_7_5.editionBadge);
    await expect(subLine(page)).toHaveText(PRD_7_5.editionSubLine);
    // AC 8: the strip's count is canon #42's reading — live member Products not
    // SOLD_ARCHIVED — asserted against the DATABASE's own count, never a scalar.
    const live = psql(
      `SELECT count(*) FROM "Product" m
        WHERE m."editionId" = (SELECT "editionId" FROM "Product" WHERE "slug" = '${EDITIONED}')
          AND m."deletedAt" IS NULL AND m."availabilityType" <> 'SOLD_ARCHIVED'`,
    );
    await expect(page.locator('[data-testid="edition-availability"]')).toHaveText(
      `${live} of 12 still available`,
    );
    await assertNoSeriousAxeViolations(page, EDITIONED);
  });

  test('given the 4-of-12 LIMITED_STOCK fixture, then the counted badge — true, and only because it is true', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${LS_COUNT}`);
    await expect(badge(page)).toHaveText(PRD_7_5.smallBatchCountBadge);
    await expect(subLine(page)).toHaveText(PRD_7_5.smallBatchSubLine);
    await expect(addToCart(page)).toHaveCount(0); // D1
    await expect(enquiryCta(page)).toHaveText('Enquire about this piece');
    await expect(deliveryLine(page)).toHaveText(SHIPS_BY_SHAPE);
    await assertNoSeriousAxeViolations(page, LS_COUNT);
  });

  test('given the last-one fixture, then `Last one` and its sub-line', async ({ page }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${LS_LAST}`);
    await expect(badge(page)).toHaveText(PRD_7_5.lastOneBadge);
    await expect(subLine(page)).toHaveText(PRD_7_5.lastOneSubLine);
  });

  test('given the 4-slots MTO fixture, then the counted-slots badge, the MTO sub-line, the MADE_BY line and the why', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${MTO_SLOTS}`);
    await expect(badge(page)).toHaveText(`Made to order · 4 ${istMonthName()} slots left`);
    await expect(subLine(page)).toHaveText(PRD_7_5.madeToOrderSubLine);
    await expect(deliveryLine(page)).toHaveText(MADE_BY_SHAPE);
    // AC-PDP-07: leadTimeDays > 5 renders the one-line why — her sentence from leadTimeWhy.
    await expect(page.locator('.ui-buybox__delivery-why')).toHaveText(/godna|dot|line|work/i);
  });

  test('criterion 5 — given the month-full MTO fixture, then badge, CTA and delivery line hold ONE month', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${MTO_FULL}`);
    const current = istMonthName(0);
    const next = istMonthName(1);
    await expect(badge(page)).toHaveText(`Made to order · ${next} slots`);
    // §7.5's month-full row is the WARNING tone — and never the only cue (the words carry).
    await expect(badge(page)).toHaveClass(/ui-badge--tone-warning/);
    await expect(subLine(page)).toHaveText(
      `${current} is full. If you order today, I start in ${next} — the date below is the real one.`,
    );
    // D7 (14g): MADE_TO_ORDER is enquiry-only — the month lives in the badge and the
    // delivery line, never in a purchase control, because there is no purchase.
    await expect(addToCart(page)).toHaveCount(0);
    await expect(enquiryCta(page)).toHaveText('Enquire about this piece');
    // §7.6.1 row 3: the prefix names the CURRENT month; the made-by date starts from the
    // promised month (a 45-day lead time lands the made-by after the start month — the
    // three surfaces share ONE monthStart, which is the consistency the AC pins).
    await expect(deliveryLine(page)).toHaveText(new RegExp(`^${current} is full\\. Made by `));
    await expect(deliveryLine(page)).toHaveText(MADE_BY_SHAPE);
    await assertNoSeriousAxeViolations(page, MTO_FULL);
  });

  test('given a PRE_ORDER fixture (flipped), then the §7.5 accent row, `Pre-order` CTA and the RELEASES line', async ({
    page,
  }) => {
    await stubMediaHost(page);
    // The seed carries 0 PRE_ORDER rows (AMENDMENT-02 §5) — flip a LIMITED_STOCK fixture
    // for the duration of this test. chk_product_lead_time: PRE_ORDER ⇒ leadTimeDays = 0.
    psql(
      `UPDATE "Product" SET "availabilityType" = 'PRE_ORDER', "releaseDate" = '2026-08-14', "leadTimeDays" = 0
        WHERE "slug" = '${PREORDER}'`,
    );
    try {
      await page.goto(`/products/${PREORDER}`);
      await expect(badge(page)).toHaveText(PRD_7_5.preOrderBadge);
      await expect(badge(page)).toHaveClass(/ui-badge--tone-accent/);
      await expect(subLine(page)).toHaveText(PRD_7_5.preOrderSubLine);
      await expect(addToCart(page)).toHaveCount(0); // D1
      await expect(enquiryCta(page)).toHaveText('Enquire about this piece');
      await expect(deliveryLine(page)).toHaveText(RELEASES_SHAPE);
      await assertNoSeriousAxeViolations(page, `${PREORDER} (as PRE_ORDER)`);
    } finally {
      psql(
        `UPDATE "Product" SET "availabilityType" = 'LIMITED_STOCK', "releaseDate" = NULL, "leadTimeDays" = 1
          WHERE "slug" = '${PREORDER}'`,
      );
    }
  });
});

test.describe('criterion 7 — the sold treatment (AC-PDP-03/04, §11.7)', () => {
  test('given the sold PDP, then 200, indexed, scrimmed, struck-but-visible, zero add-to-cart, ONE enquiry link', async ({
    page,
  }) => {
    await stubMediaHost(page);
    const response = await page.goto(`/products/${SOLD}`);
    expect(response?.status()).toBe(200);

    // AC-PDP-04 / canon §5.1: a sold PDP STAYS indexed — no noindex, no robots change,
    // canonical unchanged. Do not "tidy" this page out of the index.
    const html = await page.content();
    expect(html).not.toContain('noindex');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      new RegExp(`/products/${SOLD}$`),
    );

    // Zero add-to-cart CONTROLS in the DOM — not disabled, not hidden. And no form.
    await expect(addToCart(page)).toHaveCount(0);
    await expect(page.locator('form')).toHaveCount(0);
    await expect(page.locator('.ui-buybox button')).toHaveCount(0);

    // The struck-but-visible price (canon §5.2 — hiding it reads as evasive).
    const struck = page.locator('.ui-price--struck');
    await expect(struck).toBeVisible();
    await expect(struck).toContainText('₹');

    // The 40% ink scrim on the hero — quiet, never a stamp.
    await expect(page.locator('[data-testid="sold-scrim"]')).toBeVisible();

    // The honest line, month from soldAt (canon §5.2).
    await expect(subLine(page)).toHaveText(/^This one found a home in [A-Z][a-z]+ \d{4}\.$/);

    // No delivery line at all (canon §5.1 row: SOLD_ARCHIVED).
    await expect(page.locator('[data-testid="delivery-promise"]')).toHaveCount(0);

    // D1: the recovery CTA is ONE enquiry LINK to the contact page, carrying the piece.
    // The old commission/waitlist pair pointed at phases 43/41, which do not exist in M1.
    const enquiry = enquiryCta(page);
    await expect(enquiry).toHaveAttribute('href', `/pages/contact?ref=${SOLD}`);
    await expect(enquiry).toHaveText('Enquire about this piece');
    expect(await enquiry.evaluate((node) => node.tagName)).toBe('A');
    await expect(page.locator('[data-testid="commission-cta"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="waitlist-cta"]')).toHaveCount(0);

    await assertNoSeriousAxeViolations(page, SOLD);
  });

  test('given a sold Piece with NO soldAt (withdrawn without a sale), then the §11.7.1 line', async ({
    page,
  }) => {
    await stubMediaHost(page);
    const original = psql(
      `SELECT to_char("soldAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') FROM "Product" WHERE "slug" = '${SOLD}'`,
    );
    psql(`UPDATE "Product" SET "soldAt" = NULL WHERE "slug" = '${SOLD}'`);
    try {
      await page.goto(`/products/${SOLD}`);
      await expect(subLine(page)).toHaveText('This piece is no longer available.');
    } finally {
      psql(`UPDATE "Product" SET "soldAt" = '${original}'::timestamptz WHERE "slug" = '${SOLD}'`);
    }
  });
});

test.describe('criterion 3 — LIMITED_STOCK at zero (availabilityType unchanged)', () => {
  test('given available = 0 at product level, then `Sold`, zero add-to-cart, an enquiry link', async ({
    page,
  }) => {
    await stubMediaHost(page);
    psql(
      `UPDATE "InventoryItem" SET "quantity" = 0
        WHERE "variantId" IN (SELECT v."id" FROM "ProductVariant" v
          JOIN "Product" p ON p."id" = v."productId" WHERE p."slug" = '${LS_LAST}')`,
    );
    try {
      await page.goto(`/products/${LS_LAST}`);
      await expect(badge(page)).toHaveText(PRD_7_5.soldBadge);
      await expect(addToCart(page)).toHaveCount(0);
      // D1: the waitlist is phase 41 — the intent is captured on the contact page instead.
      await expect(enquiryCta(page)).toHaveAttribute('href', `/pages/contact?ref=${LS_LAST}`);
    } finally {
      psql(
        `UPDATE "InventoryItem" SET "quantity" = 1
          WHERE "variantId" IN (SELECT v."id" FROM "ProductVariant" v
            JOIN "Product" p ON p."id" = v."productId" WHERE p."slug" = '${LS_LAST}')`,
      );
    }
  });

  test('given the out-of-stock oak-frame VARIANT selected, then the notify state with no mutation at all', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${VARIANTS}?variant=30x40-cm-oak-frame`);
    await expect(badge(page)).toHaveText(PRD_7_5.soldBadge);
    await expect(addToCart(page)).toHaveCount(0);
    await expect(enquiryCta(page)).toHaveText('Enquire about this piece'); // D1
    // AC 11: the passed variant's price renders (FR-PDP-014 — the passed slug wins).
    await expect(page.locator('[data-testid="pdp-price"]')).toContainText('₹7,600');
  });
});

test.describe('criterion 11 — ?variant= preselection and fallback', () => {
  test('given ?variant=nonsense, then 200, the cheapest available variant, canonical unchanged', async ({
    page,
  }) => {
    await stubMediaHost(page);
    const response = await page.goto(`/products/${VARIANTS}?variant=nonsense`);
    expect(response?.status()).toBe(200);
    await expect(page.locator('[data-testid="pdp-price"]')).toContainText('₹5,200');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      new RegExp(`/products/${VARIANTS}$`),
    );
  });

  test("given a valid ?variant=, then that variant's price and the bare canonical", async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${VARIANTS}?variant=56x76-cm-unframed`);
    await expect(page.locator('[data-testid="pdp-price"]')).toContainText('₹8,800');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      new RegExp(`/products/${VARIANTS}$`),
    );
  });

  test('given the no-count LIMITED_STOCK fixture (batchSize null), then `Small batch` with no invented denominator', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${VARIANTS}`);
    await expect(badge(page)).toHaveText('Small batch');
    await expect(page.locator('[data-testid="pdp-price"]')).toContainText('₹5,200');
  });
});

test.describe('criterion 4 — money on the page', () => {
  test('given the 12000000n fixture, then ₹1,20,000 lakh grouping and no tax line', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto('/products/srinathji-at-sharad-purnima');
    await expect(page.locator('[data-testid="pdp-price"]')).toContainText('₹1,20,000');
    await expect(page.locator('.ui-pdp')).not.toContainText('GST');
  });
});

test.describe('criterion 2 — one badge implementation (AC-PLP-05)', () => {
  test('given the same Product on a PLP card and its PDP, then the two badges are the SAME string', async ({
    page,
  }) => {
    // /collections/{slug} routes do not exist yet (a later phase); the PLP card is the
    // same `availabilityBadge` surface AC-PLP-05 names — flagged in the 9b report.
    await stubMediaHost(page);
    await page.goto('/shop/madhubani-mithila');
    const card = page.locator(`.ui-product-card:has(a[href="/products/${LS_COUNT}"])`);
    const cardBadge = (await card.locator('.ui-badge').textContent())?.trim();
    expect(cardBadge).toBeTruthy();
    await page.goto(`/products/${LS_COUNT}`);
    await expect(badge(page)).toHaveText(cardBadge as string);
  });
});

test.describe('criterion 10 — the page is per-request (force-dynamic)', () => {
  test('given a live flip to SOLD_ARCHIVED, then badge, sub-line, CTA and delivery line flip TOGETHER on reload', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${OOAK}`);
    await expect(badge(page)).toHaveText(PRD_7_5.oneOfOneBadge);
    await expect(enquiryCta(page)).toHaveCount(1); // D1: the CTA row is the enquiry link
    await expect(deliveryLine(page)).toHaveText(SHIPS_BY_SHAPE);

    psql(
      `UPDATE "Product" SET "availabilityType" = 'SOLD_ARCHIVED', "soldAt" = now() WHERE "slug" = '${OOAK}'`,
    );
    try {
      await page.reload();
      // All five surfaces flip together — never `One of one` beside a missing button.
      await expect(badge(page)).toHaveText(PRD_7_5.soldBadge);
      await expect(subLine(page)).toHaveText(/^This one found a home in [A-Z][a-z]+ \d{4}\.$/);
      await expect(addToCart(page)).toHaveCount(0);
      await expect(page.locator('[data-testid="delivery-promise"]')).toHaveCount(0);
      await expect(enquiryCta(page)).toBeVisible(); // D1: one enquiry CTA, sold or not
      await expect(page.locator('[data-testid="sold-scrim"]')).toBeVisible();
    } finally {
      psql(
        `UPDATE "Product" SET "availabilityType" = 'ONE_OF_A_KIND', "soldAt" = NULL WHERE "slug" = '${OOAK}'`,
      );
    }
  });
});

test.describe('criterion 6 — the §7.6.2 SHIP_DATE_ONLY degradation, live', () => {
  // A geo country OUTSIDE the transit table: the estimator returns null and the buy box
  // prints §7.6.2 row 4's verbatim ships-by-only sentence — we do not invent a date.
  test.use({ extraHTTPHeaders: { 'x-vercel-ip-country': 'BR' } });

  test('given an unknown destination country, then the verbatim ships-by-only line with the inert pincode control', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(`/products/${OOAK}`);
    await expect(deliveryLine(page)).toHaveText(SHIP_DATE_ONLY_SHAPE);
    // The pincode control is inert this phase (phase 21 wires it): an anchor with no href.
    const pincode = deliveryLine(page).locator('a');
    await expect(pincode).toHaveText('[Enter your pincode]');
    expect(await pincode.getAttribute('href')).toBeNull();
  });
});

test.describe('criterion 6a — FR-PDP-001 (§3.1.3): the fold on 360×640', () => {
  test.use({ viewport: { width: 360, height: 640 } });

  for (const slug of [OOAK, VARIANTS]) {
    test(`given /products/${slug} at 360×640, then price, badge and delivery line are inside the initial viewport`, async ({
      page,
    }) => {
      // KNOWN FAILURE, escalated in the phase-9b report (the phase file's own instruction:
      // "say so in your report rather than shrinking the buy box on your own authority").
      // Measured on 2026-07-17: the 56px sticky header + 24px breadcrumb + the ~426px
      // gallery block (the 62svh frame cap + 40px dot row + 8b's reserved degraded-line
      // slot) + a two-line title + subtitle spend the 640px before the price (its bottom
      // measures ~752px; the delivery line ~891px). The buy-box gaps are already at
      // space.2 — no spacing tweak recovers ~250px. FR-PDP-001's arithmetic (a 62vh
      // gallery "leaves the buy information visible") does not hold at this type scale;
      // a Lead-PM call is needed (reorder? condense? a different fold definition?).
      // `test.fail()` keeps the finding pinned: if a later phase makes this pass, the
      // spec goes red and the marker must be removed deliberately.
      test.fail();
      await stubMediaHost(page);
      await page.goto(`/products/${slug}`);
      // First paint, no scroll of any kind.
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      for (const [name, locator] of [
        ['price', page.locator('[data-testid="pdp-price"]')],
        ['badge', badge(page)],
        ['delivery line', deliveryLine(page)],
      ] as const) {
        const box = await locator.boundingBox();
        expect(box, `${name} must render`).not.toBeNull();
        expect(
          (box?.y ?? Infinity) + (box?.height ?? 0),
          `${name} must sit fully above the 640px fold`,
        ).toBeLessThanOrEqual(640);
      }
    });
  }
});
