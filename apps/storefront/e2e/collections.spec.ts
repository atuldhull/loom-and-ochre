import { execFileSync } from 'node:child_process';

import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/**
 * Phase 13a — `/collections/[slug]` (PRD §5.1.6, PAGE-006; phase file §6).
 *
 * DB fixtures run through the dev stack's own psql (the 8b/9b pattern): every mutating test
 * builds its OWN fixture rows and restores/deletes in `finally`. Expected orders and counts
 * are DERIVED from the database inside the test (SELECTs), never retyped — the meta strip
 * and the grid must equal what psql says, digit for digit.
 *
 * The Sanity intro renders only when the last-good cache is warm (`pnpm sanity:seed` against
 * a Redis-REST endpoint); cold, the words are honestly omitted (§2.6). Copy-level intro
 * assertions therefore skip when cold — the commerce assertions never skip.
 */

const SOLD_ARCHIVE = '/collections/the-sold-archive';
const CURATED = '/collections/gifts-for-a-new-home'; // manual set, curated default, 7 members
const SOLD_PDP = '/products/raja-salhesh-in-procession'; // SOLD_ARCHIVED member, soldAt set

/** No countdown token anywhere, in any state (NN-01/NN-02, AC 3/10). */
const COUNTDOWN = /countdown|days left|hurry|ends in|[0-9]+:[0-9]{2}:[0-9]{2}/i;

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

/** The rendered card slugs, in DOM order. */
async function cardSlugs(page: import('@playwright/test').Page): Promise<string[]> {
  const hrefs = await page
    .locator('.ui-product-card__link')
    .evaluateAll((links) => links.map((a) => a.getAttribute('href') ?? ''));
  return hrefs.map((href) => href.replace('/products/', ''));
}

test.describe('the sold archive (AC 2, FR-PLP-008, SEO-004)', () => {
  test('collection page is noindex,follow while a member PDP stays index,follow with SoldOut — and zero add-to-cart in the DOM', async ({
    page,
    request,
  }) => {
    const response = await page.goto(SOLD_ARCHIVE);
    expect(response?.status()).toBe(200);

    // Robots read from the RESPONSE HTML, not the source (AC 2).
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex.*follow/);

    // Every member is SOLD_ARCHIVED: every card scrimmed, struck-but-visible price.
    const cardCount = await page.locator('.ui-product-card').count();
    expect(cardCount).toBeGreaterThan(0);
    await expect(page.locator('.ui-product-card--sold')).toHaveCount(cardCount);
    await expect(page.locator('.ui-product-card__scrim')).toHaveCount(cardCount);
    await expect(page.locator('.ui-price--struck').first()).toBeVisible();

    // Zero add-to-cart affordance — not even a disabled one (the curl-shaped check).
    const html = (await request.get(SOLD_ARCHIVE).then((r) => r.text())).toLowerCase();
    expect(html).not.toContain('add to cart');
    expect(html).not.toContain('add to bag');
    await expect(page.locator('[data-testid="add-to-cart"]')).toHaveCount(0);

    // D1 (14g): the tail CTA is an ENQUIRY invitation to the contact page — `/commissions`
    // is phase 43 (M4) and does not exist, so nothing in M1 may link to it.
    await expect(page.getByRole('link', { name: 'Enquire about a commission' })).toHaveAttribute(
      'href',
      '/pages/contact',
    );

    // The member PDP stays indexed with SoldOut (phase 10's; verified, untouched).
    const pdp = await page.goto(SOLD_PDP);
    expect(pdp?.status()).toBe(200);
    const robots = await page.locator('meta[name="robots"]').getAttribute('content');
    expect(robots).toContain('index');
    expect(robots).not.toContain('noindex');
    const pdpHtml = await page.content();
    expect(pdpHtml).toContain('https://schema.org/SoldOut');
  });

  test('default sort is newest-sold: soldAt DESC from the DB, digit for digit', async ({
    page,
  }) => {
    const expected = psql(
      `SELECT p."slug" FROM "CollectionMember" cm
       JOIN "Collection" col ON col."id" = cm."collectionId" AND col."slug" = 'the-sold-archive'
       JOIN "Product" p ON p."id" = cm."productId"
       WHERE p."status" = 'PUBLISHED' AND p."deletedAt" IS NULL
       ORDER BY (p."availabilityType" = 'SOLD_ARCHIVED') ASC, p."soldAt" DESC NULLS LAST,
                p."publishedAt" DESC NULLS LAST, p."id" ASC`,
    )
      .split('\n')
      .filter((slug) => slug !== '');
    await page.goto(SOLD_ARCHIVE);
    expect(await cardSlugs(page)).toEqual(expected);
  });
});

