import { describe, expect, it } from 'vitest';

import {
  clampPan,
  containedSize,
  dataZoomScale,
  doubleTapTarget,
  FIT_STATE,
  isAtFit,
  maxScaleFor,
  panBounds,
  panBy,
  stepScale,
  zoomAtPoint,
} from '../../apps/storefront/src/app/(storefront)/products/[slug]/_components/gallery/zoom-engine';

/**
 * Phase 08c §2.2 / §6 — the lightbox's pure zoom/pan maths, pinned without a browser.
 *
 * The shared fixture geometry, chosen to be checkable by hand:
 *  - lightbox frame 1000×800, image master 1600×2000 (a 4:5 painting)
 *    → fit (object-fit: contain) = 640×800.
 *  - PDP gallery frame 640×640 → the same image occupies 512×640 there… so for the §2.2
 *    "640 → 1,920 = 3" example the PDP box below is picked to render the image 640 wide.
 */
const FRAME = { width: 1000, height: 800 };
const IMAGE = { width: 1600, height: 2000 };
const FIT = containedSize(FRAME, IMAGE); // 640×800

describe('containedSize', () => {
  it('given a portrait image in a landscape frame, when contained, then it is height-bound', () => {
    expect(FIT).toEqual({ width: 640, height: 800 });
  });

  it('given a landscape image, when contained, then it is width-bound', () => {
    expect(containedSize({ width: 1000, height: 800 }, { width: 2000, height: 1500 })).toEqual({
      width: 1000,
      height: 750,
    });
  });

  it('given a degenerate box, when contained, then zero — never NaN', () => {
    expect(containedSize({ width: 0, height: 0 }, IMAGE)).toEqual({ width: 0, height: 0 });
    expect(containedSize(FRAME, { width: 0, height: 0 })).toEqual({ width: 0, height: 0 });
  });
});

describe('the scale ladder (§2.2: +/− steps, clamped at fit and at the honest ceiling)', () => {
  const maxScale = maxScaleFor(FIT, 3000); // 3000 / 640 = 4.6875 — the w_3000 zoom asset

  it('given repeated + presses, when the ladder tops out, then it clamps at the ceiling', () => {
    let scale = 1;
    const seen: number[] = [];
    for (let press = 0; press < 6; press += 1) {
      scale = stepScale(scale, 1, maxScale);
      seen.push(scale);
    }
    expect(seen).toEqual([1.5, 2.25, 3.375, 4.6875, 4.6875, 4.6875]);
  });

  it('given repeated − presses, when the ladder bottoms out, then it clamps at fit (1)', () => {
    let scale = 3.375;
    for (let press = 0; press < 6; press += 1) scale = stepScale(scale, -1, maxScale);
    expect(scale).toBe(1);
    expect(isAtFit(scale)).toBe(true);
  });

  it('given a derivative smaller than the fit box, when the ceiling is computed, then it is still 1 — the lightbox always opens', () => {
    expect(maxScaleFor(FIT, 320)).toBe(1);
  });
});

describe('pan clamping (§6: pan is clamped to the image edges)', () => {
  it('given a fit-sized image, when panned, then it does not move — bounds are zero', () => {
    expect(panBounds(FIT, FRAME, 1)).toEqual({ x: 0, y: 0 });
    expect(panBy(FIT_STATE, 500, 500, FIT, FRAME)).toEqual(FIT_STATE);
  });

  it('given a zoomed image, when panned past an edge, then it stops at the edge', () => {
    // At 2×: 1280×1600 in a 1000×800 frame → the centre may travel ±140 x, ±400 y.
    const state = { scale: 2, tx: 0, ty: 0 };
    expect(panBounds(FIT, FRAME, 2)).toEqual({ x: 140, y: 400 });
    expect(panBy(state, 9999, -9999, FIT, FRAME)).toEqual({ scale: 2, tx: 140, ty: -400 });
    expect(clampPan({ scale: 2, tx: -500, ty: 500 }, FIT, FRAME)).toEqual({
      scale: 2,
      tx: -140,
      ty: 400,
    });
  });

  it('given an arrow-key sized step, when applied inside the bounds, then it moves exactly that far', () => {
    const state = { scale: 2, tx: 0, ty: 0 };
    expect(panBy(state, 100, -80, FIT, FRAME)).toEqual({ scale: 2, tx: 100, ty: -80 });
  });
});

