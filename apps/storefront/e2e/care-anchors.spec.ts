import { expect, test, type APIRequestContext } from '@playwright/test';

/**
 * Phase 12E §6 — `care-anchors.spec.ts`: the deep-linkable care hub (PRD §5.1.26, A11Y-005).
 *
 * The five anchors are the closed `care` Tag vocabulary — AMENDMENT-02 §3's painting values,
 * which outrank the phase file's retired canon §4.2 wool list (`hand-wash-only` et al. are no
 * longer live Tags; `/shop?care=hand-wash-only` would filter nothing). The amendment-wins
 * header on the phase file governs.
 *
 * Copy-level assertions need the warm last-good cache (local Upstash-REST shim +
 * `pnpm sanity:seed`); they skip honestly when cold.
 */

const CARE_ANCHORS = [
  'keep-out-of-direct-sun',
  'dust-gently',
  'avoid-damp-walls',
  'frame-under-glass',
  'roll-do-not-fold',
] as const;

/** The retired wool-era values — a sixth section must NOT exist under any of these. */
const RETIRED_ANCHORS = ['hand-wash-only', 'dry-clean', 'spot-clean'] as const;

const COLD_MARKER = 'This page is briefly unavailable';

async function isCold(request: APIRequestContext): Promise<boolean> {
  const response = await request.get('/pages/care');
  return (await response.text()).includes(COLD_MARKER);
}

test('given /pages/care with a warm cache, then exactly the five closed anchors exist and no sixth', async ({
  request,
  page,
}) => {
  test.skip(await isCold(request), 'cold last-good cache — run the warm stack (sanity:seed)');
  await page.goto('/pages/care');

  await expect(page.locator('.ui-care-hub__section')).toHaveCount(5);
  for (const anchor of CARE_ANCHORS) {
    await expect(page.locator(`section#${anchor}`), `#${anchor} must exist`).toHaveCount(1);
  }
  for (const retired of RETIRED_ANCHORS) {
    await expect(page.locator(`#${retired}`), `#${retired} must NOT exist`).toHaveCount(0);
  }
});

test('given a deep-link arrival, then the target section is expanded, scrolled to, and clear of the sticky header', async ({
  request,
  page,
}) => {
  test.skip(await isCold(request), 'cold last-good cache — run the warm stack (sanity:seed)');

  // A fresh-tab arrival on a LATER section, so the scroll is real (AC 4 / AC-CARE-02).
  await page.goto('/pages/care#avoid-damp-walls');
  const section = page.locator('section#avoid-damp-walls');
  await expect(section).toBeVisible();

  // Expanded: the deep-link flips the accordion state (mobile CSS collapses it; the state
  // must be true at every width so a < bp.md arrival reads the section immediately).
  await expect(section.locator('.ui-mobile-accordion__panel')).toHaveAttribute(
    'data-expanded',
    'true',
  );

  // Scrolled to (the arrival scroll settles just after hydration — poll until it lands),
  // and NOT hidden behind the sticky header: the section's top edge sits at or below the
  // header's bottom edge, inside the viewport.
  const viewportHeight = page.viewportSize()?.height ?? 720;
  await expect
    .poll(async () => section.evaluate((el) => el.getBoundingClientRect().top), {
      timeout: 5000,
    })
    .toBeLessThan(viewportHeight);
  const headerBottom = await page
    .locator('header')
    .evaluate((el) => el.getBoundingClientRect().bottom);
  const sectionTop = await section.evaluate((el) => el.getBoundingClientRect().top);
  expect(sectionTop, 'the section must sit clear of the sticky header').toBeGreaterThanOrEqual(
    headerBottom,
  );
  expect(sectionTop).toBeGreaterThanOrEqual(0);
});

test('given each care section, then it links its care Tag to /shop?care={tag} and the link resolves 200', async ({
  request,
  page,
}) => {
  test.skip(await isCold(request), 'cold last-good cache — run the warm stack (sanity:seed)');
  await page.goto('/pages/care');

  for (const anchor of CARE_ANCHORS) {
    const link = page.locator(`section#${anchor} a[href="/shop?care=${anchor}"]`);
    await expect(link, `#${anchor} must link its live facet`).toHaveCount(1);
    const response = await request.get(`/shop?care=${anchor}`);
    expect(response.status(), `/shop?care=${anchor} must be 200`).toBe(200);
  }
});
