import { expect, test } from '@playwright/test';

import { makeProductFixture } from '../../../tests/db/helpers/product-fixture';

import { deleteOwner } from './_admin-fixture';
import { seriousViolations, setUpAdmittedOwner, signIn } from './_console-fixture';

/**
 * Phase 35g §6 / criterion 10 — zero critical/serious axe violations at 390×844 on the editor with
 * every 35g panel mounted (Organisation, Customs, Price, SEO, Publish; the toys panel is dormant).
 */

test.use({ viewport: { width: 390, height: 844 } });

test('the product editor with all panels mounted has no serious axe violations (criterion 10)', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  const fixture = await makeProductFixture({ status: 'DRAFT' });
  try {
    await signIn(context, owner.rawToken);
    await page.goto(`/products/${fixture.ids.productId}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // The price panel and organisation pickers are the last to render; wait for a stable anchor.
    await expect(page.locator('#price-inr')).toBeVisible();

    expect(await seriousViolations(page), '/products/[productId] with 35g panels').toStrictEqual([]);
  } finally {
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});
