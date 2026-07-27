import { expect, type Page, test } from '@playwright/test';

import { DAM_SKIP_REASON, damDeliversImages } from './_dam';

/**
 * Phase 08b §2.2 / AC 1–5, 8 — the eight-shot gallery.
 *
 * The dev stack's Cloudinary account is deliberately `unconfigured` (real derivatives 404
 * honestly), so interaction tests STUB the media host with a small real PNG — the URLs stay
 * the real contract (asserted against the network log); only the bytes are stand-ins. The
 * degraded test aborts the host instead, which is AC 8's own instruction.
 */

const SLUG = 'the-tree-of-life-at-first-light'; // the Mithila flagship: full 8-shot recipe
const PDP = `/products/${SLUG}`;
const TITLE = 'The Tree of Life at First Light';

const EXPECTED_ROLES = [
  'HERO',
  'IN_ROOM_AT_SCALE',
  'IN_HAND_ON_BODY',
  'TEXTURE_MACRO',
  'REVERSE_EDGES_SIGNATURE',
  'MAKERS_MARK',
  'PROCESS',
  'PACKAGING',
];

// A 16×16 Linen PNG. NOT 1×1: `naturalWidth` is density-corrected (a 1px image at a srcset
// density above 1 reads back as 0 and looks "broken" to any naturalWidth check).
const STUB_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGN4cf8SSYhhVMOohuGrAQCctpkfJQdk1QAAAABJRU5ErkJggg==',
  'base64',
);

/** Serve every media-host request a tiny real image; return the captured request URLs. */
async function stubMediaHost(page: Page): Promise<string[]> {
  const requested: string[] = [];
  await page.route('https://res.cloudinary.com/**', async (route) => {
    requested.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'image/png', body: STUB_PNG });
  });
  return requested;
}

/** Cumulative layout shift observed since navigation (buffered), read after `settleMs`. */
async function measureCls(page: Page, settleMs = 800): Promise<number> {
  return page.evaluate(
    (settle) =>
      new Promise<number>((resolve) => {
        let total = 0;
        type LayoutShift = PerformanceEntry & { value: number; hadRecentInput: boolean };
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as LayoutShift[]) {
            if (!entry.hadRecentInput) total += entry.value;
          }
        });
        observer.observe({ type: 'layout-shift', buffered: true });
        setTimeout(() => {
          observer.disconnect();
          resolve(total);
        }, settle);
      }),
    settleMs,
  );
}

test('AC 1+3: the initial HTML carries all eight slides in role order, the HERO <picture> eager and slides 2-8 lazy', async ({
  page,
}) => {
  test.skip(!(await damDeliversImages(page.request)), DAM_SKIP_REASON);
  const response = await page.request.get(PDP);
  expect(response.status()).toBe(200);
  const html = await response.text();

  // Role order straight off the server HTML — curl territory, not hydration (AC 3).
  const roles = [...html.matchAll(/data-role="([A-Z_]+)"/g)].map((match) => match[1]);
  expect(roles).toEqual(EXPECTED_ROLES);

  expect(html).toContain('<picture>');

  // HTML attribute names are case-insensitive and React's SSR emits some camelCased
  // (`fetchPriority`, `srcSet`) — compare lowercased, exactly as a browser parses them.
  const slideImgs = [...html.matchAll(/<img[^>]*ui-gallery__image[^>]*>/g)].map((match) =>
    match[0].toLowerCase(),
  );
  expect(slideImgs).toHaveLength(8);

  const hero = slideImgs[0] ?? '';
  expect(hero).toContain('fetchpriority="high"');
  expect(hero).toContain('decoding="sync"');
  expect(hero).not.toContain('loading='); // the LCP image is NEVER lazy (§18.3.7)
  expect(hero).toContain('sizes="(min-width: 1024px) 640px, (min-width: 768px) 60vw, 100vw"');

  for (const img of slideImgs.slice(1)) {
    expect(img).toContain('loading="lazy"');
    expect(img).toContain('fetchpriority="low"');
    expect(img).toContain('decoding="async"');
  }

  // §18.3.5: never a bare sizes="auto" — the trailing fallback is mandatory.
  expect(html).not.toMatch(/sizes="auto"/);
  expect(html.match(/sizes="auto, 100vw"/g)?.length ?? 0).toBeGreaterThanOrEqual(7);

  // AC 5, render half (amended by 8c): the zoom URL now crosses in the serialised view for
  // the lightbox, but the ASSET must appear in NO <img>/<source> — never in a srcset, never
  // fetched on load (the network half is pinned in pdp-lightbox.spec.ts).
  const mediaTags = [...html.matchAll(/<(?:img|source)\b[^>]*>/g)].map((match) => match[0]);
  expect(mediaTags.length).toBeGreaterThan(0);
  for (const tag of mediaTags) expect(tag).not.toContain('zoom');
});

