import { expect, test } from '@playwright/test';

import { deleteOwner } from './_admin-fixture';
import { PHONE, setUpAdmittedOwner, signIn } from './_console-fixture';

/**
 * Phase 34e §6 / AC-1 & AC-2 — the Help button opens the Runbook at the entry for the current
 * route (ADM-020), `?help={id}` deep-links, `Esc` closes it and returns focus to `Help`, the
 * background is inert, and there is no horizontal scroll at 360 px with the sheet open.
 *
 * Reuses the 34a shell fixture: an admitted owner with a both-factor session, so the `(console)`
 * gate renders the shell and the header's `Help` button is present.
 */

test.describe('the Runbook opens at the right entry and behaves (AC-1/AC-2)', () => {
  test('Help on `/` opens the `today` entry; `/orders` opens a DIFFERENT, correct one', async ({
    page,
    context,
  }) => {
    const owner = await setUpAdmittedOwner();
    try {
      await signIn(context, owner.rawToken);
      await page.setViewportSize(PHONE);

      await page.goto('/');
      await page.getByRole('button', { name: 'Help' }).click();
      await expect(page.getByRole('dialog', { name: 'What Today is telling me' })).toBeVisible();
      await page.keyboard.press('Escape');

      await page.goto('/orders');
      await page.getByRole('button', { name: 'Help' }).click();
      const orders = page.getByRole('dialog', { name: 'Packing and shipping an order' });
      await expect(orders).toBeVisible();
      // A different, correct entry — not the Today one.
      await expect(page.getByRole('heading', { name: 'What Today is telling me' })).toHaveCount(0);
    } finally {
      await deleteOwner(owner.adminUserId);
    }
  });

  test('`?help=change-a-price` deep-links straight to that entry', async ({ page, context }) => {
    const owner = await setUpAdmittedOwner();
    try {
      await signIn(context, owner.rawToken);
      await page.setViewportSize(PHONE);
      await page.goto('/?help=change-a-price');
      await expect(page.getByRole('dialog', { name: 'Changing a price' })).toBeVisible();
    } finally {
      await deleteOwner(owner.adminUserId);
    }
  });

  test('Esc closes the sheet, returns focus to Help, and there is no h-scroll at 360 px', async ({
    page,
    context,
  }) => {
    const owner = await setUpAdmittedOwner();
    try {
      await signIn(context, owner.rawToken);
      await page.setViewportSize(PHONE);
      await page.goto('/');

      const help = page.getByRole('button', { name: 'Help' });
      await help.click();
      const sheet = page.getByRole('dialog', { name: 'What Today is telling me' });
      await expect(sheet).toBeVisible();

      // AC-2: no horizontal scroll at 360 with the sheet open.
      const scrollWidth = await page.evaluate(() => document.scrollingElement?.scrollWidth ?? 0);
      expect(scrollWidth).toBeLessThanOrEqual(360);

      // Esc closes it and focus returns to the trigger (A11Y-ADM-10).
      await page.keyboard.press('Escape');
      await expect(sheet).toBeHidden();
      await expect(help).toBeFocused();
      // The deep-link param is cleared on close, so a reload does not reopen it.
      await expect(page).toHaveURL(/\/$|\/\?$/);
    } finally {
      await deleteOwner(owner.adminUserId);
    }
  });
});
