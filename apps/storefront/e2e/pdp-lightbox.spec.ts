import { execFileSync } from 'node:child_process';

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

import { DAM_SKIP_REASON, damDeliversImages } from './_dam';

/**
 * Phase 08c — the true-pixel zoom lightbox (§5 AC 1–7, 10; §6 a–g).
 *
 * Same harness rules as pdp-gallery.spec.ts: the dev Cloudinary account is honestly
 * `unconfigured`, so interaction tests stub the media host with a 16×16 PNG — the URLs stay
 * the real contract (network-asserted); only the bytes are stand-ins. The dead-host test
 * aborts the route instead (AC 10's own instruction). The null-zoom fixture (AC 6) follows
 * pdp-route.spec.ts's docker-exec psql pattern: it touches only `peacock-in-the-flame-tree`
 * (a product no other spec mutates or asserts media on) and restores in `finally`.
 */

const SLUG = 'the-tree-of-life-at-first-light'; // the Mithila flagship: full 8-shot recipe
const PDP = `/products/${SLUG}`;
const TITLE = 'The Tree of Life at First Light';
const HONEST_LINE = 'This is the largest version I have right now.';

// The Gond flagship (full 8-shot recipe) — AC 6's fixture; restored in `finally`.
const NULL_ZOOM_SLUG = 'peacock-in-the-flame-tree';
const NULL_ZOOM_RESTORE = `loom-and-ochre/seed/${NULL_ZOOM_SLUG}/packaging-zoom`;

// 16×16, not 1×1 — naturalWidth is density-corrected (see pdp-gallery.spec.ts).
const STUB_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGN4cf8SSYhhVMOohuGrAQCctpkfJQdk1QAAAABJRU5ErkJggg==',
  'base64',
);

function psql(sql: string): string {
  return execFileSync(
    'docker',
    [
      'exec',
      'bua-postgres-1',
      'psql',
      '-p',
      '55432',
      '-U',
      'bua',
      '-d',
      'bua',
      '-v',
      'ON_ERROR_STOP=1',
      '-Atc',
      sql,
    ],
    { encoding: 'utf8' },
  ).trim();
}

/** Serve every media-host request a tiny real image; return the captured request URLs. */
async function stubMediaHost(page: Page): Promise<string[]> {
  const requested: string[] = [];
  await page.route('https://res.cloudinary.com/**', async (route) => {
    requested.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'image/png', body: STUB_PNG });
  });
  return requested;
}

/** The active slide's trigger button — the roving tabindex makes it unique. */
function openTrigger(page: Page) {
  return page.locator('.ui-gallery__open[tabindex="0"]');
}

const dialogSelector = 'dialog.ui-lightbox';

/** The lightbox's real image — the one carrying `data-zoom-scale` (§2.2). */
function zoomImage(page: Page) {
  return page.locator(`${dialogSelector} [data-zoom-scale]`);
}

async function zoomScaleAttr(page: Page): Promise<number> {
  const raw = await zoomImage(page).getAttribute('data-zoom-scale');
  expect(raw).not.toBeNull();
  return Number(raw);
}

