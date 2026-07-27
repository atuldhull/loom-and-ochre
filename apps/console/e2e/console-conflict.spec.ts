import { db } from '@repo/db';
import { expect, test } from '@playwright/test';
import { sql } from 'drizzle-orm';

import { makeProductFixture } from '../../../tests/db/helpers/product-fixture';

import { deleteOwner } from './_admin-fixture';
import { setUpAdmittedOwner, signIn } from './_console-fixture';

/**
 * The stale-version conflict and idempotency, against the `_dev/console-form` harness and REAL
 * `AuditLog` rows (phase 34d §6, AC-4/AC-5).
 *
 * A SECOND concurrent writer bumps the Product version between the form's read and its save, so the
 * save is refused `STALE_VERSION`; the dialog must show BOTH values, attributed and timed, and
 * `Keep mine` must re-save against the CURRENT version — never last-write-wins. Then AC-4's
 * idempotency pair: a replay with the SAME `idempotencyKey` writes exactly one row and bumps the
 * version exactly once, while a fresh key writes again.
 */

async function auditCount(actorId: string): Promise<number> {
  const result = await db.execute(
    sql`SELECT count(*)::int AS n FROM "AuditLog" WHERE "actorId" = ${actorId}`,
  );
  return (result.rows[0] as { n: number }).n;
}

async function productRow(id: string): Promise<{ version: number; title: string }> {
  const result = await db.execute(sql`SELECT "version", "title" FROM "Product" WHERE "id" = ${id}`);
  return result.rows[0] as { version: number; title: string };
}

/** Simulate another device saving: bump the version so the form's `expectedVersion` goes stale. */
async function bumpVersionElsewhere(id: string, newTitle: string): Promise<void> {
  await db.execute(
    sql`UPDATE "Product" SET "title" = ${newTitle}, "version" = "version" + 1 WHERE "id" = ${id}`,
  );
}

test('STALE_VERSION shows both values, and Keep mine re-saves against the current version', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  const fixture = await makeProductFixture({ status: 'DRAFT' });
  const productId = fixture.ids.productId;
  try {
    await signIn(context, owner.rawToken);
    await page.goto(`/_dev/console-form?productId=${productId}`);
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Indigo Fields No. 7');

    await page.getByLabel('Title', { exact: true }).fill('My typed title');
    await bumpVersionElsewhere(productId, 'Changed on another device');

    const before = await auditCount(owner.adminUserId);
    await page.getByRole('button', { name: 'Save' }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('This changed while you were editing');
    await expect(dialog).toContainText('My typed title'); // hers
    await expect(dialog).toContainText('Changed on another device'); // theirs
    await expect(dialog).toContainText('changed by'); // attributed

    // The stale save wrote NOTHING — never last-write-wins, never a silent overwrite.
    expect(await auditCount(owner.adminUserId)).toBe(before);

    await page.getByRole('button', { name: 'Keep mine' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();

    const row = await productRow(productId);
    expect(row.title).toBe('My typed title');
    expect(row.version).toBe(3); // 1 → 2 (other device) → 3 (Keep mine, against the current 2)
    expect(await auditCount(owner.adminUserId)).toBe(before + 1);
  } finally {
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});

test('Keep the newer one discards the local edit and writes nothing; Cancel leaves both untouched', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  const fixture = await makeProductFixture({ status: 'DRAFT' });
  const productId = fixture.ids.productId;
  try {
    await signIn(context, owner.rawToken);
    await page.goto(`/_dev/console-form?productId=${productId}`);
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Indigo Fields No. 7');

    await page.getByLabel('Title', { exact: true }).fill('My typed title');
    await bumpVersionElsewhere(productId, 'Changed on another device');
    const before = await auditCount(owner.adminUserId);

    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();

    // Keep the newer one: take the saved value, discard the local edit, write nothing.
    await page.getByRole('button', { name: 'Keep the newer one' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Changed on another device');
    expect(await auditCount(owner.adminUserId)).toBe(before);
    expect((await productRow(productId)).version).toBe(2);
  } finally {
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});

test('Cancel leaves the DB and the typed text untouched', async ({ page, context }) => {
  const owner = await setUpAdmittedOwner();
  const fixture = await makeProductFixture({ status: 'DRAFT' });
  const productId = fixture.ids.productId;
  try {
    await signIn(context, owner.rawToken);
    await page.goto(`/_dev/console-form?productId=${productId}`);
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Indigo Fields No. 7');

    await page.getByLabel('Title', { exact: true }).fill('My typed title');
    await bumpVersionElsewhere(productId, 'Changed on another device');
    const before = await auditCount(owner.adminUserId);

    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();

    // Her typed text is still there; nothing was saved.
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('My typed title');
    expect(await auditCount(owner.adminUserId)).toBe(before);
    expect((await productRow(productId)).title).toBe('Changed on another device');
    expect((await productRow(productId)).version).toBe(2);
  } finally {
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});

test('AC-4 idempotency: a replayed submit with the same key writes one row; a fresh key writes again', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  const fixture = await makeProductFixture({ status: 'DRAFT' });
  const productId = fixture.ids.productId;
  try {
    await signIn(context, owner.rawToken);
    // Land on the harness so the browser has the session cookie and the same origin for `fetch`.
    await page.goto(`/_dev/console-form?productId=${productId}`);
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Indigo Fields No. 7');

    const before = await auditCount(owner.adminUserId);

    // The browser's own fetch — same-origin, cookie rides along, Origin set by the browser (the
    // exact transport ConsoleForm uses). We POST the SAME idempotencyKey twice: the flaky-4G retry.
    const post = (body: Record<string, unknown>) =>
      page.evaluate(async (payload) => {
        const response = await fetch('/api/_dev/console-form', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        });
        return { status: response.status, body: (await response.json()) as { ok: boolean } };
      }, body);

    const key = `idem-${Date.now()}`;
    const body = { productId, expectedVersion: 1, idempotencyKey: key, title: 'Idempotent save' };

    const first = await post(body);
    expect(first.status).toBe(200);
    expect(first.body.ok).toBe(true);
    const replay = await post(body); // SAME key
    expect(replay.status).toBe(200);
    expect(replay.body.ok).toBe(true);

    // Exactly one write, version bumped exactly once (1 → 2), however many times it arrives.
    expect(await auditCount(owner.adminUserId)).toBe(before + 1);
    expect((await productRow(productId)).version).toBe(2);

    // A DIFFERENT submit (new key, against the new version) DOES write again.
    const third = await post({
      productId,
      expectedVersion: 2,
      idempotencyKey: `${key}-2`,
      title: 'A second, different save',
    });
    expect(third.status).toBe(200);
    expect(third.body.ok).toBe(true);
    expect(await auditCount(owner.adminUserId)).toBe(before + 2);
    expect((await productRow(productId)).version).toBe(3);
  } finally {
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});
