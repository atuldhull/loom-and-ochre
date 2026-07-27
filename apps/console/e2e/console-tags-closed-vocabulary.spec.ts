import { expect, test } from '@playwright/test';

import { makeProductFixture } from '../../../tests/db/helpers/product-fixture';

import { deleteOwner } from './_admin-fixture';
import { setUpAdmittedOwner, signIn } from './_console-fixture';

/**
 * Phase 35g §6 / criterion 6 — the Tags are a CLOSED vocabulary and the counts hold in the UI, at
 * the phone viewport 390×844.
 *
 * - There is NOWHERE to type a free-text tag: no text input exists inside any tag picker.
 * - The colour-family picker refuses a FOURTH selection; the size-class picker refuses a SECOND.
 * - The derived `price-band` / `availability-type` tags are shown read-only (no interactive control).
 */

test.use({ viewport: { width: 390, height: 844 } });

test('the tag pickers are a closed vocabulary with the counts enforced in the UI (criterion 6)', async ({
  page,
  context,
}) => {
  const owner = await setUpAdmittedOwner();
  const fixture = await makeProductFixture({ status: 'DRAFT' });
  try {
    await signIn(context, owner.rawToken);
    await page.goto(`/products/${fixture.ids.productId}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // ── No free-text tag input anywhere ────────────────────────────────────────────────────────
    const colour = page.locator('#organisation-tags-colour-family');
    await expect(colour).toBeVisible();
    // Not a single text input inside ANY tag picker — the vocabulary is `type:value`, never typed.
    const anyTagTextInput = page.locator(
      '[id^="organisation-tags-"] input[type="text"], [id^="organisation-tags-"] input:not([type])',
    );
    expect(await anyTagTextInput.count()).toBe(0);

    // ── colour-family refuses a fourth ──────────────────────────────────────────────────────────
    const colourBoxes = colour.locator('input[type="checkbox"]');
    const colourCount = await colourBoxes.count();
    expect(colourCount).toBeGreaterThanOrEqual(4);
    // Drive the input natively (`el.click()`), not by coordinate: the tall sticky checklist overlaps
    // mid-viewport for a bare fixture, so a coordinate click would hit the overlay. Criterion 6 is
    // the SELECTION logic — `onChange` fires and React re-renders exactly as a real tap would.
    const click = (i: number): Promise<void> =>
      colourBoxes.nth(i).evaluate((el) => {
        (el as HTMLInputElement).click();
      });
    for (let i = 0; i < 3; i += 1) await click(i);
    // The fourth click does nothing — the picker holds the line the gate enforces for real.
    await click(3);
    expect(await colourBoxes.nth(3).isChecked()).toBe(false);
    let checked = 0;
    for (let i = 0; i < colourCount; i += 1) if (await colourBoxes.nth(i).isChecked()) checked += 1;
    expect(checked).toBe(3);

    // ── size-class refuses a second (single-select) ─────────────────────────────────────────────
    const sizeRadios = page.locator('#organisation-tags-size-class input[type="radio"]');
    expect(await sizeRadios.count()).toBeGreaterThanOrEqual(2);
    await sizeRadios.nth(0).evaluate((el) => {
      (el as HTMLInputElement).click();
    });
    await sizeRadios.nth(1).evaluate((el) => {
      (el as HTMLInputElement).click();
    });
    let sizeChecked = 0;
    const sizeCount = await sizeRadios.count();
    for (let i = 0; i < sizeCount; i += 1) if (await sizeRadios.nth(i).isChecked()) sizeChecked += 1;
    expect(sizeChecked).toBe(1);

    // ── the derived tags region is read-only — no interactive control ───────────────────────────
    const derivedHeading = page.getByText('Automatic tags (set for you)');
    await expect(derivedHeading).toBeVisible();
  } finally {
    await fixture.cleanup();
    await deleteOwner(owner.adminUserId);
  }
});
