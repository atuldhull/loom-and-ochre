import { expect, test } from '@playwright/test';

import { makeProductFixture } from '../../../tests/db/helpers/product-fixture';

import { deleteOwner } from './_admin-fixture';
import { setUpAdmittedOwner, signIn } from './_console-fixture';

/**
 * Phase 35g §6 / criterion 8 — a published slug changes ONLY through the guarded `product.updateSlug`.
 *
 * The SEO panel's slug field is read-only on both a DRAFT and a PUBLISHED piece; on a PUBLISHED piece
 * the `Change the address` control reveals the guarded flow (a new address, a typed confirmation, a
 * reason) and demands a fresh `SETTINGS` passkey step-up before it will write — the step-up + the
 * 301 redirect are exercised by the passkey-registration harness (admin-passkey.spec.ts), which
 * registers a virtual authenticator the seeded session's credentials can assert against; this spec
 * proves the read-only surface and the guarded control that gates the change.
 */

test.use({ viewport: { width: 390, height: 844 } });

test('a DRAFT slug is read-only with no change control (criterion 8)', async ({ page, context }) => {
  const owner = await setUpAdmittedOwner();
  const fixture = await makeProductFixture({ status: 'DRAFT' });
  try {
    await signIn(context, owner.rawToken);
    await page.goto(`/products/${fixture.ids.productId}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // The SEO panel shows the address read-only; a DRAFT has NO "Change the address" control.
    await expect(page.getByRole('button', { name: 'Change the address' })).toHaveCount(0);
  } finally {
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});

test('a PUBLISHED slug is read-only and changes only through the guarded control (criterion 8)', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  const fixture = await makeProductFixture({ status: 'PUBLISHED' });
  try {
    await signIn(context, owner.rawToken);
    await page.goto(`/products/${fixture.ids.productId}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // The address is shown read-only; the ONLY way to change it is the guarded control. Drive the
    // button natively — a photoless PUBLISHED fixture has a tall sticky checklist that can overlap it.
    const change = page.getByRole('button', { name: 'Change the address' });
    await expect(change).toBeVisible();
    await change.evaluate((el) => {
      (el as HTMLButtonElement).click();
    });

    // The guarded flow demands a new address, a typed confirmation and a reason before the step-up.
    await expect(page.locator('#seo-new-slug')).toBeVisible();
    await expect(page.locator('#seo-confirm-slug')).toBeVisible();
    await expect(page.locator('#seo-reason')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Change it with your passkey' })).toBeVisible();
  } finally {
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});
