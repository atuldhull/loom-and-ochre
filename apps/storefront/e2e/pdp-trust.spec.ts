import { execFileSync } from 'node:child_process';

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

/**
 * Phase 10a — the PDP trust modules (§6's spec; 10B and 10C extend this file).
 *
 * The phase file's §2.7 fixtures (`woolly-elephant-amigurumi`, a `toys`-leaf Product)
 * are NOT seedable: AMENDMENT-02 (which the phase file's own header says wins on
 * catalogue content) makes the launch catalogue paintings-only and retires the `toys`
 * tree. The safety machinery is therefore exercised the way the availability specs
 * exercise PRE_ORDER (which the seed also lacks): a temporary psql mutation of a
 * painting fixture's TSG-01 facts, restored in `finally`. The derivation reads facts,
 * never the Category, so the warning legitimately renders on any Product whose facts
 * warrant it. The toys-leaf TOY_SAFETY_FACTS_MISSING branch stays unit-level — no toys
 * leaf can exist under the amendment.
 *
 * DB-mutating tests run file-sequential (mode 'default', the pdp-variants posture): the
 * Setting flip and the facts flips would race a parallel copy of this file's own reads.
 */

test.describe.configure({ mode: 'default' });

const SAFETY = 'little-peacock-in-godna-dots'; // no other spec asserts on this slug
const PROVENANCE = 'the-tree-of-life-at-first-light'; // the fully-populated §2.7 fixture
const NO_PLACEHOLDER = 'sparrow-pair-on-handmade-paper'; // surfaceMedium/materialLotId absent

const MOBILE = { width: 390, height: 844 };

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

const STUB_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGN4cf8SSYhhVMOohuGrAQCctpkfJQdk1QAAAABJRU5ErkJggg==',
  'base64',
);

async function stubImages(page: Page): Promise<void> {
  await page.route('**/res.cloudinary.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: STUB_PNG }),
  );
}

const SAFETY_LINE =
  'Not suitable for children under three. It has small parts and it is not a machine-made toy.';