test('AC 2: eight non-empty, pairwise-distinct alts — never the title, never a banned pattern', async ({
  page,
}) => {
  test.skip(!(await damDeliversImages(page.request)), DAM_SKIP_REASON);
  await stubMediaHost(page);
  await page.goto(PDP);

  const alts = await page
    .locator('.ui-gallery__image')
    .evaluateAll((imgs) => imgs.map((img) => img.getAttribute('alt') ?? ''));
  expect(alts).toHaveLength(8);
  expect(new Set(alts).size).toBe(8); // pairwise distinct

  for (const alt of alts) {
    expect(alt.trim().length).toBeGreaterThanOrEqual(10);
    expect(alt.trim().toLowerCase()).not.toBe(TITLE.toLowerCase());
    expect(alt).not.toMatch(/^(image of|photo of|picture of)/i); // §16.6 G-2 openers
    expect(alt.trim().toLowerCase()).not.toMatch(/^(image|photo|product|picture|img|untitled)$/);
  }
});

test('AC 4+5: every media URL is pinned (cs_srgb, q_85/q_90, no q_auto/f_auto) and the zoom asset is never requested', async ({
  page,
}) => {
  test.skip(!(await damDeliversImages(page.request)), DAM_SKIP_REASON);
  const requested = await stubMediaHost(page);
  await page.goto(PDP);
  // Walk the whole gallery so every lazy slide and thumbnail fetches.
  const thumbs = page.locator('.ui-gallery__thumb');
  const thumbCount = await thumbs.count();
  for (let index = 0; index < thumbCount; index += 1) {
    await thumbs.nth(index).click();
  }
  await page.waitForLoadState('networkidle');

  expect(requested.length).toBeGreaterThan(0);
  for (const url of requested) {
    expect(url).toContain('cs_srgb');
    expect(url).toMatch(/q_(85|90)/);
    expect(url).not.toContain('q_auto');
    expect(url).not.toContain('f_auto');
    expect(url).not.toContain('zoom'); // AC 5: not in a srcset, not anywhere on load
  }
});

test('AC 4 tail: /shop still renders its card images through the untouched plp-card contract', async ({
  page,
}) => {
  test.skip(!(await damDeliversImages(page.request)), DAM_SKIP_REASON);
  await stubMediaHost(page);
  await page.goto('/shop');
  const firstCardSrc = await page.locator('.ui-product-card__image').first().getAttribute('src');
  expect(firstCardSrc).toContain('c_limit,q_90:444,cs_srgb');
});

test('desktop: thumbnails and arrow keys change the main image; the counter announces; focus stays visible', async ({
  page,
}) => {
  await stubMediaHost(page);
  await page.goto(PDP);

  const slides = page.locator('[data-gallery-slide]');
  const counter = page.locator('.ui-gallery__counter');
  await expect(counter).toHaveText('1 / 8');
  await expect(counter).toHaveAttribute('aria-live', 'polite');

  const thumbs = page.locator('.ui-gallery__thumb');
  await expect(thumbs).toHaveCount(8);

  await thumbs.nth(2).click();
  await expect(slides.nth(2)).toHaveAttribute('data-active', 'true');
  await expect(counter).toHaveText('3 / 8');
  // §2.2: inactive desktop slides leave the a11y tree via visibility — never display:none.
  await expect(slides.nth(0)).toHaveCSS('visibility', 'hidden');
  await expect(slides.nth(0)).not.toHaveCSS('display', 'none');

  // Up/Down AND Left/Right move between images (§7.2.4); focus follows with a visible ring.
  await page.keyboard.press('ArrowDown');
  await expect(counter).toHaveText('4 / 8');
  await page.keyboard.press('ArrowLeft');
  await expect(counter).toHaveText('3 / 8');
  const ring = await page.evaluate(() => {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement)) return null;
    const style = getComputedStyle(el);
    return { width: style.outlineWidth, style: style.outlineStyle };
  });
  expect(ring).toEqual({ width: '2px', style: 'solid' });

  // 8c §2.1: every frame is now the lightbox trigger, named "Open {title} at full size,
  // image n of m" — roving tabindex, so exactly one is tabbable.
  const openButtons = page.locator('.ui-gallery__open');
  await expect(openButtons).toHaveCount(8);
  await expect(openButtons.nth(2)).toHaveAttribute(
    'aria-label',
    `Open ${TITLE} at full size, image 3 of 8`,
  );
  await expect(page.locator('.ui-gallery__open[tabindex="0"]')).toHaveCount(1);

  // Desktop is the filmstrip's (§7.2.4); the dots are the below-lg affordance (§15.7) — never
  // two parallel controls for one gallery.
  await expect(page.locator('.ui-gallery__dots')).toBeHidden();
});

