import { expect, test, type Page } from '@playwright/test';

import { deleteOwner } from './_admin-fixture';
import { setMaintenanceMode, setUpAdmittedOwner, signIn } from './_console-fixture';

/**
 * AC-9 (PAGE-ADM-30) — the four system pages answer, and NFR-ADM-14: the Console stays up in
 * maintenance. Each page has an `<h1>`, first-person copy, a link back to Today, and NO stack
 * trace, error code or vendor name.
 */

/** Assert the rendered page carries no stack frame, no `Error:` dump. */
async function noStackTrace(page: Page): Promise<void> {
  const body = await page.innerText('body');
  expect(body).not.toContain('Error:');
  // A stack frame reads like "    at fn (file:12:3)". No such thing may reach the owner.
  expect(body).not.toMatch(/\n\s*at\s+\S+/);
}

test('AC-9 — /403, /500 and /maintenance each render an h1, first-person copy and a link to Today', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);

    const cases: readonly [string, string][] = [
      ['/403', 'This part of the Console is not open to you'],
      ['/500', 'Something went wrong on my side'],
      ['/maintenance', 'The shop is paused for maintenance'],
    ];
    for (const [route, heading] of cases) {
      await page.goto(route);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
      await expect(page.getByRole('link', { name: 'Back to Today' })).toBeVisible();
      await noStackTrace(page);
    }
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('AC-9 — an unknown Console URL renders the not-found page (h1, link to Today, no stack)', async ({
  page,
}) => {
  // No session: a real (console) route sends the gate down its no-session branch, which renders
  // the generic console not-found (SEC-236 — no oracle, and never a /signin redirect).
  const response = await page.goto('/products');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText("I couldn't find that page");
  await expect(page.getByRole('link', { name: 'Back to Today' })).toBeVisible();
  await noStackTrace(page);
});

test('NFR-ADM-14 — with maintenanceMode ON, the Console still loads (/ is 200, not 503)', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    await setMaintenanceMode(true);

    const response = await page.goto('/');
    expect(response?.status()).toBe(200);
    // The shell is up: the Today placeholder renders, and the honest maintenance line shows.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Today');
    await expect(page.getByText('The shop is paused for maintenance', { exact: false })).toBeVisible();
  } finally {
    await setMaintenanceMode(false);
    await deleteOwner(owner.adminUserId);
  }
});
