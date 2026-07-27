import { expect, test } from '@playwright/test';

import { deleteOwner } from './_admin-fixture';
import { PHONE, setUpAdmittedOwner, signIn } from './_console-fixture';

/**
 * Today (`PAGE-ADM-03`) against the seed, at 360 × 780 (phase 34c §6, AC-1/2/3/5/9).
 *
 * The seed carries: 2 `READY_TO_SHIP` ("2 orders to pack"), a `SUBMITTED` guest commission
 * ("1 commission waiting on you"), an unresolved `CHARGEBACK` (payments row first), 3 in-production
 * MTO orders in `queuePosition` 1–3 with the first overdue, and a null-`fxRate` USD payment
 * captured today (the "not converted yet" footnote). We reuse the 34a admitted-owner fixture.
 */

test.use({ viewport: PHONE });

test('the seeded Today: exact labels, no h-scroll, first row in view, one-tap ?view= links', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    await page.goto('/');

    // The exact strings, words + numeral (ADM-022).
    await expect(page.getByRole('link', { name: '2 orders to pack' })).toBeVisible();
    await expect(page.getByRole('link', { name: '1 commission waiting on you' })).toBeVisible();

    // AC-03.4 — no horizontal scroll at 360.
    const scrollWidth = await page.evaluate(() => document.scrollingElement?.scrollWidth ?? 0);
    expect(scrollWidth).toBeLessThanOrEqual(360);

    // AC-1 — the FIRST "Needs you now" row is inside the viewport without scrolling. The seed's
    // unresolved chargeback makes the payments row first (AC-5).
    const firstRow = page.locator('.today-triage__item').first();
    await expect(firstRow).toContainText('payment');
    const box = await firstRow.boundingBox();
    expect(box).not.toBeNull();
    if (box !== null) expect(box.y + box.height).toBeLessThanOrEqual(780);

    // AC-3 — one tap lands on the pre-filtered view, and 34a's placeholder echoes `view: to-pack`.
    await page.getByRole('link', { name: '2 orders to pack' }).click();
    await expect(page).toHaveURL(/\/orders\?view=to-pack/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('view: to-pack');
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('the studio queue is in queuePosition order with the overdue piece flagged in words', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    await page.goto('/');

    const entries = page.locator('.today-studio__item');
    await expect(entries.first()).toBeVisible();
    expect(await entries.count()).toBeGreaterThanOrEqual(3);
    // queuePosition 1 is the overdue fixture, and "overdue" is carried by the WORD, not colour.
    await expect(entries.first()).toContainText('overdue');
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('the captured-today card footnotes the null-fxRate payment, never coercing it (AC-9)', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  try {
    await signIn(context, owner.rawToken);
    await page.goto('/');
    await expect(page.getByText(/not converted yet\./)).toBeVisible();
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});