test('CLS on a normal load stays within the 0.03 budget (AC 6, geometry half)', async ({
  page,
}) => {
  await stubMediaHost(page);
  await page.goto(PDP);
  const cls = await measureCls(page);
  expect(cls).toBeLessThanOrEqual(0.03);
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the dots are real 24px buttons that move the snap track; the filmstrip is absent', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(PDP);

    await expect(page.locator('.ui-gallery__strip')).toBeHidden();
    const dots = page.locator('.ui-gallery__dot');
    await expect(dots).toHaveCount(8);
    const box = await dots.nth(0).boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(24); // WCAG 2.5.8
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);

    await dots.nth(2).click();
    await expect(page.locator('.ui-gallery__counter')).toHaveText('3 / 8');
    // The snap scroll is smooth (reduced motion drops to instant) — poll until it settles.
    await expect
      .poll(() => page.locator('.ui-gallery__track').evaluate((track) => track.scrollLeft))
      .toBeGreaterThan(0);
  });
});

test.describe('the 360x640 fold (FR-PDP-001)', () => {
  test.use({ viewport: { width: 360, height: 640 } });

  test('the gallery block honours the 62svh cap and the title paints above the fold', async ({
    page,
  }) => {
    await stubMediaHost(page);
    await page.goto(PDP);

    const track = await page.locator('.ui-gallery__track').boundingBox();
    const dots = await page.locator('.ui-gallery__dots').boundingBox();
    const blockHeight = (track?.height ?? 0) + (dots?.height ?? 0);
    expect(blockHeight).toBeLessThanOrEqual(640 * 0.62 + 1);

    const title = await page.locator('h1').boundingBox();
    expect(title).not.toBeNull();
    expect((title?.y ?? Infinity) + (title?.height ?? 0)).toBeLessThanOrEqual(640);
  });
});

test('AC 8: with the media host dead, linen blocks carry the alt text, the quiet line renders, CLS holds and the page is 200', async ({
  page,
}) => {
  test.skip(!(await damDeliversImages(page.request)), DAM_SKIP_REASON);
  await page.route('https://res.cloudinary.com/**', (route) => route.abort());
  const response = await page.goto(PDP);
  expect(response?.status()).toBe(200);

  // Every slide degrades to the exact-aspect Linen block with the alt text inside.
  const fallbacks = page.locator('.ui-gallery__fallback');
  await expect(fallbacks).toHaveCount(8);
  await expect(fallbacks.first()).toHaveCSS('background-color', 'rgb(232, 223, 210)'); // #E8DFD2
  const fallbackText = await fallbacks.first().innerText();
  expect(fallbackText.trim().length).toBeGreaterThanOrEqual(10);

  // No <img> survives to show a broken-image icon — in the slides or the filmstrip.
  await expect(page.locator('.ui-gallery img')).toHaveCount(0);

  // The one quiet line, verbatim (§2.3), and the rest of the page still works.
  await expect(page.locator('.ui-gallery__status')).toHaveText(
    'The photographs aren’t loading right now. Everything else works — and I’ll have them back shortly.',
  );
  await expect(page.locator('h1')).toHaveText(TITLE);

  const cls = await measureCls(page);
  expect(cls).toBeLessThanOrEqual(0.03);
});
