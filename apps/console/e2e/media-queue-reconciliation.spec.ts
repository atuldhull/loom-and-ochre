import { dbUnpooled } from '@repo/db';
import { expect, test } from '@playwright/test';
import { sql } from 'drizzle-orm';

import { makeProductFixture } from '../../../tests/db/helpers/product-fixture';

import { deleteOwner } from './_admin-fixture';
import { setUpAdmittedOwner, signIn } from './_console-fixture';
import { countMediaUploads, fakeImageFiles, stubCloudinaryUploads } from './_media-fixture';

/**
 * Phase 35h §6 — criterion 2: the queue reconciles against the SERVER, which is the system of record
 * (canon §3). Upload some photos, then "kill the tab" (close it) and reopen the editor: a file the
 * SERVER has as UPLOADED shows as done and is NOT re-uploaded; a file the server has as FAILED shows
 * as retryable. The reopened tab drives its view entirely from the server's `MediaUpload` rows.
 */

test.use({ viewport: { width: 390, height: 844 } });
test.setTimeout(120_000);

test('kill the tab mid-flow → reopen → the server’s view wins (done stays done, nothing re-uploads)', async ({
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  const fixture = await makeProductFixture({ status: 'DRAFT', availabilityType: 'ONE_OF_A_KIND' });
  const productId = fixture.ids.productId;
  // ONE shared hit counter across both tabs, so we can prove the reopened tab re-uploads nothing.
  const counter = { hits: 0 };

  try {
    await signIn(context, owner.rawToken);

    // ── Tab 1: upload 3 photos; 2 succeed, 1 fails. Then close the tab. ─────────────────────────
    const page1 = await context.newPage();
    await stubCloudinaryUploads(page1, { failFirst: 1, counter });
    await page1.goto(`/products/${productId}`);
    await expect(page1.getByRole('heading', { level: 1 })).toBeVisible();
    await page1.locator('input.media-entry__file[multiple]').setInputFiles(fakeImageFiles(3));
    await expect.poll(() => countMediaUploads(productId), { timeout: 60_000 }).toBe(3);
    await expect(page1.getByText("1 of 3 photos didn't upload. Retry?")).toBeVisible({ timeout: 60_000 });
    const hitsBeforeKill = counter.hits;
    await page1.close(); // the tab dies

    // ── Tab 2: reopen. The reconcile reads the SERVER's rows and lets them win. ─────────────────
    const page2 = await context.newPage();
    await stubCloudinaryUploads(page2, { failFirst: 0, counter });
    await page2.goto(`/products/${productId}`);
    await expect(page2.getByRole('heading', { level: 1 })).toBeVisible();

    // The 2 UPLOADED files are done — they appear as photographs waiting for a description…
    await expect.poll(async () => page2.getByText('Needs alt text').count()).toBe(2);
    // …and the 1 FAILED file is shown as retryable.
    await expect(page2.getByText("1 of 3 photos didn't upload. Retry?")).toBeVisible();
    await expect(page2.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();

    // Nothing was re-uploaded on reopen (the UPLOADED files are the server's; FAILED never
    // auto-retries), and no second staging row was created.
    // A brief settle so any (wrongful) auto-upload would have fired.
    await page2.waitForTimeout(1500);
    expect(counter.hits).toBe(hitsBeforeKill);
    expect(await countMediaUploads(productId)).toBe(3);
  } finally {
    await dbUnpooled.execute(sql`DELETE FROM "MediaUpload" WHERE "productId" = ${productId}`);
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});