test.describe('curated order and the meta strip (AC 1)', () => {
  test('members render in CollectionMember.position order (sold last), and the meta numbers equal the DB aggregates', async ({
    page,
  }) => {
    const expected = psql(
      `SELECT p."slug" FROM "CollectionMember" cm
       JOIN "Collection" col ON col."id" = cm."collectionId" AND col."slug" = 'gifts-for-a-new-home'
       JOIN "Product" p ON p."id" = cm."productId"
       WHERE p."status" = 'PUBLISHED' AND p."deletedAt" IS NULL
       ORDER BY (p."availabilityType" = 'SOLD_ARCHIVED') ASC, cm."position" ASC,
                p."publishedAt" DESC NULLS LAST, p."id" ASC`,
    )
      .split('\n')
      .filter((slug) => slug !== '');

    const [memberCount, availableCount] = psql(
      `SELECT COUNT(*), COUNT(*) FILTER (WHERE p."availabilityType" <> 'SOLD_ARCHIVED')
       FROM "CollectionMember" cm
       JOIN "Collection" col ON col."id" = cm."collectionId" AND col."slug" = 'gifts-for-a-new-home'
       JOIN "Product" p ON p."id" = cm."productId"
       WHERE p."status" = 'PUBLISHED' AND p."deletedAt" IS NULL`,
    ).split('|');
    const minMinor = psql(
      `SELECT MIN(vp."priceMinor") FROM "CollectionMember" cm
       JOIN "Collection" col ON col."id" = cm."collectionId" AND col."slug" = 'gifts-for-a-new-home'
       JOIN "Product" p ON p."id" = cm."productId"
       JOIN "ProductVariant" v ON v."productId" = p."id" AND v."deletedAt" IS NULL
       JOIN "VariantPrice" vp ON vp."variantId" = v."id" AND vp."currency" = 'INR' AND vp."deletedAt" IS NULL
       WHERE p."status" = 'PUBLISHED' AND p."deletedAt" IS NULL
         AND p."availabilityType" <> 'SOLD_ARCHIVED'`,
    );

    await page.goto(CURATED);
    expect(await cardSlugs(page)).toEqual(expected);

    // Exactly one h1 — the Collection title.
    await expect(page.locator('h1')).toHaveCount(1);

    // The meta strip: `{n} pieces · {m} still available · from ₹…` — DB digits, lakh-grouped.
    const strip = page.locator('.ui-collection-meta');
    const expectedFrom = new Intl.NumberFormat('en-IN').format(Number(minMinor) / 100);
    await expect(strip).toHaveText(
      `${memberCount} pieces · ${availableCount} still available · from ₹${expectedFrom}`,
    );

    // No countdown token anywhere in the DOM (AC 10).
    expect(await page.content()).not.toMatch(COUNTDOWN);
  });

  test('?sort=price-asc is noindex,follow with a clean canonical; sold sorts last even then; back to Curated restores the hand order (AC 4/5)', async ({
    page,
    baseURL,
  }) => {
    await page.goto(`${CURATED}?sort=price-asc`);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex.*follow/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      `${baseURL ?? 'http://localhost:3000'}${CURATED}`,
    );

    // price-asc order from the DB — the isSold pre-sort key first (FR-PLP-006).
    const expectedAsc = psql(
      `SELECT p."slug" FROM "CollectionMember" cm
       JOIN "Collection" col ON col."id" = cm."collectionId" AND col."slug" = 'gifts-for-a-new-home'
       JOIN "Product" p ON p."id" = cm."productId"
       JOIN "ProductVariant" dv ON dv."productId" = p."id" AND dv."isDefault" AND dv."deletedAt" IS NULL
       LEFT JOIN "VariantPrice" vp ON vp."variantId" = dv."id" AND vp."currency" = 'INR' AND vp."deletedAt" IS NULL
       WHERE p."status" = 'PUBLISHED' AND p."deletedAt" IS NULL
       ORDER BY (p."availabilityType" = 'SOLD_ARCHIVED') ASC, vp."priceMinor" ASC,
                p."publishedAt" DESC NULLS LAST, p."id" ASC`,
    )
      .split('\n')
      .filter((slug) => slug !== '');
    expect(await cardSlugs(page)).toEqual(expectedAsc);

    // The select reflects the applied sort; switching back restores the exact hand order.
    await expect(page.locator('#plp-sort')).toHaveValue('price-asc');
    await page.goto(CURATED);
    const expectedCurated = psql(
      `SELECT p."slug" FROM "CollectionMember" cm
       JOIN "Collection" col ON col."id" = cm."collectionId" AND col."slug" = 'gifts-for-a-new-home'
       JOIN "Product" p ON p."id" = cm."productId"
       WHERE p."status" = 'PUBLISHED' AND p."deletedAt" IS NULL
       ORDER BY (p."availabilityType" = 'SOLD_ARCHIVED') ASC, cm."position" ASC,
                p."publishedAt" DESC NULLS LAST, p."id" ASC`,
    )
      .split('\n')
      .filter((slug) => slug !== '');
    expect(await cardSlugs(page)).toEqual(expectedCurated);
  });
});

