import { expect, test } from '@playwright/test';

import { deleteOwner } from './_admin-fixture';
import { PHONE, setUpAdmittedOwner, signIn } from './_console-fixture';
import {
  MORE_SHEET_DESTINATIONS,
  PRIMARY_DESTINATIONS,
  RAIL_DESTINATIONS,
} from '../src/ui/nav-config';

/**
 * AC-2 (ADM-148) — **no link in the Console 404s.** A crawl of every nav route, plus the header's
 * `New order` and `Security`, visits each `href` and asserts a 200 with an `<h1>`. And
 * `Open Studio Mode` is ABSENT from the DOM (§2.2 deviation) — a header button that 404s would be
 * the worse defect.
 */

/** Every destination the Console links to, plus the header links. Deduplicated, from the source. */
const CRAWL_ROUTES: readonly string[] = [
  ...new Set([
    ...PRIMARY_DESTINATIONS.map((d) => d.route),
    ...PRIMARY_DESTINATIONS.flatMap((d) => (d.children ?? []).map((c) => c.route)),
    ...MORE_SHEET_DESTINATIONS.map((d) => d.route),
    '/orders/new',
    '/settings/security',
  ]),
];

test('AC-2 — every nav, header and More-sheet route answers 200 with an <h1>', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);

    for (const route of CRAWL_ROUTES) {
      const response = await page.goto(route);
      expect(response?.status(), `${route} should be 200`).toBe(200);
      await expect(page.locator('h1').first(), `${route} should have an <h1>`).toBeVisible();
    }
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('AC-2 — Open Studio Mode is absent from the DOM, and no /studio link exists', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    await page.goto('/');

    await expect(page.getByText('Open Studio Mode', { exact: false })).toHaveCount(0);
    await expect(page.locator('a[href^="/studio"]')).toHaveCount(0);
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('AC-2 — the left rail (desktop) links to every destination', async ({ page, context }) => {
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/');

    const rail = page.getByRole('navigation', { name: 'Console sections' });
    for (const destination of RAIL_DESTINATIONS) {
      await expect(
        rail.locator(`a[href="${destination.route}"]`),
        `rail should link ${destination.route}`,
      ).toHaveCount(1);
    }
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('AC-2 — the More sheet (phone) links to every remaining destination', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    await page.setViewportSize(PHONE);
    await page.goto('/');

    await page.getByRole('button', { name: 'More' }).click();
    const sheet = page.getByRole('dialog', { name: 'All sections' });
    await expect(sheet).toBeVisible();

    for (const destination of MORE_SHEET_DESTINATIONS) {
      await expect(
        sheet.locator(`a[href="${destination.route}"]`),
        `sheet should link ${destination.route}`,
      ).toHaveCount(1);
    }
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('AC-2 — Collections is reachable FROM Products (a documented child), on every viewport', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    // On the phone, Products is in the bottom bar and Collections hangs off the Products page body.
    // Phase 35f replaced the Products PLACEHOLDER with the real list; Collections stays reachable
    // from the page body (ADM-148), no longer inside a `.console-placeholder` wrapper.
    await page.setViewportSize(PHONE);
    await page.goto('/products');
    await expect(page.locator('main a[href="/collections"]')).toHaveCount(1);

    // On the desktop rail, Collections is Products' child.
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/');
    const rail = page.getByRole('navigation', { name: 'Console sections' });
    await expect(rail.locator('a[href="/collections"]')).toHaveCount(1);
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});
