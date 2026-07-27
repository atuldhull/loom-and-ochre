import { db, dbUnpooled } from '@repo/db';
import { expect, test } from '@playwright/test';
import { sql } from 'drizzle-orm';

import { makeProductFixture } from '../../../tests/db/helpers/product-fixture';

import { deleteOwner } from './_admin-fixture';
import { setUpAdmittedOwner, signIn } from './_console-fixture';
import {
  countMedia,
  countMediaUploads,
  fakeImageFiles,
  readProductStatus,
  seedPublishableExceptMedia,
  stubCloudinaryUploads,
} from './_media-fixture';

/**
 * Phase 35h §6 — FLOW-21 end to end on a PHONE (390×844), with the browser → Cloudinary upload leg
 * STUBBED by route interception (Cloudinary is unconfigured here). Criteria 1, 3, 4, 6, 9:
 *
 *   draft (ONE_OF_A_KIND) → 12 uploads with 3 forced network failures → page.reload() → the queue is
 *   intact (9 done / 3 failed) → retry (NO duplicate MediaUpload, NO duplicate Media) → describe the
 *   photos (alt text = title is refused at the SERVER, no Media row) → assign roles → the rest of the
 *   gate is satisfied → Publish → Published.
 *
 * The price is set by the fixture (phase 33's guarded step-up is proven by the passkey harness, not
 * re-driven here — the same split the price-no-autosave spec documents). Nothing is faked green: the
 * no-duplicate-row invariants and the server-side alt-text refusal are read straight from Postgres.
 */

test.use({ viewport: { width: 390, height: 844 } });
test.setTimeout(180_000);

async function countUploadsByStatus(productId: string, status: string): Promise<number> {
  const result = await db.execute(
    sql`SELECT count(*)::int AS "n" FROM "MediaUpload"
        WHERE "productId" = ${productId} AND "status" = ${status}`,
  );
  return (result.rows[0] as { n: number }).n;
}