test.describe('scheduling and the empty states (AC 3/10, §2.4/§2.6)', () => {
  test('an empty Collection WITH startsAt is 200 + noindex + the date in words; WITHOUT startsAt it is a 404', async ({
    page,
  }) => {
    const slug = `e2e-empty-collection-13a`;
    try {
      psql(
        `INSERT INTO "Collection" ("id", "slug", "title", "isFeatured", "robots", "startsAt")
         VALUES (gen_random_uuid(), '${slug}', 'An Empty Test Collection', false, 'index, follow',
                 '2027-08-14T19:00:00+05:30')
         ON CONFLICT ("slug") DO UPDATE SET "startsAt" = excluded."startsAt", "deletedAt" = NULL`,
      );
      const response = await page.goto(`/collections/${slug}`);
      expect(response?.status()).toBe(200);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
      // The honest date, in words, with the timezone named — Saturday 14 Aug 2027, 7 pm IST.
      await expect(page.getByText('Opens Saturday 14 August 2027, 7 pm IST.')).toBeVisible();
      // D1: the waitlist is phase 41 — "tell me when it opens" reaches a human instead.
      await expect(page.getByRole('link', { name: 'Tell me when it opens' })).toHaveAttribute(
        'href',
        '/pages/contact',
      );
      // No countdown token anywhere in the DOM, and no grid.
      expect(await page.content()).not.toMatch(COUNTDOWN);
      await expect(page.locator('.ui-product-card')).toHaveCount(0);

      // Clear startsAt → the same URL is a real 404 (§6.6.2 — the adjudicated side).
      psql(`UPDATE "Collection" SET "startsAt" = NULL WHERE "slug" = '${slug}'`);
      const gone = await page.goto(`/collections/${slug}`);
      expect(gone?.status()).toBe(404);
    } finally {
      psql(`DELETE FROM "Collection" WHERE "slug" = '${slug}'`);
    }
  });

  test('a dated open Collection renders ONE "Made between" line in words; past endsAt it stays live with the closed line — no countdown in any state', async ({
    page,
  }) => {
    try {
      // Open with both dates (started last October, ends far ahead).
      psql(
        `UPDATE "Collection" SET "startsAt" = '2025-10-01T00:00:00+05:30',
           "endsAt" = '2026-12-15T00:00:00+05:30' WHERE "slug" = 'gifts-for-a-new-home'`,
      );
      await page.goto(CURATED);
      const madeBetween = page.getByText('Made between October 2025 and December 2026.');
      await expect(madeBetween).toHaveCount(1); // once, not twice (AC 10)
      expect(await page.content()).not.toMatch(COUNTDOWN);
      await expect(page.locator('.ui-product-card').first()).toBeVisible();

      // Closed: endsAt in the past — the page stays live and indexed, one quiet line.
      psql(
        `UPDATE "Collection" SET "endsAt" = '2026-01-15T00:00:00+05:30' WHERE "slug" = 'gifts-for-a-new-home'`,
      );
      const response = await page.goto(CURATED);
      expect(response?.status()).toBe(200);
      await expect(page.getByText('This collection has closed.')).toHaveCount(1);
      const robots = await page.locator('meta[name="robots"]').getAttribute('content');
      expect(robots).not.toContain('noindex');
      await expect(page.locator('.ui-product-card').first()).toBeVisible();
      expect(await page.content()).not.toMatch(COUNTDOWN);
    } finally {
      psql(
        `UPDATE "Collection" SET "startsAt" = NULL, "endsAt" = NULL WHERE "slug" = 'gifts-for-a-new-home'`,
      );
    }
  });
});

