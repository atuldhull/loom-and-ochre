import { execFileSync } from 'node:child_process';

import { expect, test } from '@playwright/test';

/**
 * Phase 08b §2.1 / AC 9 / AC 10 — the PDP's 404 rule and the soft-delete read filter.
 *
 * DB fixtures run through the dev stack's own psql (docker-compose.dev.yml — the repo's
 * sanctioned harness for hand-checks). Each mutating test builds its OWN fixture and cleans
 * up in `finally`, and no fixture touches a row any parallel spec asserts on:
 *  - the soft-deleted-Product case INSERTS a brand-new row that is born soft-deleted, so no
 *    live count (the PLP's "Showing 41") ever moves;
 *  - the soft-deleted-Media case hides one PROCESS shot on `kohbar-for-a-wedding-morning`,
 *    a product no other spec reads (the gallery spec uses the Mithila flagship), and PROCESS
 *    is not a role any PLP query touches.
 */

const DRAFT_SLUG = 'kohbar-study-in-red-ochre'; // the seed's only DRAFT — zero Media (06b/06c)
const MEDIA_FIXTURE_SLUG = 'kohbar-for-a-wedding-morning'; // full 8-shot recipe (06c)
const SOFT_DELETED_SLUG = 'verify-8b-soft-deleted-published';
const SOFT_DELETED_ID = 'e2e00000-08bb-4000-8000-000000000001';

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

test('given the DRAFT seed product, when requested, then a real 404 status', async ({ page }) => {
  const response = await page.goto(`/products/${DRAFT_SLUG}`);
  expect(response?.status()).toBe(404);
});

test('given a nonexistent slug and a non-slug-shaped param, when requested, then 404', async ({
  page,
}) => {
  const missing = await page.goto('/products/this-was-never-listed');
  expect(missing?.status()).toBe(404);
  const junk = await page.goto('/products/NOT%20a%20slug!');
  expect(junk?.status()).toBe(404);
});

/**
 * PHASE 15d CHANGED EXACTLY ONE ASSERTION IN THIS FILE, AND THIS IS IT.
 *
 * 08b AC 9 asserted that a DRAFT slug, a SOFT-DELETED Product and a nonexistent slug "all return
 * 404 and render identically". **RD-6 overrides that for the soft-deleted case only: it is now a
 * 410 with its own page** (`apps/storefront/e2e/seo-redirects.spec.ts` asserts the body). The
 * reasoning is not a preference — a 404 says "I have no idea what this is", which is the honest
 * answer for a DRAFT (canon §13.1: never reveal that a draft exists) and for a slug nobody ever
 * used; a soft-deleted Product is the one case where the studio is deliberately asserting "this
 * existed, I withdrew it, stop asking", and SEO-24 wants that said with a 410 rather than left
 * to a crawler to infer.
 *
 * **DRAFT and nonexistent are UNCHANGED: still 404, still byte-identical.** That half of AC 9 is
 * canon §13.1 and 15d did not touch it — it is asserted below, harder than before.
 */
test('given a soft-deleted PUBLISHED product, when requested, then 410 — while DRAFT and nonexistent stay indistinguishable 404s (AC 9, amended by 15d RD-6)', async ({
  page,
}) => {
  // A row born soft-deleted: the deferred DM triggers skip non-live Products, no live count
  // moves.
  psql(
    `INSERT INTO "Product"
       SELECT (jsonb_populate_record(
         null::"Product",
         to_jsonb(p) || jsonb_build_object(
           'id', '${SOFT_DELETED_ID}',
           'slug', '${SOFT_DELETED_SLUG}',
           'deletedAt', now()::text,
           'deleteReason', 'phase-08b e2e fixture'
         )
       )).*
       FROM "Product" p WHERE p."slug" = '${MEDIA_FIXTURE_SLUG}'`,
  );
  try {
    // Compare the SERVER'S OWN responses (no hydration noise): status + rendered text.
    const visibleText = (html: string) =>
      html
        .replace(/<script[\s\S]*?<\/script>/g, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    // 15d / RD-6: the soft-deleted one is now a 410, and it is allowed to say so.
    const goneResponse = await page.request.get(`/products/${SOFT_DELETED_SLUG}`, {
      maxRedirects: 0,
    });
    expect(goneResponse.status(), 'a soft-deleted Product is Gone, not missing (RD-6)').toBe(410);

    // Canon §13.1, unchanged: DRAFT and nonexistent are still 404 and still indistinguishable.
    const bodies: string[] = [];
    for (const slug of [DRAFT_SLUG, 'this-was-never-listed']) {
      const response = await page.request.get(`/products/${slug}`);
      expect(response.status(), `${slug} must be a 404 — never 403, never a draft hint`).toBe(404);
      bodies.push(visibleText(await response.text()));
    }
    expect(bodies[1]).toBe(bodies[0]);
    expect(bodies[0]).not.toMatch(/draft|deleted|unpublished/i);
  } finally {
    psql(`DELETE FROM "Product" WHERE "id" = '${SOFT_DELETED_ID}'`);
  }
});

test('given a soft-deleted Media row, when the PDP renders, then the shot is gone and the counter reads n / 7 (AC 10)', async ({
  page,
}) => {
  const hidden = psql(
    `UPDATE "Media" SET "deletedAt" = now()
      WHERE "ownerType" = 'PRODUCT'
        AND "ownerId" = (SELECT "id" FROM "Product" WHERE "slug" = '${MEDIA_FIXTURE_SLUG}')
        AND "role" = 'PROCESS'
      RETURNING "id"`,
  );
  expect(hidden, 'the fixture PROCESS shot must exist to be hidden').not.toBe('');
  try {
    await page.goto(`/products/${MEDIA_FIXTURE_SLUG}`);
    const slides = page.locator('[data-gallery-slide]');
    await expect(slides).toHaveCount(7);
    await expect(page.locator('[data-gallery-slide][data-role="PROCESS"]')).toHaveCount(0);
    await expect(page.locator('.ui-gallery__counter')).toHaveText('1 / 7');
  } finally {
    psql(
      `UPDATE "Media" SET "deletedAt" = NULL
        WHERE "ownerType" = 'PRODUCT'
          AND "ownerId" = (SELECT "id" FROM "Product" WHERE "slug" = '${MEDIA_FIXTURE_SLUG}')
          AND "role" = 'PROCESS'`,
    );
  }
});

test('given the seed, when checked, then no PUBLISHED product has zero live media — the §2.3 invariant fails loudly here, never silently in the page', () => {
  const offenders = psql(
    `SELECT count(*) FROM "Product" p
      WHERE p."status" = 'PUBLISHED' AND p."deletedAt" IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM "Media" m
           WHERE m."ownerType" = 'PRODUCT' AND m."ownerId" = p."id" AND m."deletedAt" IS NULL
        )`,
  );
  expect(offenders).toBe('0');
});