test('FLOW-21: 12 uploads, 3 failures, reload, retry (no dupes), alt text at the server, → Published', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  const fixture = await makeProductFixture({ status: 'DRAFT', availabilityType: 'ONE_OF_A_KIND' });
  const productId = fixture.ids.productId;
  const stub = await stubCloudinaryUploads(page, { failFirst: 3 });

  try {
    await signIn(context, owner.rawToken);
    await page.goto(`/products/${productId}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // ── The bare draft refuses to publish with MANY reasons at once (ADM-003). ──────────────────
    await expect(page.getByText(/no main photograph yet/i)).toBeVisible();
    await expect(page.getByText(/add at least one material/i)).toBeVisible();

    // ── 12 photos through the gallery entry point (multi-select, ADM-046). ──────────────────────
    await page
      .locator('input.media-entry__file[multiple]')
      .setInputFiles(fakeImageFiles(12));

    // All 12 are enqueued (idempotent staging rows), 9 succeed, 3 fail — the honest banner appears.
    await expect.poll(() => countMediaUploads(productId), { timeout: 90_000 }).toBe(12);
    await expect(page.getByText("3 of 12 photos didn't upload. Retry?")).toBeVisible({ timeout: 90_000 });
    await expect.poll(() => countUploadsByStatus(productId, 'UPLOADED'), { timeout: 90_000 }).toBe(9);
    await expect.poll(() => countUploadsByStatus(productId, 'FAILED')).toBe(3);

    // ── RELOAD — the queue survives (reconciled from the server): still 9 done / 3 failed. ──────
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText("3 of 12 photos didn't upload. Retry?")).toBeVisible();
    // The 9 successes show as photographs waiting for a description (UPLOADED, not yet attached).
    await expect.poll(async () => (await page.getByText('Needs alt text').count()), { timeout: 15_000 }).toBe(9);
    // Still exactly 12 staging rows — the reload did not enqueue a second time.
    expect(await countMediaUploads(productId)).toBe(12);

    // The 12 uploads burned most of the 30-mutations/minute SOFT velocity budget (32e). A real
    // maker now pauses to write alt text; the e2e crosses the 60s window so the retry + attach +
    // publish run in a fresh budget (the limiter has its own tests; this flow proves the media path,
    // not the throttle). No step-up is available on the seeded session to bypass it faster.
    await page.waitForTimeout(62_000);

    // ── Retry the 3 — they REUSE their clientQueueId, so still 12 rows, never 15. ────────────────
    stub.allowAll();
    // Drive the button natively: the tall sticky Ready-to-publish checklist can overlap controls at
    // 390×844 (the same workaround console-slug-change.spec uses).
    await page.getByRole('button', { name: 'Retry all' }).evaluate((el) => {
      (el as HTMLButtonElement).click();
    });
    await expect.poll(() => countUploadsByStatus(productId, 'UPLOADED'), { timeout: 45_000 }).toBe(12);
    expect(await countMediaUploads(productId)).toBe(12); // criterion 1: NO duplicate MediaUpload
    await expect.poll(async () => (await page.getByText('Needs alt text').count()), { timeout: 15_000 }).toBe(12);

    // ── Describe three photos → three Media rows, via media.upload (the only Media insert). ─────
    const roles = ['The lead photograph', 'Close up on the texture', 'In a hand or on a body'];
    const alts = [
      'A charcoal wool shawl folded on a wooden bench, its fringe catching low sun.',
      'A close view of the indigo weave, each thread and knot clearly visible.',
      'The shawl draped over a forearm to show its true size and drape.',
    ];
    for (let i = 0; i < 3; i += 1) {
      await page.getByLabel('What does this photo show?').first().selectOption({ label: roles[i]! }, { force: true });
      await page.getByLabel('Description (alt text)').first().fill(alts[i]!, { force: true });
      await page.getByRole('button', { name: 'Add this photo to the piece' }).first().evaluate((el) => {
        (el as HTMLButtonElement).click();
      });
      // media.upload succeeds → the page reloads with one more Media row.
      await expect.poll(() => countMedia(productId), { timeout: 30_000 }).toBe(i + 1);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    }

    // ── HOSTILE alt text: equal to the product title is refused at the SERVER — no Media row. ───
    await page.getByLabel('What does this photo show?').first().selectOption({ label: 'A glimpse of the making' }, { force: true });
    await page.getByLabel('Description (alt text)').first().fill('Indigo Fields No. 7', { force: true });
    // The client hint already names the photograph by position (help, not enforcement).
    await expect(page.getByText(/Photo 1's description just repeats the title/)).toBeVisible();
    await page.getByRole('button', { name: 'Add this photo to the piece' }).first().evaluate((el) => {
      (el as HTMLButtonElement).click();
    });
    // The action refused; its honest words appear and NO fourth Media row was inserted.
    await expect(page.getByText(/description cannot just be the title/i)).toBeVisible();
    expect(await countMedia(productId)).toBe(3);

    // ── Satisfy the remaining non-media gate (copy + tags; price/customs are the fixture's). ────
    await seedPublishableExceptMedia(productId);
    await page.reload();
    await expect(page.getByText('Ready to publish.')).toBeVisible();

    // ── Publish (not a guarded action) → Published. The server render is the only truth. ────────
    await page.getByRole('button', { name: 'Publish this piece' }).evaluate((el) => {
      (el as HTMLButtonElement).click();
    });
    await expect.poll(() => readProductStatus(productId), { timeout: 30_000 }).toBe('PUBLISHED');
  } finally {
    // FK-order cleanup on the UNPOOLED role (the app role has no DELETE grant): Media + MediaUpload
    // + ProductTag (this phase's rows) before the fixture graph. AuditLog rows are append-only and
    // stay (they carry entityId as a value, not an FK — the fixture's Product delete is unaffected).
    await dbUnpooled.execute(sql`DELETE FROM "Media" WHERE "ownerType" = 'PRODUCT' AND "ownerId" = ${productId}`);
    await dbUnpooled.execute(sql`DELETE FROM "MediaUpload" WHERE "productId" = ${productId}`);
    await dbUnpooled.execute(sql`DELETE FROM "ProductTag" WHERE "productId" = ${productId}`);
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});