test('AC 1 (§6a): zero zoom requests on load; exactly one after activation — the dedicated derivative, not an upscaled thumbnail', async ({
  page,
}) => {
  test.skip(!(await damDeliversImages(page.request)), DAM_SKIP_REASON);
  const requested = await stubMediaHost(page);
  await page.goto(PDP);
  await page.waitForLoadState('networkidle');

  // Before any activation: not one request touches a zoom asset.
  expect(requested.filter((url) => url.includes('zoom'))).toEqual([]);

  await openTrigger(page).click();
  await expect(page.locator(dialogSelector)).toBeVisible();

  // Exactly one request, and it is the HERO's `zoomAssetPublicId` derivative through
  // buildZoomUrl: w_3000, pinned colour-critical quality, explicit JPEG, sRGB-tagged.
  await expect.poll(() => requested.filter((url) => url.includes('-zoom')).length).toBe(1);
  // The placeholder retires once the zoom derivative paints — settle, then recount.
  await expect(page.locator('.ui-lightbox__image--placeholder')).toHaveCount(0);
  await expect(page.locator('.ui-lightbox__progress')).toHaveCount(0);
  const zoomRequests = requested.filter((url) => url.includes('-zoom'));
  expect(zoomRequests).toHaveLength(1);
  const zoomUrl = zoomRequests[0] ?? '';
  expect(zoomUrl).toContain(`loom-and-ochre/seed/${SLUG}/hero-zoom`);
  expect(zoomUrl).toContain('w_3000');
  expect(zoomUrl).toContain('q_90:444');
  expect(zoomUrl).toContain('f_jpg');
  expect(zoomUrl).toContain('cs_srgb');

  // With the real zoom asset on screen there is no honest-fallback line (§2.4).
  await expect(page.locator('.ui-lightbox__note')).toHaveText('');
});

test('AC 2+3 (§6b): keyboard-only — Tab to the frame, Enter, + to data-zoom-scale ≥ 3, arrows pan, Escape returns focus with a visible ring', async ({
  page,
}) => {
  test.skip(!(await damDeliversImages(page.request)), DAM_SKIP_REASON);
  await stubMediaHost(page);
  await page.goto(PDP);

  // Keyboard-only: Tab until the trigger has focus (the shell and breadcrumb come first).
  let onTrigger = false;
  for (let presses = 0; presses < 40 && !onTrigger; presses += 1) {
    await page.keyboard.press('Tab');
    onTrigger = await page.evaluate(
      () => document.activeElement?.classList.contains('ui-gallery__open') ?? false,
    );
  }
  expect(onTrigger).toBe(true);
  const triggerLabel = await page.evaluate(
    () => document.activeElement?.getAttribute('aria-label') ?? '',
  );
  expect(triggerLabel).toBe(`Open ${TITLE} at full size, image 1 of 8`);

  await page.keyboard.press('Enter');
  const dialog = page.locator(dialogSelector);
  await expect(dialog).toBeVisible();
  // §2.2: focus moves to the close button on open.
  await expect(dialog.getByRole('button', { name: 'Close full-size view' })).toBeFocused();

  // The attribute is present from the start and updates on every zoom change.
  const atFit = await zoomScaleAttr(page);
  expect(atFit).toBeGreaterThan(0);
  await page.keyboard.press('+');
  const afterOne = await zoomScaleAttr(page);
  expect(afterOne).toBeGreaterThan(atFit);

  // AC 2, on the HERO: a keyboard-only user reaches ≥ 3 as §2.2 defines it.
  for (let presses = 0; presses < 8; presses += 1) await page.keyboard.press('+');
  expect(await zoomScaleAttr(page)).toBeGreaterThanOrEqual(3);

  // Arrow keys pan: the transform actually changes (AC 3).
  const panner = page.locator('.ui-lightbox__panner');
  const before = await panner.evaluate((element) => element.style.transform);
  await page.keyboard.press('ArrowRight');
  const after = await panner.evaluate((element) => element.style.transform);
  expect(after).not.toBe(before);
  await page.keyboard.press('ArrowUp');
  const afterUp = await panner.evaluate((element) => element.style.transform);
  expect(afterUp).not.toBe(after);

  // `-` walks back down the ladder.
  const beforeMinus = await zoomScaleAttr(page);
  await page.keyboard.press('-');
  expect(await zoomScaleAttr(page)).toBeLessThan(beforeMinus);

  // Escape exits; focus lands back on the element that opened it, ring visible.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  const returned = await page.evaluate(() => {
    const element = document.activeElement;
    if (!(element instanceof HTMLElement)) return null;
    const style = getComputedStyle(element);
    return {
      isTrigger: element.classList.contains('ui-gallery__open'),
      label: element.getAttribute('aria-label'),
      outlineWidth: style.outlineWidth,
      outlineStyle: style.outlineStyle,
    };
  });
  expect(returned).toEqual({
    isTrigger: true,
    label: `Open ${TITLE} at full size, image 1 of 8`,
    outlineWidth: '2px',
    outlineStyle: 'solid',
  });
});

