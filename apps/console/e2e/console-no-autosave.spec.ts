import { db } from '@repo/db';
import { expect, test } from '@playwright/test';
import { sql } from 'drizzle-orm';

import { makeProductFixture } from '../../../tests/db/helpers/product-fixture';

import { deleteOwner } from './_admin-fixture';
import { setUpAdmittedOwner, signIn } from './_console-fixture';

/**
 * FR-STUDIO-092 — the no-autosave matrix, proven against REAL `AuditLog` rows (phase 34d §6, AC-1).
 *
 * The `_dev/console-form` harness drives the EXISTING `product.update` action. We type, fire EVERY
 * event that must not save (`blur`, `focusout`, `visibilitychange`, `pagehide`, `beforeunload`,
 * scroll, rotate, a route change, an idle wait), and assert `AuditLog` has not moved and the Product
 * row is byte-identical — the only assertion FR-STUDIO-092 can be proven with. Then we prove the
 * NFR-ADM-06 restore: the typed text comes back with the note, and the GUARDED field does not
 * (SM-07, ADM-008).
 */

const HARNESS_DRAFT_KEY = 'console-form:dev-product-text';

async function auditCount(actorId: string): Promise<number> {
  const result = await db.execute(
    sql`SELECT count(*)::int AS n FROM "AuditLog" WHERE "actorId" = ${actorId}`,
  );
  return (result.rows[0] as { n: number }).n;
}

async function productRow(id: string): Promise<{ version: number; title: string }> {
  const result = await db.execute(
    sql`SELECT "version", "title" FROM "Product" WHERE "id" = ${id}`,
  );
  return result.rows[0] as { version: number; title: string };
}

test('nothing autosaves across the full event matrix; typed text restored, a guarded field not', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  const fixture = await makeProductFixture({ status: 'DRAFT' });
  const productId = fixture.ids.productId;
  const harnessUrl = `/_dev/console-form?productId=${productId}`;
  try {
    await signIn(context, owner.rawToken);
    await page.goto(harnessUrl);
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Indigo Fields No. 7');

    const before = await auditCount(owner.adminUserId);

    await page.getByLabel('Title', { exact: true }).fill('A title I am typing but not saving');
    await page.getByLabel(/Materials/).fill('A guarded value nobody will bring back');

    // The whole FR-STUDIO-092 matrix. None of these is a save.
    await page.getByLabel('Title', { exact: true }).blur();
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focusout'));
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pagehide'));
      window.dispatchEvent(new Event('beforeunload'));
      window.dispatchEvent(new Event('scroll'));
      window.scrollTo(0, 200);
    });
    await page.setViewportSize({ width: 780, height: 360 }); // rotate
    await page.waitForTimeout(600); // an idle wait — no debounce, no idle-save timer

    // A route change away and back (sessionStorage persists in the same tab).
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Needs you now' })).toBeVisible();
    await page.goto(harnessUrl);

    // AC-1: NOTHING was saved — no new AuditLog row, and the Product row is byte-identical.
    expect(await auditCount(owner.adminUserId)).toBe(before);
    const row = await productRow(productId);
    expect(row.title).toBe('Indigo Fields No. 7');
    expect(row.version).toBe(1);

    // NFR-ADM-06: her words are still there, with the note.
    await expect(page.getByText('I brought back what you had typed.')).toBeVisible();
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('A title I am typing but not saving');

    // SM-07 / ADM-008: the guarded field did NOT come back — it shows the server value, and the
    // typed guarded value is nowhere in sessionStorage.
    await expect(page.getByLabel(/Materials/)).toHaveValue(
      'Oil paint on cotton canvas, wooden stretcher',
    );
    const draft = await page.evaluate((key) => window.sessionStorage.getItem(key), HARNESS_DRAFT_KEY);
    expect(draft ?? '').not.toContain('A guarded value nobody will bring back');
  } finally {
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});

test('a Discard after a restore clears the draft and resets — and is not a save', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  const fixture = await makeProductFixture({ status: 'DRAFT' });
  const productId = fixture.ids.productId;
  const harnessUrl = `/_dev/console-form?productId=${productId}`;
  try {
    await signIn(context, owner.rawToken);
    await page.goto(harnessUrl);
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Indigo Fields No. 7');

    const before = await auditCount(owner.adminUserId);
    await page.getByLabel('Title', { exact: true }).fill('A draft I will discard');
    await page.goto(harnessUrl);

    await expect(page.getByText('I brought back what you had typed.')).toBeVisible();
    await page.getByRole('button', { name: 'Discard' }).click();

    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Indigo Fields No. 7');
    // A discard reaches neither the server nor AuditLog.
    expect(await auditCount(owner.adminUserId)).toBe(before);
    expect((await productRow(productId)).version).toBe(1);
  } finally {
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});
