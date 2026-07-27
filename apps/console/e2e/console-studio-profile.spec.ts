import { expect, test } from '@playwright/test';

import { deleteOwner } from './_admin-fixture';
import { PHONE, setUpAdmittedOwner, signIn } from './_console-fixture';

/**
 * Phase 34f — the Studio Profile screen must LOAD and render its fields under `next start` for an
 * admitted owner. A regression guard: the page builds a Cloudinary portrait URL server-side, and an
 * off-allowlist width once threw a 500 that only a real render (not a unit test or `build`) exposed.
 * (axe coverage for the console lives in the dedicated a11y specs.)
 */
test.use({ viewport: PHONE });

test('/settings/profile loads (200) and renders the identity fields for the owner', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    const response = await page.goto('/settings/profile');
    expect(response?.status(), '/settings/profile must not 500').toBe(200);

    await expect(page.getByRole('heading', { name: 'Studio profile' })).toBeVisible();
    // The seeded placeholder identity is editable in real inputs (not a wall of empty fields).
    await expect(page.getByLabel(/Your name/)).toHaveValue('Aarti');
    await expect(page.getByLabel(/Studio email/)).toHaveValue('hello@loomandochre.example');
    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible();
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});
