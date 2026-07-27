import { db } from '@repo/db';
import { expect, test } from '@playwright/test';
import { sql } from 'drizzle-orm';

import { makeProductFixture } from '../../../tests/db/helpers/product-fixture';

import { deleteOwner } from './_admin-fixture';
import { PHONE, seriousViolations, setUpAdmittedOwner, signIn } from './_console-fixture';

/**
 * AC-5 — axe-core: ZERO critical or serious violations on a placeholder route and on the OPEN More
 * sheet. (34c/34d/34e each add their surface to this file: Today, the conflict dialog, the
 * Runbook.)
 */

test('a placeholder route has zero critical or serious axe violations', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/orders');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    expect(await seriousViolations(page)).toStrictEqual([]);
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('Today (/) has zero critical or serious axe violations', async ({ page, context }) => {
  // 34c adds Today to AC-5's surfaces (the More sheet is 34a's, the conflict dialog 34d's, the
  // Runbook 34e's). The seed supplies real triage rows, cards and a studio queue.
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    await page.setViewportSize(PHONE);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Needs you now' })).toBeVisible();

    expect(await seriousViolations(page)).toStrictEqual([]);
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('the open More sheet has zero critical or serious axe violations', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    await page.setViewportSize(PHONE);
    await page.goto('/');

    await page.getByRole('button', { name: 'More' }).click();
    await expect(page.getByRole('dialog', { name: 'All sections' })).toBeVisible();

    expect(await seriousViolations(page)).toStrictEqual([]);
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('the open Runbook (Help sheet) has zero critical or serious axe violations (34e)', async ({
  page,
  context,
}) => {
  // 34e adds the Runbook to AC-5's surfaces (the last of the parent phase's four: Today, the More
  // sheet, the conflict dialog, the Runbook). Tapping Help on `/` opens the sheet at `today`.
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    await page.setViewportSize(PHONE);
    await page.goto('/');

    await page.getByRole('button', { name: 'Help' }).click();
    await expect(page.getByRole('dialog', { name: 'What Today is telling me' })).toBeVisible();

    expect(await seriousViolations(page)).toStrictEqual([]);
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('the ConsoleForm and the OPEN conflict dialog have zero critical/serious violations (34d)', async ({
  page,
  context,
}) => {
  // 34d adds the shared form and its stale-version conflict dialog to AC-5's surfaces.
  const owner = await setUpAdmittedOwner();
  const fixture = await makeProductFixture({ status: 'DRAFT' });
  const productId = fixture.ids.productId;
  try {
    await signIn(context, owner.rawToken);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/_dev/console-form?productId=${productId}`);
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Indigo Fields No. 7');

    // The form itself.
    expect(await seriousViolations(page)).toStrictEqual([]);

    // Provoke the conflict dialog: a concurrent writer bumps the version, then Save.
    await page.getByLabel('Title', { exact: true }).fill('My typed title');
    await db.execute(
      sql`UPDATE "Product" SET "title" = 'Changed elsewhere', "version" = "version" + 1 WHERE "id" = ${productId}`,
    );
    const save = page.getByRole('button', { name: 'Save' });
    await save.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    // The OPEN dialog.
    expect(await seriousViolations(page)).toStrictEqual([]);

    // A11Y-ADM-10: Esc closes it and focus returns to the trigger (the Save button).
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(save).toBeFocused();
  } finally {
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});
