import { newId } from '@repo/core';
import { dbUnpooled, db } from '@repo/db';
import { expect, test } from '@playwright/test';
import { sql } from 'drizzle-orm';

import { deleteOwner } from './_admin-fixture';
import { setUpAdmittedOwner, signIn } from './_console-fixture';

/**
 * Phase 35g §6 — criteria 3, 4, 5: a toys-leaf DRAFT cannot be published on a guess, and the
 * child-safety facts are never defaulted. At the phone viewport 390×844.
 *
 * The seed's `tiny-rattle-bear` does not exist post-AMENDMENT-02 (toys are dormant), so this spec
 * CONSTRUCTS an incomplete toys-leaf DRAFT: everything the gate wants EXCEPT the toy-safety record
 * and the photographs. The pinned Ready-to-publish checklist then names every child-safety fact it
 * still needs (fill, eye type, certification decision, loose-parts/age), the Publish button is
 * disabled with the reason visible, and the Product stays DRAFT. Recording the facts clears those
 * rows; safety-plastic eyes on a toy graded under three is refused, and the panel says so before she
 * saves.
 */

test.use({ viewport: { width: 390, height: 844 } });

const STORY =
  'This softie was crocheted slowly over three evenings from undyed cotton, worked in tight single ' +
  'stitches so nothing can be pulled loose, and finished with a gentle wash and a long air dry by ' +
  'the window until every strand had settled and relaxed into its final soft and rounded shape.';

type ToysFixture = { productId: string; variantId: string; categoryLeafId: string; categoryL1Id: string };