test.describe('the derived safety line (AC 1, 2, 13 — TSG-03)', () => {
  test.use({ viewport: MOBILE });

  test('facts on → the line renders once, above the fold, in warning colour; the Tag changes nothing either way; facts off → gone', async ({
    page,
  }) => {
    await stubImages(page);
    try {
      // AC 1 — a loose-parts declaration (the amigurumi fixture's fact, on a painting).
      // Phase 35a: the toy-safety facts moved to the 1:1 ProductToySafety table. Declare loose
      // parts (hasLoosePartsDeclaration = true) on the SAFETY painting to drive the warning.
      psql(
        `INSERT INTO "ProductToySafety" ("productId", "hasLoosePartsDeclaration")
         SELECT "id", true FROM "Product" WHERE "slug" = '${SAFETY}'
         ON CONFLICT ("productId") DO UPDATE SET "hasLoosePartsDeclaration" = EXCLUDED."hasLoosePartsDeclaration"`,
      );
      await page.goto(`/products/${SAFETY}`);
      const line = page.getByTestId('under-three-safety-line');
      await expect(line).toHaveCount(1);
      await expect(line).toHaveText(SAFETY_LINE);
      // Visible WITHOUT interaction at 390×844: fully inside the first viewport.
      const box = await line.boundingBox();
      expect(box).not.toBeNull();
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(MOBILE.height);
      // §12.4.2: color.status.warning (#8A5A00), never danger.
      const color = await line.evaluate((el) => getComputedStyle(el).color);
      expect(color).toBe('rgb(138, 90, 0)');

      // AC 13 — the Age suitability row is in the MAIN CONTENT, no interaction needed.
      const ageRow = page
        .getByTestId('materials-table')
        .getByText('Not suitable under 3 years — small parts');
      await expect(ageRow).toBeVisible();
      // …and never inside the care accordion (the accordion stays collapsed).
      await expect(
        page.getByTestId('care-module').getByText('Not suitable under 3 years'),
      ).toHaveCount(0);
      // The EU responsible person row renders NOWHERE ([BLOCKED: OQ-04]).
      await expect(page.getByText(/responsible person/i)).toHaveCount(0);

      // axe with the warning visible (AC 9's spirit on the warning fixture).
      const axe = await new AxeBuilder({ page }).analyze();
      expect(
        axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious'),
      ).toEqual([]);

      // AC 2 (phase 35b) — DIRECTION + the fail-safe Tag. The warning is DERIVED from the facts
      // (age >= 36 months ⇒ NOT suitable under three), and the `care:not-suitable-under-3` Tag is
      // a FAIL-SAFE input: it can ADD a warning but never remove one. The withdrawn Tag is not in
      // the live vocabulary; plant it temporarily and remove it again.
      psql(
        `INSERT INTO "Tag" ("id", "type", "slug", "label", "isDerived")
         VALUES (gen_random_uuid(), 'care', 'not-suitable-under-3', 'Not suitable under three', false)`,
      );
      // Safe facts (18 months, no loose parts) + NO Tag ⇒ no warning, "Suitable from birth".
      psql(
        `INSERT INTO "ProductToySafety" ("productId", "hasLoosePartsDeclaration", "ageSuitabilityMonths")
         SELECT "id", false, 18 FROM "Product" WHERE "slug" = '${SAFETY}'
         ON CONFLICT ("productId") DO UPDATE
           SET "hasLoosePartsDeclaration" = EXCLUDED."hasLoosePartsDeclaration",
               "ageSuitabilityMonths" = EXCLUDED."ageSuitabilityMonths"`,
      );
      await page.reload();
      await expect(page.getByTestId('under-three-safety-line')).toHaveCount(0);
      await expect(page.getByTestId('materials-table')).toContainText('Suitable from birth');
      // Same safe facts + the Tag present ⇒ the buy-box warning appears (the Tag ADDS it — it can
      // never be un-ticked to hide a warranted warning, but it can raise one defensively).
      psql(
        `INSERT INTO "ProductTag" ("productId", "tagId")
         SELECT p."id", t."id" FROM "Product" p, "Tag" t
         WHERE p."slug" = '${SAFETY}' AND t."slug" = 'not-suitable-under-3'`,
      );
      await page.reload();
      await expect(page.getByTestId('under-three-safety-line')).toHaveCount(1);
      // Remove the Tag AND move to a not-under-3 grade (36 months, still no loose parts) ⇒ the
      // warning is DERIVED from the facts alone (direction: 36 = not under 3), Tag unnecessary.
      psql(
        `DELETE FROM "ProductTag" WHERE "tagId" IN (SELECT "id" FROM "Tag" WHERE "slug" = 'not-suitable-under-3')`,
      );
      psql(`DELETE FROM "Tag" WHERE "slug" = 'not-suitable-under-3'`);
      psql(
        `UPDATE "ProductToySafety" SET "ageSuitabilityMonths" = 36
          WHERE "productId" = (SELECT "id" FROM "Product" WHERE "slug" = '${SAFETY}')`,
      );
      await page.reload();
      await expect(page.getByTestId('under-three-safety-line')).toHaveCount(1);
      await expect(page.getByTestId('materials-table')).toContainText(
        'Not suitable under 3 years',
      );
    } finally {
      psql(
        `DELETE FROM "ProductTag" WHERE "tagId" IN (SELECT "id" FROM "Tag" WHERE "slug" = 'not-suitable-under-3')`,
      );
      psql(`DELETE FROM "Tag" WHERE "slug" = 'not-suitable-under-3'`);
      // Restore the dormant (no-facts) state: remove the test-local ProductToySafety row.
      psql(
        `DELETE FROM "ProductToySafety"
          WHERE "productId" = (SELECT "id" FROM "Product" WHERE "slug" = '${SAFETY}')`,
      );
    }
  });

  test('with JS disabled the safety line is still in the server HTML (§7 step 4)', async ({
    browser,
  }) => {
    try {
      // Phase 35a: the toy-safety facts moved to the 1:1 ProductToySafety table. Declare loose
      // parts (hasLoosePartsDeclaration = true) on the SAFETY painting to drive the warning.
      psql(
        `INSERT INTO "ProductToySafety" ("productId", "hasLoosePartsDeclaration")
         SELECT "id", true FROM "Product" WHERE "slug" = '${SAFETY}'
         ON CONFLICT ("productId") DO UPDATE SET "hasLoosePartsDeclaration" = EXCLUDED."hasLoosePartsDeclaration"`,
      );
      const context = await browser.newContext({ javaScriptEnabled: false, viewport: MOBILE });
      const page = await context.newPage();
      await stubImages(page);
      await page.goto(`/products/${SAFETY}`);
      await expect(page.getByTestId('under-three-safety-line')).toHaveText(SAFETY_LINE);
      await context.close();
    } finally {
      psql(
        `DELETE FROM "ProductToySafety"
          WHERE "productId" = (SELECT "id" FROM "Product" WHERE "slug" = '${SAFETY}')`,
      );
    }
  });
});