describe('zoomAtPoint (§6: double-tap-at-point keeps the tapped point under the finger)', () => {
  it('given a tap away from centre, when rescaled, then the tapped image detail stays under the tap', () => {
    const point = { x: 100, y: 50 };
    const next = zoomAtPoint(FIT_STATE, 2, point, FIT, FRAME, 10);
    // The image-space point under the tap before: (p − t)/s = (100, 50). After: unchanged.
    expect((point.x - next.tx) / next.scale).toBeCloseTo(100, 10);
    expect((point.y - next.ty) / next.scale).toBeCloseTo(50, 10);
    expect(next.scale).toBe(2);
  });

  it('given a tap near an edge, when the unclamped translation would expose backdrop, then it clamps honestly', () => {
    // Far right at fit; zooming to 2× would want tx = −620, but the x bound at 2× is 140.
    const next = zoomAtPoint(FIT_STATE, 2, { x: 620, y: 0 }, FIT, FRAME, 10);
    expect(next.tx).toBe(-140);
  });

  it('given a ceiling, when asked past it, then the scale clamps to the ceiling', () => {
    const next = zoomAtPoint(FIT_STATE, 99, { x: 0, y: 0 }, FIT, FRAME, 4.6875);
    expect(next.scale).toBe(4.6875);
  });
});

describe('doubleTapTarget (§2.2: fit ↔ 2× — 2× in data-zoom-scale terms)', () => {
  it('given fit, when double-tapped, then the target renders the image at twice its PDP size', () => {
    // PDP width 640, fit width 640 → the 2× rung is scale 2 exactly.
    expect(doubleTapTarget(1, FIT.width, 640, 10)).toBe(2);
    // A smaller PDP rendering (416 px) needs proportionally less lightbox scale.
    expect(doubleTapTarget(1, FIT.width, 416, 10)).toBeCloseTo((2 * 416) / 640, 10);
  });

  it('given any zoomed-in state, when double-tapped, then it returns to fit', () => {
    expect(doubleTapTarget(2, FIT.width, 640, 10)).toBe(1);
    expect(doubleTapTarget(1.01, FIT.width, 640, 10)).toBe(1);
  });

  it('given the honest ceiling below 2×, when double-tapped, then the target clamps to it', () => {
    expect(doubleTapTarget(1, FIT.width, 640, 1.5)).toBe(1.5);
  });
});

describe('dataZoomScale (§2.2, the one right answer)', () => {
  it('given a 640px PDP frame and a 1,920px lightbox rendering, when computed, then exactly 3', () => {
    // The §2.2 worked example: fit 640 wide at scale 3 → 1,920 CSS px over a 640 px PDP main.
    expect(dataZoomScale(640, 3, 640)).toBe(3);
  });

  it('given the lightbox fit exceeding the PDP size, when computed at fit, then the honest ~1.4-style number', () => {
    // Fit 896 px wide over a 640 px PDP main → opening the lightbox is already 1.4×.
    expect(dataZoomScale(896, 1, 640)).toBe(1.4);
  });

  it('given a fallback derivative, when zoom tops out lower, then the reported number is the honest lower one (§2.4)', () => {
    // fullSrc capped at 1080 source px: maxScale = 1080/640 = 1.6875 → 1,080 over 640 = 1.69.
    const ceiling = maxScaleFor(FIT, 1080);
    expect(dataZoomScale(640, ceiling, 640)).toBeCloseTo(1.69, 2);
  });

  it('given float steps, when rounded, then a plain two-place decimal — never a float tail', () => {
    expect(dataZoomScale(640, 1.5 * 1.5, 640)).toBe(2.25);
    expect(dataZoomScale(0, 3, 0)).toBe(0);
  });
});