async function makeIncompleteToysDraft(): Promise<ToysFixture> {
  const suffix = newId();
  const ids: ToysFixture = {
    productId: newId(),
    variantId: newId(),
    categoryLeafId: newId(),
    categoryL1Id: newId(),
  };
  await dbUnpooled.transaction(async (tx) => {
    // Self-heal: the `toys` L1 slug must be EXACTLY 'toys' (the gate's toys-leaf test) and is UNIQUE,
    // so a run that was killed mid-test (a Playwright timeout can abort before `finally`) would leak
    // one and block every re-run. Drop any pre-existing `toys` tree first — it is dormant/unseeded at
    // launch (AMENDMENT-02), so anything here is a prior leak, safe to remove.
    const stale = await tx.execute(sql`SELECT "id" FROM "Category" WHERE "slug" = 'toys'`);
    for (const row of stale.rows as { id: string }[]) {
      const leaves = await tx.execute(sql`SELECT "id" FROM "Category" WHERE "parentId" = ${row.id}`);
      for (const leaf of leaves.rows as { id: string }[]) {
        const prods = await tx.execute(sql`SELECT "id" FROM "Product" WHERE "categoryId" = ${leaf.id}`);
        for (const prod of prods.rows as { id: string }[]) {
          const vids = sql`(SELECT "id" FROM "ProductVariant" WHERE "productId" = ${prod.id})`;
          await tx.execute(sql`DELETE FROM "ProductTag" WHERE "productId" = ${prod.id}`);
          await tx.execute(sql`DELETE FROM "ProductToySafety" WHERE "productId" = ${prod.id}`);
          await tx.execute(sql`DELETE FROM "Piece" WHERE "variantId" IN ${vids}`);
          await tx.execute(sql`DELETE FROM "InventoryItem" WHERE "variantId" IN ${vids}`);
          await tx.execute(sql`DELETE FROM "VariantPrice" WHERE "variantId" IN ${vids}`);
          await tx.execute(sql`DELETE FROM "ProductVariant" WHERE "productId" = ${prod.id}`);
          await tx.execute(sql`DELETE FROM "Product" WHERE "id" = ${prod.id}`);
        }
        await tx.execute(sql`DELETE FROM "Category" WHERE "id" = ${leaf.id}`);
      }
      await tx.execute(sql`DELETE FROM "Category" WHERE "id" = ${row.id}`);
    }

    // The reserved `toys` L1 (slug exactly 'toys' — the gate's toys-leaf test) is dormant and
    // unseeded at launch; construct it here and remove it on cleanup.
    await tx.execute(sql`
      INSERT INTO "Category" ("id","slug","title","parentId","depth","position")
      VALUES (${ids.categoryL1Id}, 'toys', 'Toys', NULL, 1, 99)
    `);
    await tx.execute(sql`
      INSERT INTO "Category" ("id","slug","title","parentId","depth","position")
      VALUES (${ids.categoryLeafId}, ${`crochet-toys-${suffix}`}, 'Crochet toys', ${ids.categoryL1Id}, 2, 1)
    `);
    await tx.execute(sql`
      INSERT INTO "Product" ("id","slug","title","availabilityType","categoryId","leadTimeDays",
                             "status","descriptionHtml","storyHtml","hsCode","countryOfOrigin",
                             "materialsDeclaration","isHandmadeDeclaration","netWeightGrams",
                             "customsValueUsdMinor")
      VALUES (${ids.productId}, ${`woolly-friend-${suffix}`}, 'Woolly Friend',
              CAST('LIMITED_STOCK' AS "availability_type"), ${ids.categoryLeafId}, 2, 'DRAFT',
              ${`<p>${STORY}</p>`}, ${`<p>${STORY}</p>`}, '9503', 'IN',
              'Undyed cotton yarn, polyester fill', true, 200, 4500)
    `);
    await tx.execute(sql`
      INSERT INTO "ProductVariant" ("id","productId","sku","variantSlug","title","weightGrams",
                                    "dimensionsMmJson","position","isDefault")
      VALUES (${ids.variantId}, ${ids.productId}, ${`SKU-TOY-${suffix}`}, 'default', 'Default', 200,
              ${JSON.stringify({ w: 120, h: 180, d: 90 })}::jsonb, 1, true)
    `);
    await tx.execute(sql`
      INSERT INTO "VariantPrice" ("id","variantId","currency","priceMinor")
      VALUES (${newId()}, ${ids.variantId}, 'INR', 500000)
    `);
    await tx.execute(sql`
      INSERT INTO "InventoryItem" ("id","variantId","quantity","reservedQuantity","trackInventory")
      VALUES (${newId()}, ${ids.variantId}, 3, 0, true)
    `);
    // The required tag set (one per type the gate counts) — any value satisfies the TYPE count.
    for (const type of ['material', 'technique', 'colour-family', 'size-class']) {
      await tx.execute(sql`
        INSERT INTO "ProductTag" ("productId","tagId")
        SELECT ${ids.productId}, "id" FROM "Tag"
        WHERE "type" = ${type} AND "deletedAt" IS NULL ORDER BY "slug" LIMIT 1
      `);
    }
  });
  return ids;
}

async function cleanupToysDraft(ids: ToysFixture): Promise<void> {
  await dbUnpooled.transaction(async (tx) => {
    await tx.execute(sql`DELETE FROM "ProductTag" WHERE "productId" = ${ids.productId}`);
    await tx.execute(sql`DELETE FROM "ProductToySafety" WHERE "productId" = ${ids.productId}`);
    await tx.execute(sql`DELETE FROM "InventoryItem" WHERE "variantId" = ${ids.variantId}`);
    await tx.execute(sql`DELETE FROM "VariantPrice" WHERE "variantId" = ${ids.variantId}`);
    await tx.execute(sql`DELETE FROM "ProductVariant" WHERE "id" = ${ids.variantId}`);
    await tx.execute(sql`DELETE FROM "Product" WHERE "id" = ${ids.productId}`);
    await tx.execute(sql`DELETE FROM "Category" WHERE "id" = ${ids.categoryLeafId}`);
    await tx.execute(sql`DELETE FROM "Category" WHERE "id" = ${ids.categoryL1Id}`);
  });
}