test.describe('returns and the variance promise (AC 6, 7 — FR-PDP-006/606)', () => {
  test('with JS disabled, the returns string and the variance line are in the server HTML, both BEFORE the primary CTA', async ({
    browser,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await stubImages(page);
    await page.goto(`/products/${PROVENANCE}`);
    await expect(page.getByTestId('variance-line')).toContainText('14-day returns');
    await expect(page.getByTestId('returns-one-liner')).toContainText(
      '14 days, no questions asked.',
    );
    await expect(page.getByTestId('returns-module')).toContainText('14 days, no questions asked.');
    // Document order (AC 6): both strings precede the primary CTA — which in M1 is the
    // enquiry CTA, there being no add-to-cart control anywhere (D1).
    const order = await page.evaluate(() => {
      const cta = document.querySelector('[data-testid="buy-box"] [data-testid="enquiry-cta"]');
      const variance = document.querySelector('[data-testid="variance-line"]');
      if (cta === null || variance === null) return 'missing';
      return variance.compareDocumentPosition(cta) & Node.DOCUMENT_POSITION_FOLLOWING
        ? 'before-cta'
        : 'after-cta';
    });
    expect(order).toBe('before-cta');
    await context.close();
  });

  test('the [What handmade means here] disclosure is a <button aria-expanded> expanding IN PLACE, not obscured by the sticky bar (AC 7)', async ({
    page,
  }) => {
    await stubImages(page);
    await page.setViewportSize(MOBILE);
    await page.goto(`/products/${PROVENANCE}`);
    const button = page.getByRole('button', { name: 'What handmade means here' });
    await button.scrollIntoViewIfNeeded();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    const urlBefore = page.url();
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(page.url()).toBe(urlBefore); // in place: no navigation
    await expect(page.locator('dialog[open]')).toHaveCount(0); // and no modal
    await expect(page.getByText('close sibling of the one you saw')).toBeVisible();
    // WCAG 2.4.11 with the sticky bar visible: scroll until the CTA is out above so the
    // bar shows, focus the disclosure, and prove the focused control clears the bar.
    await page.evaluate(() => {
      window.scrollTo(0, document.body.scrollHeight);
    });
    await button.focus();
    const focusedBox = await button.boundingBox();
    const bar = page.locator('.ui-sticky-bar');
    if ((await bar.count()) > 0 && (await bar.isVisible())) {
      const barBox = await bar.boundingBox();
      expect((focusedBox?.y ?? 0) + (focusedBox?.height ?? 0)).toBeLessThanOrEqual(
        (barBox?.y ?? Number.MAX_SAFE_INTEGER) + 1,
      );
    }
  });

  test('Setting.returnWindowDays = 21 flips EVERY returns string with no code change (AC 6)', async ({
    page,
  }) => {
    await stubImages(page);
    try {
      psql(
        `UPDATE "Setting" SET "valueJson" = '21'::jsonb WHERE "key" = 'returnWindowDays' AND "scope" = 'GLOBAL'`,
      );
      await page.goto(`/products/${NO_PLACEHOLDER}`);
      await expect(page.getByTestId('returns-one-liner')).toContainText(
        '21 days, no questions asked.',
      );
      await expect(page.getByTestId('variance-line')).toContainText('21-day returns');
      await expect(page.getByTestId('returns-module')).toContainText(
        '21 days, no questions asked.',
      );
      await expect(page.getByTestId('returns-module')).toContainText('within 21 days of delivery');
      const bodyText = await page.locator('.ui-pdp').textContent();
      expect(bodyText).not.toContain('14 days');
      expect(bodyText).not.toContain('14-day');
    } finally {
      psql(
        `UPDATE "Setting" SET "valueJson" = '14'::jsonb WHERE "key" = 'returnWindowDays' AND "scope" = 'GLOBAL'`,
      );
    }
  });
});

test.describe('the maker module (AC 8 — §7.15)', () => {
  test('deleting one artisan Setting removes the module entirely; restoring brings it back', async ({
    page,
  }) => {
    await stubImages(page);
    await page.goto(`/products/${NO_PLACEHOLDER}`);
    await expect(page.getByTestId('maker-module')).toBeVisible();
    await expect(page.getByTestId('maker-module')).toContainText('Making for 14 years');
    await expect(page.getByRole('link', { name: /Read her story/ })).toHaveAttribute(
      'href',
      '/studio',
    );
    try {
      psql(
        `UPDATE "Setting" SET "deletedAt" = now() WHERE "key" = 'artisanName' AND "scope" = 'GLOBAL'`,
      );
      await page.reload();
      await expect(page.getByTestId('maker-module')).toHaveCount(0);
      // No placeholder either: the words never appear.
      await expect(page.getByText('Coming soon')).toHaveCount(0);
    } finally {
      psql(
        `UPDATE "Setting" SET "deletedAt" = NULL WHERE "key" = 'artisanName' AND "scope" = 'GLOBAL'`,
      );
    }
    await page.reload();
    await expect(page.getByTestId('maker-module')).toBeVisible();
  });
});

test.describe('story, provenance, colour truth and care (AC 5, 12)', () => {
  test('the flagship renders the story, the four blocks, the provenance line, the hours verb and the care ritual', async ({
    page,
  }) => {
    await stubImages(page);
    await page.goto(`/products/${PROVENANCE}`);
    await expect(page.getByRole('heading', { name: 'The story behind this piece' })).toBeVisible();
    const provenance = page.getByTestId('provenance-module');
    await expect(provenance).toContainText('Why I made it');
    await expect(provenance).toContainText("What it's made of");
    await expect(provenance).toContainText('How long it took');
    await expect(provenance).toContainText('What makes it itself');
    await expect(provenance).toContainText('90 hours with nib and brush');
    await expect(page.getByTestId('provenance-line')).toContainText('dye lot 26-A');
    await expect(page.getByTestId('materials-table')).toContainText('Surface / medium');
    await expect(page.getByTestId('care-module')).toContainText('Living with it');
    await expect(page.getByTestId('care-module')).toContainText('paper tells you early');
  });

  test('colour truth (AC 12): the swatch, the colour-family label, the verbatim painting line and the three-cause disclaimer', async ({
    page,
  }) => {
    await stubImages(page);
    await page.goto(`/products/${PROVENANCE}`);
    const colourModule = page.getByTestId('colour-truth-module');
    await expect(colourModule.locator('.ui-colour-truth__swatch')).toHaveCount(1);
    await expect(colourModule).toContainText('Ochre');
    await expect(page.getByTestId('painting-colour-line')).toHaveText(
      'Screens differ, and so do dye lots. If the colour has to be exactly right, ask me for a ' +
        "photograph in daylight before you buy — I'll send one the same day.",
    );
    await expect(colourModule).toContainText('raking light');
  });

  test('the no-placeholder fixture (AC 5): null surfaceMedium/materialLotId render NO row, no em dash, no N/A, no empty <dd>', async ({
    page,
  }) => {
    await stubImages(page);
    await page.goto(`/products/${NO_PLACEHOLDER}`);
    const table = page.getByTestId('materials-table');
    await expect(table).toBeVisible();
    await expect(table).not.toContainText('Surface / medium');
    const tableText = (await table.textContent()) ?? '';
    expect(tableText).not.toContain('—'); // no em-dash placeholder
    expect(tableText).not.toContain('N/A');
    const emptyDd = await table
      .locator('dd')
      .evaluateAll(
        (nodes) => nodes.filter((node) => (node.textContent ?? '').trim() === '').length,
      );
    expect(emptyDd).toBe(0);
    // The blank-story rule needs a storyless fixture; every seeded Product carries a story,
    // so that branch is pinned at unit level (StoryModule renders nothing on null).
  });

  test('axe: zero critical/serious on the two trust-fixture PDPs (AC 9)', async ({ page }) => {
    await stubImages(page);
    for (const slug of [PROVENANCE, NO_PLACEHOLDER]) {
      await page.goto(`/products/${slug}`);
      const axe = await new AxeBuilder({ page }).analyze();
      expect(
        axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious'),
        slug,
      ).toEqual([]);
    }
  });
});

/* ════════════════════════════════════════════════════════════════════════════════════════ */
/* Phase 10B — dimensions, the cm/in toggle and the scale diagram (§5's criteria)             */
/* ════════════════════════════════════════════════════════════════════════════════════════ */

// The three-variant fixture (size × frame; §7.13.3's per-variant rule). Its stock rows are
// pdp-variants.spec.ts's; 10B touches ONLY dimensionsMmJson, restored in `finally`.
const CHURNING = 'churning-of-the-ocean-print-run';
// 600 × 900 mm stretched canvas → longest side 900 → `large` → a sofa.
const LARGE_FIXTURE = 'the-village-women-at-the-pond';

/** The visible per-variant slice — panes on a multi-variant PDP, the bare module otherwise. */
function visibleDimensions(page: Page) {
  return page.locator(
    '[data-testid="dimensions-module"] [data-variant-pane]:not([hidden]), ' +
      '[data-testid="dimensions-module"]:not(:has([data-variant-pane]))',
  );
}

test.describe('the unit toggle (AC 2, 4 — §7.13.2)', () => {
  test('toggling to in changes every dimension in one paint, prints fractions, shows lb/oz; back to cm restores; keyboard-complete with a visible ring and a status announcement', async ({
    page,
  }) => {
    await stubImages(page);
    // The tree of life: 560 × 760 × 2 mm (depth < 5 mm → omitted), 180 g, single variant.
    await page.goto(`/products/${PROVENANCE}`);

    const table = page.getByTestId('dimensions-table');
    const cmValue = table.locator('.u-cm').first();
    const inValue = table.locator('.u-in').first();
    await expect(cmValue).toHaveText('56 × 76 cm');
    await expect(inValue).toHaveText('22 × 29⅞ in');
    await expect(cmValue).toBeVisible();
    await expect(inValue).toBeHidden(); // in the DOM (zero CLS), hidden by the units scope

    // Tab reaches the toggle; the checked radio carries the roving tabindex.
    const toggle = page.getByTestId('unit-toggle');
    const cmRadio = toggle.getByRole('radio', { name: 'cm' });
    const inRadio = toggle.getByRole('radio', { name: 'in' });
    await expect(cmRadio).toHaveAttribute('aria-checked', 'true');
    await cmRadio.focus();
    // Arrow keys move between options AND select (radio-group contract).
    await page.keyboard.press('ArrowRight');
    await expect(inRadio).toBeFocused();
    await expect(inRadio).toHaveAttribute('aria-checked', 'true');
    // The visible focus ring (color.focus.ring — 2px solid, token-defined).
    const outline = await inRadio.evaluate((el) => {
      const style = getComputedStyle(el);
      return `${style.outlineStyle} ${style.outlineWidth}`;
    });
    expect(outline).toBe('solid 2px');
    // role="status" announced the change (§7.13.2).
    await expect(page.locator('.ui-unit-toggle [role="status"]')).toHaveText('Now showing inches.');

    // EVERY dimension flipped in one paint: the table, the weight line and the SVG labels.
    await expect(inValue).toBeVisible();
    await expect(cmValue).toBeHidden();
    const weight = page.getByTestId('weight-line');
    await expect(weight.locator('.u-in')).toBeVisible();
    await expect(weight.locator('.u-in')).toHaveText('180 g (6 oz)'); // lb/oz only under in
    const svg = page.getByTestId('scale-diagram');
    await expect(svg.locator('text.u-in').first()).toBeVisible();
    await expect(svg.locator('text.u-cm').first()).toBeHidden();
    // Fractions, never decimals (AC 2): no "12.34 in" anywhere in the module.
    const moduleText = (await page.getByTestId('dimensions-module').textContent()) ?? '';
    expect(moduleText).not.toMatch(/\d+\.\d+\s*in\b/);

    // Toggling back restores every number.
    await page.keyboard.press('ArrowLeft');
    await expect(cmRadio).toHaveAttribute('aria-checked', 'true');
    await expect(cmValue).toBeVisible();
    await expect(inValue).toBeHidden();
    await expect(weight.locator('.u-cm')).toHaveText('180 g');
    await expect(page.locator('.ui-unit-toggle [role="status"]')).toHaveText(
      'Now showing centimetres.',
    );

    // AC 4: the choice persists in the `units` cookie and survives a reload — flip to in
    // first so the persisted value is the non-default.
    await inRadio.click();
    await page.reload();
    await expect(
      page.getByTestId('unit-toggle').getByRole('radio', { name: 'in' }),
    ).toHaveAttribute('aria-checked', 'true');
    // Server-rendered in the chosen unit: data-units rides the initial HTML.
    await expect(page.locator('[data-units="in"]')).toHaveCount(1);
  });

  test('a fresh request defaults by geo header: US → in, IN → cm (AC 4)', async ({ browser }) => {
    for (const [country, units] of [
      ['US', 'in'],
      ['IN', 'cm'],
    ] as const) {
      const context = await browser.newContext({
        extraHTTPHeaders: { 'x-vercel-ip-country': country },
      });
      const page = await context.newPage();
      await stubImages(page);
      await page.goto(`/products/${PROVENANCE}`);
      await expect(page.locator(`[data-units="${units}"]`), country).toHaveCount(1);
      await expect(
        page.getByTestId('unit-toggle').getByRole('radio', { name: units }),
        country,
      ).toHaveAttribute('aria-checked', 'true');
      await context.close();
    }
  });
});

test.describe('CLS is measured, not eyeballed (AC 3)', () => {
  for (const slug of [PROVENANCE, CHURNING]) {
    test(`zero layout-shift entries with value > 0 across load AND the toggle on ${slug}`, async ({
      page,
    }) => {
      await stubImages(page);
      await page.addInitScript(() => {
        const shifts: number[] = [];
        (window as unknown as { __layoutShifts: number[] }).__layoutShifts = shifts;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            shifts.push((entry as unknown as { value: number }).value);
          }
        }).observe({ type: 'layout-shift', buffered: true });
      });
      await page.goto(`/products/${slug}`);
      await page.waitForLoadState('networkidle');
      const toggle = page.getByTestId('unit-toggle');
      await toggle.getByRole('radio', { name: 'in' }).click();
      await expect(toggle.getByRole('radio', { name: 'in' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await toggle.getByRole('radio', { name: 'cm' }).click();
      await expect(toggle.getByRole('radio', { name: 'cm' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      // Two animation frames so any pending layout-shift entries are delivered.
      await page.evaluate(
        () =>
          new Promise((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(resolve));
          }),
      );
      const shifts = await page.evaluate(
        () => (window as unknown as { __layoutShifts: number[] }).__layoutShifts,
      );
      expect(shifts.filter((value) => value > 0)).toEqual([]);
    });
  }
});

test.describe('the scale diagram without JS (AC 5 — §7.13.1, zero JS by construction)', () => {
  test('the SVG is in the initial HTML with a non-empty title and desc, non-zero at 360/768/1024/1440, with the right silhouette', async ({
    browser,
  }) => {
    for (const width of [360, 768, 1024, 1440]) {
      const context = await browser.newContext({
        javaScriptEnabled: false,
        viewport: { width, height: 900 },
      });
      const page = await context.newPage();
      await stubImages(page);
      await page.goto(`/products/${CHURNING}`);
      const svg = visibleDimensions(page).getByTestId('scale-diagram');
      await expect(svg, String(width)).toHaveCount(1);
      const box = await svg.boundingBox();
      expect(box?.width ?? 0, String(width)).toBeGreaterThan(0);
      expect(box?.height ?? 0, String(width)).toBeGreaterThan(0);
      // 300 × 400 mm default variant → medium → a dining chair (§7.13.1).
      await expect(svg).toHaveAttribute('data-reference', 'dining-chair');
      const title = (await svg.locator('title').textContent()) ?? '';
      const desc = (await svg.locator('desc').textContent()) ?? '';
      expect(title.length).toBeGreaterThan(0);
      // The desc states the size AND the relation to the reference (§7.13.1).
      expect(desc).toContain('30 cm wide');
      expect(desc).toContain('dining chair');
      await context.close();
    }
  });

  test('the silhouette follows the size class: mini → a hand, large → a sofa (§7.13.1)', async ({
    page,
  }) => {
    await stubImages(page);
    // 130 × 180 mm → longest 180 → mini → a hand.
    await page.goto(`/products/${NO_PLACEHOLDER}`);
    await expect(page.getByTestId('scale-diagram')).toHaveAttribute('data-reference', 'hand');
    await expect(page.getByTestId('scale-diagram')).toHaveAttribute('data-size-class', 'mini');
    // 600 × 900 mm → longest 900 → large → a sofa.
    await page.goto(`/products/${LARGE_FIXTURE}`);
    await expect(page.getByTestId('scale-diagram')).toHaveAttribute('data-reference', 'sofa');
  });
});

test.describe('per-variant dimensions (AC 7, 8, 11 — §7.13.3/§7.13.4)', () => {
  test('every dimensioned variant renders Longest side + Size class; depth < 5 mm renders no depth; the framed row appears ONLY on the resolved frame variant; no Packed row, no Packed weight (AC 8)', async ({
    page,
  }) => {
    await stubImages(page);
    // The resolved default: 30 × 40 cm unframed (depth 1 mm → omitted).
    await page.goto(`/products/${CHURNING}`);
    const pane = visibleDimensions(page);
    const table = pane.getByTestId('dimensions-table');
    await expect(table.locator('dt').first()).toHaveText('Width × Height'); // no depth
    await expect(table).toContainText('Longest side');
    await expect(table).toContainText('Size class');
    await expect(table).toContainText('Medium (40–80 cm)'); // 400 mm, lower edge inclusive
    await expect(table).not.toContainText('Framed dimensions');
    await expect(table).not.toContainText('Packed');
    await expect(pane.getByTestId('weight-line')).not.toContainText('Packed');

    // The resolved frame variant (server round-trip, §2): the framed row appears, and the
    // 25 mm depth now renders in the W × H × D row.
    await page.goto(`/products/${CHURNING}?variant=30x40-cm-oak-frame`);
    const framedPane = visibleDimensions(page);
    const framedTable = framedPane.getByTestId('dimensions-table');
    await expect(framedTable.locator('dt').first()).toHaveText('Width × Height × Depth');
    await expect(framedTable).toContainText('Framed dimensions');
    await expect(framedTable).toContainText('32 × 42 × 2.5 cm');
    await expect(framedTable).not.toContainText('Packed');
  });

  test('switching variants re-renders the table and the diagram — server round-trip AND the client swap (AC 7 / FR-PDP-013)', async ({
    page,
  }) => {
    await stubImages(page);
    // Server round-trip: ?variant= lands with that variant's pane already visible.
    await page.goto(`/products/${CHURNING}?variant=56x76-cm-unframed`);
    await expect(visibleDimensions(page).getByTestId('dimensions-table')).toContainText(
      '56 × 76 cm',
    );
    await expect(
      visibleDimensions(page).getByTestId('scale-diagram').locator('desc'),
    ).toContainText('56 cm wide');

    // The client swap (the 9c selection seam): picking a size flips the pane from the
    // already-loaded server HTML — no navigation, no fetch.
    await page.goto(`/products/${CHURNING}`);
    await expect(visibleDimensions(page).getByTestId('dimensions-table')).toContainText(
      '30 × 40 cm',
    );
    await page.getByTestId('variant-chip-size').filter({ hasText: '56 x 76 cm' }).click();
    await expect(visibleDimensions(page).getByTestId('dimensions-table')).toContainText(
      '56 × 76 cm',
    );
    await expect(visibleDimensions(page).getByTestId('weight-line')).toContainText('180 g');
  });

  test('a variant with null dimensionsMmJson renders NO diagram and NO table — no zero-size box, no placeholder (AC 7); a statement-sized flip draws the door', async ({
    page,
  }) => {
    await stubImages(page);
    try {
      // A 1,300 mm flip first: statement → the 2,000 mm door (§7.13.1's last band —
      // unreachable from seed data, which tops out at 900 mm).
      psql(
        `UPDATE "ProductVariant" SET "dimensionsMmJson" = '{"w": 1300, "h": 900, "d": 25}'::jsonb WHERE "sku" = 'PK-CHN-P30F'`,
      );
      await page.goto(`/products/${CHURNING}?variant=30x40-cm-oak-frame`);
      const svg = visibleDimensions(page).getByTestId('scale-diagram');
      await expect(svg).toHaveAttribute('data-reference', 'door');
      await expect(svg).toHaveAttribute('data-size-class', 'statement');

      // Then the honesty gate: a jsonb null (the NOT NULL column still holds) means the
      // table and the diagram are ABSENT, not zero-sized (§2.3).
      psql(
        `UPDATE "ProductVariant" SET "dimensionsMmJson" = 'null'::jsonb WHERE "sku" = 'PK-CHN-P30F'`,
      );
      await page.goto(`/products/${CHURNING}?variant=30x40-cm-oak-frame`);
      const pane = visibleDimensions(page);
      await expect(pane.getByTestId('dimensions-table')).toHaveCount(0);
      await expect(pane.getByTestId('scale-diagram')).toHaveCount(0);
      // The weight is real data and still renders; no placeholder ever does.
      await expect(pane.getByTestId('weight-line')).toContainText('900 g');
      const paneText = (await pane.textContent()) ?? '';
      expect(paneText).not.toContain('—');
      expect(paneText).not.toContain('N/A');
      // The sibling variants' dimensions are untouched.
      await page.goto(`/products/${CHURNING}`);
      await expect(visibleDimensions(page).getByTestId('dimensions-table')).toContainText(
        '30 × 40 cm',
      );
    } finally {
      psql(
        `UPDATE "ProductVariant" SET "dimensionsMmJson" = '{"w": 320, "h": 420, "d": 25}'::jsonb WHERE "sku" = 'PK-CHN-P30F'`,
      );
    }
  });

  test('axe: zero critical/serious on the three-variant PDP with the toggle on in (AC 9)', async ({
    page,
  }) => {
    await stubImages(page);
    await page.goto(`/products/${CHURNING}`);
    await page.getByTestId('unit-toggle').getByRole('radio', { name: 'in' }).click();
    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual(
      [],
    );
  });
});

/* ════════════════════════════════════════════════════════════════════════════════════════ */
/* Phase 10C — the similar-pieces rail (§6's criteria; §7.25 / FR-PDP-016)                    */
/* ════════════════════════════════════════════════════════════════════════════════════════ */

// The 10C seed fixture contract (db/seed/embeddings.ts): at similarity >= 0.75 within the
// same L1, the kohbar has EXACTLY 3 qualifying neighbours, the lotus pond has EXACTLY 2
// (the provably-absent rail), and the sold giclée No. 3 has 3 available edition siblings.
const RAIL_FIXTURE = 'kohbar-for-a-wedding-morning';
const NO_RAIL_FIXTURE = 'lotus-pond-in-monsoon';
const SOLD_RAIL_FIXTURE = 'tree-of-life-giclee-no-3';

const RAIL_EXPECTED_SLUGS = [
  'the-tree-of-life-at-first-light',
  'a-kohbar-painted-to-order',
  'two-fish-for-good-luck',
];

test.describe('the similar-pieces rail (10C §6 — §7.25, FR-PDP-016, PERF-003)', () => {
  test('with JS DISABLED the rail is in the initial HTML: exactly three available cards, the three deterministic neighbours, heading "You might also like" — never a client fetch', async ({
    browser,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await stubImages(page);
    await page.goto(`/products/${RAIL_FIXTURE}`);
    const rail = page.getByTestId('similar-pieces-rail');
    await expect(rail).toHaveCount(1);
    await expect(rail.getByRole('heading', { name: 'You might also like' })).toBeVisible();
    // Exactly three cards, and exactly the deterministic-embedding neighbours.
    await expect(rail.locator('.ui-product-card')).toHaveCount(3);
    const hrefs = await rail
      .locator('.ui-product-card__link')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')));
    expect(hrefs).toEqual(RAIL_EXPECTED_SLUGS.map((slug) => `/products/${slug}`));
    // No sold Piece in any rail, anywhere (§5 AC 2).
    await expect(rail.locator('.ui-product-card--sold')).toHaveCount(0);
    await context.close();
  });

  test('fewer than three qualifying candidates ⇒ NO rail in the DOM at all — no heading, no empty row (§5 AC 1)', async ({
    page,
  }) => {
    await stubImages(page);
    await page.goto(`/products/${NO_RAIL_FIXTURE}`);
    await expect(page.getByTestId('similar-pieces-rail')).toHaveCount(0);
    await expect(page.getByText('You might also like')).toHaveCount(0);
    await expect(page.getByText('Close to the one that sold')).toHaveCount(0);
  });

  test('the sold PDP reads "Close to the one that sold" and every card in it is available (§5 AC 2)', async ({
    page,
  }) => {
    await stubImages(page);
    await page.goto(`/products/${SOLD_RAIL_FIXTURE}`);
    const rail = page.getByTestId('similar-pieces-rail');
    await expect(rail).toHaveCount(1);
    await expect(rail.getByRole('heading', { name: 'Close to the one that sold' })).toBeVisible();
    await expect(rail.locator('.ui-product-card')).toHaveCount(3);
    await expect(rail.locator('.ui-product-card--sold')).toHaveCount(0);
    // The three available members of the edition — never the current (sold) one.
    const hrefs = await rail
      .locator('.ui-product-card__link')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')));
    expect(hrefs).not.toContain(`/products/${SOLD_RAIL_FIXTURE}`);
    for (const href of hrefs) {
      expect(href).toMatch(/^\/products\/tree-of-life-giclee-no-(1|7|12)$/);
    }
  });

  test('the rail contributes zero layout shift: no layout-shift entries with value > 0 on load (PERF-003, §5 AC 6)', async ({
    page,
  }) => {
    await stubImages(page);
    await page.addInitScript(() => {
      const shifts: number[] = [];
      (window as unknown as { __railShifts: number[] }).__railShifts = shifts;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          shifts.push((entry as unknown as { value: number }).value);
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await page.goto(`/products/${RAIL_FIXTURE}`);
    await page.waitForLoadState('networkidle');
    await page.getByTestId('similar-pieces-rail').scrollIntoViewIfNeeded();
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve));
        }),
    );
    const shifts = await page.evaluate(
      () => (window as unknown as { __railShifts: number[] }).__railShifts,
    );
    expect(shifts.filter((value) => value > 0)).toEqual([]);
  });

  test('axe: zero critical/serious on the rail fixture and the sold-rail fixture (§5 AC 8)', async ({
    page,
  }) => {
    await stubImages(page);
    for (const slug of [RAIL_FIXTURE, SOLD_RAIL_FIXTURE]) {
      await page.goto(`/products/${slug}`);
      await expect(page.getByTestId('similar-pieces-rail')).toHaveCount(1);
      const axe = await new AxeBuilder({ page }).analyze();
      expect(
        axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious'),
        slug,
      ).toEqual([]);
    }
  });
});