test('AC 4 (§6c): prev/next buttons and Left/Right move between images, the counter follows, the alt travels, no caption — every control ≥44px', async ({
  page,
}) => {
  test.skip(!(await damDeliversImages(page.request)), DAM_SKIP_REASON);
  await stubMediaHost(page);
  await page.goto(PDP);

  // The expected alts, straight from the gallery slides the server rendered.
  const alts = await page
    .locator('.ui-gallery__image')
    .evaluateAll((imgs) => imgs.map((img) => img.getAttribute('alt') ?? ''));

  await openTrigger(page).click();
  const dialog = page.locator(dialogSelector);
  await expect(dialog).toBeVisible();

  const counter = dialog.locator('.ui-lightbox__counter');
  await expect(counter).toBeVisible();
  await expect(counter).toHaveText('1 / 8');
  await expect(counter).toHaveAttribute('aria-live', 'polite');
  await expect(zoomImage(page)).toHaveAttribute('alt', alts[0] ?? '');

  // Buttons.
  await dialog.getByRole('button', { name: 'Next image' }).click();
  await expect(counter).toHaveText('2 / 8');
  await expect(zoomImage(page)).toHaveAttribute('alt', alts[1] ?? '');
  await dialog.getByRole('button', { name: 'Previous image' }).click();
  await expect(counter).toHaveText('1 / 8');

  // Left/Right keys (at fit).
  await page.keyboard.press('ArrowRight');
  await expect(counter).toHaveText('2 / 8');
  await expect(zoomImage(page)).toHaveAttribute('alt', alts[1] ?? '');
  await page.keyboard.press('ArrowLeft');
  await expect(counter).toHaveText('1 / 8');

  // §1.1: alt text travels WITH the image — never rendered as a visible caption.
  await expect(page.locator('figcaption')).toHaveCount(0);
  for (const alt of alts) {
    await expect(dialog.getByText(alt, { exact: true })).toHaveCount(0);
  }

  // §4.2: every lightbox control is a ≥44px target.
  for (const name of [
    'Close full-size view',
    'Previous image',
    'Next image',
    'Zoom in',
    'Zoom out',
  ]) {
    const box = await dialog.getByRole('button', { name }).boundingBox();
    expect(box?.width ?? 0, `${name} width`).toBeGreaterThanOrEqual(44);
    expect(box?.height ?? 0, `${name} height`).toBeGreaterThanOrEqual(44);
  }
});

