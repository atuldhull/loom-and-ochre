import { expect, test } from '@playwright/test';

import { deleteOwner } from './_admin-fixture';
import { PHONE, setUpAdmittedOwner, signIn } from './_console-fixture';
import { MORE_SHEET_DESTINATIONS, PRIMARY_DESTINATIONS } from '../src/ui/nav-config';

/**
 * AC-1, AC-3, AC-4 (the badge half), AC-5 (Esc/focus) — the shell at 360 × 780.
 */

const BOTTOM_BAR_LABELS = ['Today', 'Orders', 'Products', 'Commissions', 'More'];

/** Every route the shell renders at 360 px — used to prove none of them scrolls sideways. */
const SHELL_ROUTES: readonly string[] = [
  '/',
  ...PRIMARY_DESTINATIONS.map((d) => d.route),
  ...MORE_SHEET_DESTINATIONS.map((d) => d.route),
];

async function horizontalOverflow(page: import('@playwright/test').Page): Promise<number> {
  return page.evaluate(() => document.scrollingElement!.scrollWidth - window.innerWidth);
}

test('AC-1 — no route scrolls sideways at 360 px, including with the More sheet open', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    await page.setViewportSize(PHONE);

    for (const route of [...new Set(SHELL_ROUTES)]) {
      await page.goto(route);
      expect(await horizontalOverflow(page), `${route} overflows`).toBeLessThanOrEqual(0);
    }

    // With the sheet open (AC-03.4).
    await page.goto('/');
    await page.getByRole('button', { name: 'More' }).click();
    await expect(page.getByRole('dialog', { name: 'All sections' })).toBeVisible();
    expect(await horizontalOverflow(page), 'sheet open overflows').toBeLessThanOrEqual(0);
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('AC — the bottom bar is exactly the five named destinations', async ({ page, context }) => {
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    await page.setViewportSize(PHONE);
    await page.goto('/');

    const bar = page.getByRole('navigation', { name: 'Primary' });
    const labels = (await bar.locator('a, button').allInnerTexts()).map((t) => t.trim());
    expect(labels).toStrictEqual(BOTTOM_BAR_LABELS);
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('AC-4 — every nav badge renders either a real count or the — (ADM-124)', async ({ page, context }) => {
  // Phase 34a rendered every badge as `—`; phase 34b wired the dashboard, so a badge is now EITHER
  // a non-negative integer (a genuine `0` IS shown — ADM-124: a computed zero is not "not computed")
  // OR the em dash `—` for the badges whose source is not built yet. Never anything else.
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/');

    const badges = page.locator('.console-nav__badge');
    const count = await badges.count();
    expect(count).toBeGreaterThan(0);
    for (let index = 0; index < count; index += 1) {
      const text = (await badges.nth(index).innerText()).trim();
      expect(text, `badge ${String(index)}`).toMatch(/^(—|\d+)$/);
    }
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('AC-3 — /orders?view=to-pack echoes "view: to-pack"', async ({ page, context }) => {
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    await page.goto('/orders?view=to-pack');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('view: to-pack');
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('AC-5 — Esc closes the More sheet and returns focus to the trigger', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    await page.setViewportSize(PHONE);
    await page.goto('/');

    const more = page.getByRole('button', { name: 'More' });
    await more.click();
    const sheet = page.getByRole('dialog', { name: 'All sections' });
    await expect(sheet).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(sheet).not.toBeVisible();
    await expect(more).toBeFocused();
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});