test.describe('the related-Categories row and the journal absence (AC 11)', () => {
  test('the row links exactly the members’ L1 Categories, named from CATEGORY_TREE — and no journal card exists', async ({
    page,
  }) => {
    const expectedL1 = psql(
      `SELECT DISTINCT l1."slug" FROM "CollectionMember" cm
       JOIN "Collection" col ON col."id" = cm."collectionId" AND col."slug" = 'gifts-for-a-new-home'
       JOIN "Product" p ON p."id" = cm."productId"
       JOIN "Category" leaf ON leaf."id" = p."categoryId"
       JOIN "Category" l1 ON l1."id" = leaf."parentId"
       WHERE p."status" = 'PUBLISHED' AND p."deletedAt" IS NULL
       ORDER BY l1."slug"`,
    )
      .split('\n')
      .filter((slug) => slug !== '');

    await page.goto(CURATED);
    const row = page.getByRole('navigation', { name: 'Categories in this collection' });
    const hrefs = await row
      .locator('a')
      .evaluateAll((links) => links.map((a) => a.getAttribute('href') ?? ''));
    expect([...hrefs].sort()).toEqual(expectedL1.map((slug) => `/shop/${slug}`).sort());

    // No JournalCard on this page — §1.2 #2: JOURNAL_POST has no Collection tag. (The footer's
    // inert /journal link is shell chrome on every route; the assertion is about the page body.)
    await expect(page.locator('.ui-journal-card, [class*="journal-card"]')).toHaveCount(0);
    await expect(page.locator('article', { hasText: 'Journal' })).toHaveCount(0);
  });
});

test.describe('degradation (AC 6 — Sanity down is invisible to commerce)', () => {
  test('the page 200s with hero, title, meta strip and grid even when the intro is unavailable', async ({
    page,
  }) => {
    // Sanity is UNCONFIGURED in this stack (the hard rule) — every editorial read degrades
    // to last-good (warm ⇒ words) or null (cold ⇒ words omitted). Commerce must hold either way.
    const response = await page.goto(CURATED);
    expect(response?.status()).toBe(200);
    await expect(page.locator('h1')).toHaveText('Gifts for a New Home');
    await expect(page.locator('.ui-collection-meta')).toBeVisible();
    await expect(page.locator('.ui-product-card').first()).toBeVisible();
    // No error copy and no empty band in either state (§2.6).
    expect(await page.content()).not.toContain('an error occurred');
  });
});

test.describe('axe (AC 9 — zero critical/serious at all five breakpoints)', () => {
  const widths = [480, 768, 1024, 1280, 1536] as const;
  for (const width of widths) {
    test(`the sold archive and a normal collection pass axe at ${String(width)}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      for (const path of [SOLD_ARCHIVE, CURATED]) {
        await page.goto(path);
        const results = await new AxeBuilder({ page }).analyze();
        const serious = results.violations.filter(
          (violation) => violation.impact === 'critical' || violation.impact === 'serious',
        );
        expect(
          serious,
          `${path} @ ${String(width)}px: ${JSON.stringify(serious, null, 2)}`,
        ).toEqual([]);
      }
    });
  }
});