test.describe('touch (§6d)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('AC 5: pinch is never disabled, double-tap toggles fit ↔ 2× at the point, swipe-down dismisses', async ({
    page,
  }) => {
    test.skip(!(await damDeliversImages(page.request)), DAM_SKIP_REASON);
    await stubMediaHost(page);
    await page.goto(PDP);

    // NN-06, site-wide: the viewport meta never carries user-scalable=no.
    const viewportMeta = await page
      .locator('meta[name="viewport"]')
      .first()
      .getAttribute('content');
    expect(viewportMeta ?? '').not.toContain('user-scalable=no');

    await openTrigger(page).tap();
    const dialog = page.locator(dialogSelector);
    await expect(dialog).toBeVisible();

    // Pinch-zoom is the browser's and is never disabled inside the lightbox (§2.2).
    await expect(page.locator('.ui-lightbox__stage')).toHaveCSS('touch-action', 'pinch-zoom');

    // Double-tap on the image: two up-pairs inside the §2.2 window. Synthetic pointer
    // events (the repo's sheet-spec pattern) — two real `touchscreen.tap` calls carry
    // hundreds of ms of action latency and blow the double-tap window nondeterministically.
    // Dispatched ON the image so the target is never the stage (a stage tap is backdrop-
    // close by design).
    const doubleTapImage = () =>
      page.evaluate(() => {
        const image = document.querySelector('dialog.ui-lightbox [data-zoom-scale]');
        if (image === null) throw new Error('no lightbox image');
        const rect = image.getBoundingClientRect();
        const fire = (type: string) => {
          image.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              cancelable: true,
              pointerId: 5,
              pointerType: 'touch',
              isPrimary: true,
              clientX: rect.left + rect.width / 2,
              clientY: rect.top + rect.height / 2,
            }),
          );
        };
        fire('pointerdown');
        fire('pointerup');
        fire('pointerdown');
        fire('pointerup');
      });

    // Fit → 2× (data-zoom-scale terms, §2.2) at the tapped point…
    const atFit = await zoomScaleAttr(page);
    await doubleTapImage();
    await expect.poll(() => zoomScaleAttr(page)).toBeGreaterThan(atFit);
    const doubled = await zoomScaleAttr(page);
    expect(doubled).toBeCloseTo(2, 1);

    // …and back to fit on the next double-tap.
    await doubleTapImage();
    await expect.poll(() => zoomScaleAttr(page)).toBeCloseTo(atFit, 2);

    // Swipe-down dismisses (§2.2). Synthetic pointer events, the repo's sheet-spec pattern:
    // untrusted but our handlers read coordinates, not isTrusted.
    await page.evaluate(() => {
      const stage = document.querySelector('.ui-lightbox__stage');
      if (stage === null) throw new Error('no lightbox stage');
      const fire = (type: string, clientY: number) => {
        stage.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 7,
            pointerType: 'touch',
            isPrimary: true,
            clientX: 195,
            clientY,
          }),
        );
      };
      fire('pointerdown', 300);
      fire('pointermove', 380);
      fire('pointermove', 460);
      fire('pointerup', 460);
    });
    await expect(dialog).toHaveCount(0);
  });
});

test('AC 6 (§6e): with zoomAssetPublicId nulled, the lightbox opens on the largest derivative, says so, and zoom still works honestly', async ({
  page,
}) => {
  test.skip(!(await damDeliversImages(page.request)), DAM_SKIP_REASON);
  psql(
    `UPDATE "Media" SET "zoomAssetPublicId" = NULL WHERE "ownerType" = 'PRODUCT' AND "role" = 'PACKAGING' AND "ownerId" = (SELECT "id" FROM "Product" WHERE "slug" = '${NULL_ZOOM_SLUG}')`,
  );
  try {
    const requested = await stubMediaHost(page);
    await page.goto(`/products/${NULL_ZOOM_SLUG}`);

    // Walk to the PACKAGING shot (slide 8 of 8) and open the lightbox on it.
    await page.locator('.ui-gallery__thumb').nth(7).click();
    await openTrigger(page).click();
    const dialog = page.locator(dialogSelector);
    await expect(dialog).toBeVisible();

    // §2.4: the largest AVAILABLE derivative — the w_2048 gallery-main fallback — and not
    // one request for any zoom asset of this slide.
    await expect
      .poll(() => requested.some((url) => url.includes('packaging') && url.includes('w_2048')))
      .toBe(true);
    expect(requested.filter((url) => url.includes('packaging-zoom'))).toEqual([]);

    // The honest line, verbatim — and never an error dialog: the lightbox is the only OPEN
    // dialog (the shell's menu sheet exists closed in the DOM) and nothing is an alertdialog.
    await expect(dialog.locator('.ui-lightbox__note')).toHaveText(HONEST_LINE);
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    expect(await page.locator('[role="alertdialog"]').count()).toBe(0);

    // Zoom still works, at the honest lower ceiling: + raises data-zoom-scale, and once the
    // w_2048 ceiling is hit further presses change nothing — never a false claim (§2.4).
    const atFit = await zoomScaleAttr(page);
    await page.keyboard.press('+');
    const afterOne = await zoomScaleAttr(page);
    expect(afterOne).toBeGreaterThan(atFit);
    for (let presses = 0; presses < 10; presses += 1) await page.keyboard.press('+');
    const ceiling = await zoomScaleAttr(page);
    await page.keyboard.press('+');
    expect(await zoomScaleAttr(page)).toBe(ceiling);
  } finally {
    psql(
      `UPDATE "Media" SET "zoomAssetPublicId" = '${NULL_ZOOM_RESTORE}' WHERE "ownerType" = 'PRODUCT' AND "role" = 'PACKAGING' AND "ownerId" = (SELECT "id" FROM "Product" WHERE "slug" = '${NULL_ZOOM_SLUG}')`,
    );
  }
});

