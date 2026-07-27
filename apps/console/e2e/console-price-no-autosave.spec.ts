import { db } from '@repo/db';
import { expect, test } from '@playwright/test';
import { sql } from 'drizzle-orm';

import { makeProductFixture } from '../../../tests/db/helpers/product-fixture';

import { deleteOwner } from './_admin-fixture';
import { setUpAdmittedOwner, signIn } from './_console-fixture';

/**
 * Phase 35g §6 / criterion 1 — the money path never autosaves (SM-07), at the phone viewport
 * 390×844.
 *
 * Type a new rupee price and then leave — by navigating away, by blurring, by a `beforeunload` — and
 * the `VariantPrice` row in the database is UNCHANGED. Nothing is queued; the ONLY writer is phase
 * 33's `product.updatePrice`, reached solely by an explicit `Set price` → confirm (that path is
 * guarded with a fresh passkey step-up and is exercised by the passkey harness; here we prove the
 * absence of any other write).
 */

test.use({ viewport: { width: 390, height: 844 } });

async function readInrMinor(variantId: string): Promise<string> {
  const result = await db.execute(
    sql`SELECT "priceMinor"::text AS "priceMinor" FROM "VariantPrice"
        WHERE "variantId" = ${variantId} AND "currency" = 'INR' AND "deletedAt" IS NULL`,
  );
  return (result.rows[0] as { priceMinor: string }).priceMinor;
}

test('a typed price is never saved on navigate / blur / beforeunload (criterion 1, SM-07)', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  // 840000 minor = ₹8,400.00.
  const fixture = await makeProductFixture({ status: 'DRAFT', priceMinor: 840000n });
  try {
    await signIn(context, owner.rawToken);
    await page.goto(`/products/${fixture.ids.productId}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    const priceInput = page.locator('#price-inr');
    await expect(priceInput).toBeVisible();

    // ── Type a wildly different price, then BLUR — nothing is written. ──────────────────────────
    await priceInput.fill('99999');
    await page.locator('#price-inr').blur();
    await page.getByRole('heading', { level: 1 }).click();
    expect(await readInrMinor(fixture.ids.variantId)).toBe('840000');

    // ── Type again, then NAVIGATE AWAY (fires beforeunload; Playwright dismisses it) — unchanged. ─
    await priceInput.fill('12345');
    await page.goto('/products');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await readInrMinor(fixture.ids.variantId)).toBe('840000');

    // ── Come back: the field does not carry a "saved" price; the DB is still the original. ───────
    await page.goto(`/products/${fixture.ids.productId}`);
    await expect(page.getByText('₹8,400.00', { exact: false })).toBeVisible();
    expect(await readInrMinor(fixture.ids.variantId)).toBe('840000');
  } finally {
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});