test('a toys-leaf DRAFT names every unrecorded child-safety fact and stays DRAFT (criteria 3, 4, 5)', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  const ids = await makeIncompleteToysDraft();
  try {
    await signIn(context, owner.rawToken);
    await page.goto(`/products/${ids.productId}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // ── The pinned checklist names each unrecorded child-safety fact (nothing is defaulted). ─────
    await expect(
      page.getByText('Say what this toy is filled with. A child-safety record cannot be blank here.'),
    ).toBeVisible();
    await expect(page.getByText('Say what kind of eyes this toy has.', { exact: false })).toBeVisible();
    await expect(
      page.getByText('Record the safety-certification decision for this toy', { exact: false }),
    ).toBeVisible();

    // The Publish button is disabled while the gate is non-empty (the reason is the checklist above).
    await expect(page.getByRole('button', { name: 'Publish this piece' })).toBeDisabled();

    // No toy-safety radio is pre-checked — the initial DOM records nothing (criterion 4).
    expect(await page.getByRole('radio', { name: 'Polyester fill' }).isChecked()).toBe(false);
    expect(await page.getByRole('radio', { name: 'Embroidered (stitched)' }).isChecked()).toBe(false);
    expect(await page.getByRole('radio', { name: 'It is safety-certified' }).isChecked()).toBe(false);

    // The Product is DRAFT and has NOT moved.
    const before = await db.execute(sql`SELECT "status" FROM "Product" WHERE "id" = ${ids.productId}`);
    expect((before.rows[0] as { status: string }).status).toBe('DRAFT');

    // The tall sticky checklist overlaps mid-viewport for a bare fixture, so a coordinate click would
    // hit the overlay; drive controls natively (`el.click()`) — `onChange` fires exactly as a tap.
    // `.fill()` needs no such help (it focuses + types; it does not hit-test for coverage).
    const clickRadio = (name: string): Promise<void> =>
      page.getByRole('radio', { name }).evaluate((el) => {
        (el as HTMLInputElement).click();
      });

    // ── Safety-plastic eyes on a toy graded under three: the panel says so BEFORE she saves. ─────
    await page.locator('#toy-age').fill('18');
    await clickRadio('Safety-plastic');
    await expect(page.getByText('Safety-plastic eyes are not allowed on a toy', { exact: false })).toBeVisible();

    // ── Record the facts honestly: age 36, loose parts, fill, embroidered eyes, an OQ-15 decision. ─
    await page.locator('#toy-age').fill('36');
    await clickRadio('Yes, it has loose or small parts');
    await clickRadio('Polyester fill');
    await clickRadio('Embroidered (stitched)');
    await page
      .locator('#toy-declined-reason')
      .fill('It is graded from three years and is labelled not suitable under three.');
    await clickRadio('It is not certified and is sold in India only');
    await page
      .locator('#toy-decision-reason')
      .fill('Sold in India only; not submitted for external certification.');
    await page.getByRole('button', { name: 'Save the safety record' }).evaluate((el) => {
      (el as HTMLButtonElement).click();
    });

    // The save reloads the server render; the child-safety rows leave the checklist (media remains).
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(
      page.getByText('Say what this toy is filled with. A child-safety record cannot be blank here.'),
    ).toHaveCount(0);
    await expect(page.getByText('Say what kind of eyes this toy has.', { exact: false })).toHaveCount(0);
    await expect(
      page.getByText('Record the safety-certification decision for this toy', { exact: false }),
    ).toHaveCount(0);

    // Still DRAFT — the only thing left is the photographs (35h), which the checklist still names.
    const after = await db.execute(sql`SELECT "status" FROM "Product" WHERE "id" = ${ids.productId}`);
    expect((after.rows[0] as { status: string }).status).toBe('DRAFT');
    await expect(page.getByText('There is no main photograph yet.', { exact: false })).toBeVisible();
  } finally {
    await cleanupToysDraft(ids);
    await deleteOwner(owner.adminUserId);
  }
});
