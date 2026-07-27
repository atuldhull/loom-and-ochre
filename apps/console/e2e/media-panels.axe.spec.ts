import { newId } from '@repo/core';
import { dbUnpooled } from '@repo/db';
import { expect, test } from '@playwright/test';
import { sql } from 'drizzle-orm';

import { makeProductFixture } from '../../../tests/db/helpers/product-fixture';

import { deleteOwner } from './_admin-fixture';
import { seriousViolations, setUpAdmittedOwner, signIn } from './_console-fixture';

/**
 * Phase 35h §6 — criterion 8: zero critical/serious axe violations on the editor with the media
 * queue + alt-text panels MOUNTED and exercising their real states — the entry points, the eight-role
 * checklist, the attached gallery with the keyboard reorder controls, the "too small to zoom" line,
 * and an uploaded-but-undescribed photo showing "Needs alt text". The rows are seeded directly (this
 * is a fixture, not the app's `media.upload` path) so the panels render fully without a live upload.
 */

test.use({ viewport: { width: 390, height: 844 } });

test('the editor with the media panels mounted has zero serious/critical axe violations', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  const fixture = await makeProductFixture({ status: 'DRAFT', availabilityType: 'ONE_OF_A_KIND' });
  const productId = fixture.ids.productId;

  try {
    // Two attached photographs: a large HERO and a SMALL TEXTURE_MACRO (renders the zoom line).
    await dbUnpooled.execute(sql`
      INSERT INTO "Media"
        ("id","ownerType","ownerId","role","altText","cloudinaryPublicId","originalFilename",
         "width","height","dominantHex","position","isVideo")
      VALUES
        (${newId()},'PRODUCT',${productId},'HERO',
         'A charcoal wool shawl folded on a wooden bench, its fringe catching low sun.',
         'products/x/hero','hero.jpg',3000,2000,'#334455',0,false),
        (${newId()},'PRODUCT',${productId},'TEXTURE_MACRO',
         'A close view of the indigo weave, each thread and knot clearly visible.',
         'products/x/macro','macro.jpg',1200,900,'#223344',1,false)
    `);
    // One UPLOADED-but-unattached staging row → the AltTextPanel shows a "Needs alt text" card.
    await dbUnpooled.execute(sql`
      INSERT INTO "MediaUpload"
        ("id","productId","clientQueueId","originalFilename","bytes","width","height","status",
         "cloudinaryPublicId","dominantHex")
      VALUES
        (${newId()},${productId},${'queued01'},'waiting.jpg',4096,3000,2000,'UPLOADED',
         'products/x/waiting','#445566')
    `);

    await signIn(context, owner.rawToken);
    await page.goto(`/products/${productId}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // The panels are really mounted and in their exercised states.
    await expect(page.getByRole('button', { name: 'Take a photo' })).toBeVisible();
    await expect(page.getByText(/too small to zoom/i)).toBeVisible();
    await expect(page.getByText('Needs alt text')).toBeVisible();
    await expect(page.getByRole('button', { name: /Move .* up/ }).first()).toBeVisible();

    expect(
      await seriousViolations(page),
      'the editor with the media panels must have zero serious/critical axe violations',
    ).toStrictEqual([]);
  } finally {
    await dbUnpooled.execute(sql`DELETE FROM "Media" WHERE "ownerType" = 'PRODUCT' AND "ownerId" = ${productId}`);
    await dbUnpooled.execute(sql`DELETE FROM "MediaUpload" WHERE "productId" = ${productId}`);
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});
