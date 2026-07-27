import { expect, test } from '@playwright/test';

import { makeProductFixture } from '../../../tests/db/helpers/product-fixture';

import { deleteOwner } from './_admin-fixture';
import { seriousViolations, setUpAdmittedOwner, signIn } from './_console-fixture';

/**
 * Phase 35f criterion 9 — axe-core: ZERO critical or serious violations on all three product
 * routes, at the phone design viewport 390×844.
 */

test.use({ viewport: { width: 390, height: 844 } });

test('the three product routes have zero critical or serious axe violations at 390×844', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  // One DRAFT fixture serves all three: it shows in the list, its leaf appears in the /new picker,
  // and it is the Product the editor loads.
  const fixture = await makeProductFixture({ status: 'DRAFT' });
  try {
    await signIn(context, owner.rawToken);

    await page.goto('/products');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await seriousViolations(page), '/products').toStrictEqual([]);

    await page.goto('/products/new');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await seriousViolations(page), '/products/new').toStrictEqual([]);

    await page.goto(`/products/${fixture.ids.productId}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await seriousViolations(page), '/products/[productId]').toStrictEqual([]);
  } finally {
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});