test('AC 10 (§6f): with the media host blocked, the lightbox still opens, traps focus and closes — linen block, honest line, no broken icon', async ({
  page,
}) => {
  test.skip(!(await damDeliversImages(page.request)), DAM_SKIP_REASON);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    // Aborted image fetches surface as browser network noise; OUR console must stay clean.
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) {
      errors.push(message.text());
    }
  });

  await page.route('https://res.cloudinary.com/**', (route) => route.abort());
  const response = await page.goto(PDP);
  expect(response?.status()).toBe(200);

  await openTrigger(page).click();
  const dialog = page.locator(dialogSelector);
  await expect(dialog).toBeVisible();

  // The linen block with the alt text inside; every <img> is gone, so no broken icon.
  const fallback = dialog.locator('.ui-lightbox__fallback');
  await expect(fallback).toBeVisible();
  await expect(fallback).toHaveCSS('background-color', 'rgb(232, 223, 210)'); // #E8DFD2
  expect((await fallback.innerText()).trim().length).toBeGreaterThanOrEqual(10);
  await expect(dialog.locator('img')).toHaveCount(0);
  await expect(dialog.locator('.ui-lightbox__note')).toHaveText(HONEST_LINE);

  // Focus is trapped (native showModal): a dozen Tabs never reach anything OUTSIDE the
  // dialog. When Tab wraps past the last of the five controls Chromium steps through the
  // browser chrome and reports `body` for a beat — that is the platform's wrap, not an
  // escape: the inert page behind can never take focus.
  for (let presses = 0; presses < 12; presses += 1) {
    await page.keyboard.press('Tab');
    const where = await page.evaluate(() => {
      const element = document.activeElement;
      if (element === null || element === document.body) return 'chrome-step';
      return element.closest('dialog.ui-lightbox') === null ? 'escaped' : 'inside';
    });
    expect(where, `tab ${String(presses + 1)}`).not.toBe('escaped');
  }

  // And it still closes.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('AC 7 (§6g): axe with the lightbox open — zero critical/serious violations', async ({
  page,
}) => {
  await stubMediaHost(page);
  await page.goto(PDP);
  await openTrigger(page).click();
  await expect(page.locator(dialogSelector)).toBeVisible();

  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const blocking = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious',
  );
  expect(
    blocking.map((violation) => `${violation.id}: ${violation.help}`),
    'axe found critical/serious violations with the lightbox open',
  ).toEqual([]);
});

test('backdrop click closes; the trigger opens on the image the gallery shows', async ({
  page,
}) => {
  await stubMediaHost(page);
  await page.goto(PDP);

  // Move the gallery to image 3, then open — the lightbox starts there (§2.1).
  await page.locator('.ui-gallery__thumb').nth(2).click();
  await openTrigger(page).click();
  const dialog = page.locator(dialogSelector);
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.ui-lightbox__counter')).toHaveText('3 / 8');

  // A click on the stage beside the image (near the left edge) is a backdrop click.
  const stageBox = await page.locator('.ui-lightbox__stage').boundingBox();
  expect(stageBox).not.toBeNull();
  await page.mouse.click((stageBox?.x ?? 0) + 8, (stageBox?.y ?? 0) + (stageBox?.height ?? 0) / 2);
  await expect(dialog).toHaveCount(0);

  // Focus returned to the trigger of image 3.
  expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')).toBe(
    `Open ${TITLE} at full size, image 3 of 8`,
  );
});
