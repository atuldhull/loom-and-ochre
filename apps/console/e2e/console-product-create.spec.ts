import { db, dbUnpooled } from '@repo/db';
import { expect, test } from '@playwright/test';
import { sql } from 'drizzle-orm';

import { makeProductFixture } from '../../../tests/db/helpers/product-fixture';

import { deleteOwner } from './_admin-fixture';
import { setUpAdmittedOwner, signIn } from './_console-fixture';

/**
 * Phase 35f §6 — the three-question start and the Ready-to-publish checklist, at the phone design
 * viewport 390×844.
 *
 * Criterion 1: name → kind → category → a real DRAFT exists (and, for ONE_OF_A_KIND, a Piece with a
 * `pieceCode`, per ADM-004) → you land on `/products/[productId]`. No other field is required.
 *
 * Criterion 2: for an incomplete DRAFT the checklist lists the FULL set of unmet conditions at once
 * (ADM-003), each in the gate's own words, and a `Fix this` link MOVES real focus to `fieldPath`.
 * (`tiny-rattle-bear` does not exist post-AMENDMENT-02; a fresh incomplete DRAFT is the fixture.)
 */

test.use({ viewport: { width: 390, height: 844 } });

/**
 * Delete a Product created by the three-question start, in FK order and in ONE transaction: the
 * "every live Product has a variant" guard is a DEFERRED constraint checked at COMMIT, so the
 * variant and its Product must go together (the same reason `makeProductFixture` cleans up atomically).
 * The AuditLog row is append-only and stays — exactly as the conflict spec leaves its rows.
 */
async function deleteCreatedProduct(productId: string): Promise<void> {
  await dbUnpooled.transaction(async (tx) => {
    const variantIds = sql`(SELECT "id" FROM "ProductVariant" WHERE "productId" = ${productId})`;
    await tx.execute(sql`DELETE FROM "Piece" WHERE "variantId" IN ${variantIds}`);
    await tx.execute(sql`DELETE FROM "InventoryItem" WHERE "variantId" IN ${variantIds}`);
    await tx.execute(sql`DELETE FROM "VariantPrice" WHERE "variantId" IN ${variantIds}`);
    await tx.execute(sql`DELETE FROM "ProductVariant" WHERE "productId" = ${productId}`);
    await tx.execute(sql`DELETE FROM "Product" WHERE "id" = ${productId}`);
  });
}

test('the three-question start commits a DRAFT with a Piece and lands in the editor (criterion 1)', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  // A fixture supplies one leaf Category the picker can offer (and cleans up its own graph).
  const leafFixture = await makeProductFixture({ status: 'DRAFT' });
  let createdId: string | null = null;
  try {
    await signIn(context, owner.rawToken);
    await page.goto('/products/new');

    await page.getByLabel('What is this piece called?').fill('A quiet indigo study');
    // ONE_OF_A_KIND is the default kind; choose the fixture's leaf by its real option value.
    await page.selectOption('.new-product select', leafFixture.ids.categoryLeafId);
    await page.getByRole('button', { name: 'Start this piece' }).click();

    // Landed in the editor at /products/<uuid>.
    await page.waitForURL(/\/products\/[0-9a-f-]{36}$/);
    createdId = new URL(page.url()).pathname.split('/').pop() ?? null;
    expect(createdId).not.toBeNull();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // A real DRAFT, and a Piece with a system-issued pieceCode (ADM-004).
    const product = await db.execute(
      sql`SELECT "status", "title" FROM "Product" WHERE "id" = ${createdId}`,
    );
    expect((product.rows[0] as { status: string }).status).toBe('DRAFT');
    expect((product.rows[0] as { title: string }).title).toBe('A quiet indigo study');

    const piece = await db.execute(sql`
      SELECT p."pieceCode" FROM "Piece" p
      JOIN "ProductVariant" v ON v."id" = p."variantId"
      WHERE v."productId" = ${createdId}
    `);
    expect(piece.rows.length).toBe(1);
    expect((piece.rows[0] as { pieceCode: string }).pieceCode.length).toBeGreaterThan(0);
  } finally {
    if (createdId !== null) await deleteCreatedProduct(createdId);
    await leafFixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});

test('the checklist lists every unmet condition at once, and Fix this moves focus (criterion 2)', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  // An incomplete DRAFT: a valid graph with NO media, NO tags and NO story/description — so the gate
  // returns the media, tag and copy failures all at once.
  const fixture = await makeProductFixture({ status: 'DRAFT' });
  try {
    await signIn(context, owner.rawToken);
    await page.goto(`/products/${fixture.ids.productId}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // The SET of unmet conditions, each in the gate's own words (assert on the set, not the count).
    const expectedMessages = [
      'There is no main photograph yet',
      'There is no close-up of the texture',
      'There is no photo showing scale',
      'The description is too short',
      'The maker story is too short',
      'Say what this is made of',
      'Say how it was made',
      'Choose between one and three colour families',
      'Choose exactly one size class',
    ];
    for (const message of expectedMessages) {
      await expect(page.getByText(message, { exact: false })).toBeVisible();
    }

    // Fix this on the story MOVES real focus to the story textarea (not merely scroll).
    const storyRow = page
      .getByRole('listitem')
      .filter({ hasText: 'The maker story is too short' });
    await storyRow.getByRole('button', { name: /^Fix this:/ }).click();
    await expect(page.locator('#product-copy-storyHtml')).toBeFocused();
  } finally {
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});

test('words save through product.update while Cloudinary is DEGRADED (criteria 4 and 6)', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  const fixture = await makeProductFixture({ status: 'DRAFT' });
  const productId = fixture.ids.productId;
  // The e2e server runs with CLOUDINARY_CLOUD_NAME unset (⇒ "unconfigured" ⇒ Cloudinary DEGRADED).
  // `product.update` is gated on `catalogue.write`, never `media.write`, and touches no Cloudinary
  // call — so a text save must still land. There is no price input on the page to touch either.
  const story =
    'This little study began as a single skein of hand-dyed indigo wool that I could not stop ' +
    'turning over in the light, and it slowly became a small quiet piece about patience, about ' +
    'the way a colour deepens when you are not looking, and about the hours a pair of hands can ' +
    'fold into something no bigger than a palm.';
  try {
    await signIn(context, owner.rawToken);
    await page.goto(`/products/${productId}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    await page.locator('#product-copy-storyHtml').fill(story);
    // The Copy panel's own form (ConsoleForm sets aria-label to the formId) — not the Basics form.
    const copyForm = page.locator('form[aria-label="product-copy"]');
    await copyForm.getByRole('button', { name: 'Save' }).click();

    await expect(copyForm.getByText('Saved.')).toBeVisible();

    const row = await db.execute(sql`SELECT "storyHtml" FROM "Product" WHERE "id" = ${productId}`);
    expect((row.rows[0] as { storyHtml: string | null }).storyHtml).toBe(story);
  } finally {
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});
