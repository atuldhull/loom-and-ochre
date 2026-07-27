import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/**
 * Phase 15e — uniform image degradation, proven in a real browser against a production server.
 *
 * The screenshot pass after 14g found the degradation was NOT uniform: home tiles rendered the
 * designed placeholder, `/shop`, `/studio` and the PDP rendered broken-image icons with alt text
 * spilling over the block, and the PDP carried a ~700 px blank gap mid-page. Cloudinary being
 * unconfigured is correct and expected; rendering that state as breakage is not.
 *
 * These assertions hold in the CURRENT (unconfigured) state, which is the state the owner will be
 * shown the prototype in.
 */

const SURFACES = [
  { name: 'home', path: '/' },
  { name: 'shop', path: '/shop' },
  { name: 'studio', path: '/studio' },
  { name: 'journal index', path: '/journal' },
  { name: 'journal post', path: '/journal/grinding-ochre' },
  { name: 'PDP', path: '/products/a-gond-bird-in-a-fixed-format' },
];

for (const surface of SURFACES) {
  test(`given ${surface.name} with an unconfigured DAM, then every image slot is a designed placeholder (AC 1)`, async ({
    page,
  }) => {
    await page.goto(surface.path);

    // No <img> with a dead src can exist — a dead src IS the broken-image icon.
    const broken = await page.evaluate(
      () =>
        [...document.querySelectorAll('img')].filter(
          (image) => image.complete && image.naturalWidth === 0,
        ).length,
    );
    expect(broken, 'a broken <img> is rendering an icon plus its alt text').toBe(0);

    // Every frame carries the motif, and every frame has a real, non-collapsed box.
    const frames = await page.evaluate(() =>
      [...document.querySelectorAll('.ui-image-frame')].map((frame) => {
        const box = frame.getBoundingClientRect();
        return {
          width: box.width,
          height: box.height,
          hasMotif: frame.querySelector('svg.ui-image-frame__motif') !== null,
          // Alt text must never be painted into the layout (AC 4). Deliberate overlays — the
          // availability badge, the sold scrim — are ELEMENTS inside the frame and are fine;
          // a spill is loose text hanging directly off the frame or the image itself.
          text: [...frame.childNodes]
            .filter((node) => node.nodeType === Node.TEXT_NODE)
            .map((node) => (node.textContent ?? '').trim())
            .join(''),
        };
      }),
    );

    expect(frames.length).toBeGreaterThan(0);
    for (const frame of frames) {
      expect(frame.hasMotif).toBe(true);
      expect(frame.text).toBe('');
      expect(frame.width).toBeGreaterThan(0);
      expect(frame.height).toBeGreaterThan(0);
    }
  });
}

test('given the PDP, then no mid-page gap survives — every reserved box holds its ratio (AC 2)', async ({
  page,
}) => {
  await page.goto('/products/a-gond-bird-in-a-fixed-format');

  const boxes = await page.evaluate(() =>
    [...document.querySelectorAll('.ui-image-frame')].map((frame) => {
      const box = frame.getBoundingClientRect();
      return { width: box.width, height: box.height, className: frame.className };
    }),
  );
  // No frame is a tall, empty band: the gap the screenshot pass saw was a collapsed image inside
  // a box whose height came from the page flow rather than from a declared ratio.
  for (const box of boxes) {
    expect(box.height, `${box.className} is unreasonably tall for its width`).toBeLessThan(
      box.width * 3,
    );
  }

  // The whole main column paints: no run of empty vertical space taller than a viewport.
  const tallestGap = await page.evaluate(() => {
    const main = document.querySelector('main');
    if (main === null) return 0;
    const children = [...main.querySelectorAll('section, div, figure')].map((node) =>
      node.getBoundingClientRect(),
    );
    let worst = 0;
    for (const box of children) {
      if (box.height > 0 && box.width > 0) continue;
      worst = Math.max(worst, box.height);
    }
    return worst;
  });
  expect(tallestGap).toBe(0);
});

test('given the shop grid, then motifs vary between pieces and are stable across reloads (AC 1b)', async ({
  page,
}) => {
  const read = async () => {
    await page.goto('/shop');
    return page.evaluate(() =>
      [...document.querySelectorAll('.ui-product-card__frame svg')].map(
        (svg) => svg.getAttribute('data-motif-family') + ':' + svg.innerHTML.length.toString(),
      ),
    );
  };

  const first = await read();
  expect(first.length).toBeGreaterThan(20);
  // Varies: a grid of 24 cards is not 24 copies of one tile.
  expect(new Set(first).size).toBeGreaterThan(5);
  // Stable: the same piece keeps the same motif across reloads.
  const second = await read();
  expect(second).toStrictEqual(first);
});

test('given every 15e surface, then axe reports zero critical or serious violations', async ({
  page,
}) => {
  for (const surface of SURFACES) {
    await page.goto(surface.path);
    const results = await new AxeBuilder({ page }).analyze();
    const serious = results.violations.filter(
      (violation) => violation.impact === 'critical' || violation.impact === 'serious',
    );
    expect(serious.map((violation) => `${surface.path} ${violation.id}`)).toStrictEqual([]);
  }
});
