/**
 * zoom-engine — the lightbox's zoom/pan maths (phase 08c §2.2), pure and DOM-free so it can
 * be unit-tested without a browser (`tests/lib/zoom-engine.test.ts`).
 *
 * The coordinate model, once, so every function below agrees:
 *  - The FRAME is the lightbox stage's CSS-pixel box. The image is letterboxed into it
 *    (`containedSize`) — that contained box is the FIT size, and `scale` is relative to it:
 *    `scale = 1` is fit-to-frame, `scale = 2` renders the image at twice its fit size.
 *  - `tx`/`ty` translate the image's CENTRE away from the frame's centre, in CSS pixels.
 *    Points (a cursor, a tap) are likewise expressed relative to the frame's centre.
 *  - `data-zoom-scale` (§2.2, the one right answer): the CSS pixels the image occupies in
 *    the lightbox at the current zoom, DIVIDED BY the CSS pixels the same image occupies in
 *    the main gallery frame on the PDP behind it — magnification over the rendered PDP size,
 *    not over the lightbox's own fit-to-screen size. On a desktop where the gallery main is
 *    640 CSS px wide, `data-zoom-scale = 3` means the image renders 1,920 CSS px wide.
 */

export type Size = { readonly width: number; readonly height: number };

/** A point in frame coordinates, relative to the frame's centre. */
export type Point = { readonly x: number; readonly y: number };

export type ZoomState = { readonly scale: number; readonly tx: number; readonly ty: number };

/** Fit-to-frame, centred — the state every open and every slide change starts from. */
export const FIT_STATE: ZoomState = { scale: 1, tx: 0, ty: 0 };

/**
 * The zoom ladder is geometric: each `+` press multiplies by 1.5, so five presses cover
 * fit → 7.6× and the AC 2 ≥3× point is always a handful of keystrokes, never twenty.
 */
export const ZOOM_STEP_FACTOR = 1.5;

/** §2.2: one arrow press pans by 10% of the visible frame. */
export const ARROW_PAN_FRACTION = 0.1;

/** Float slack when asking "is this fit?" — a scale within this of 1 counts as fit. */
const FIT_EPSILON = 0.001;

/** `object-fit: contain` in numbers: the largest box of the image's aspect inside the frame. */
export function containedSize(frame: Size, image: Size): Size {
  if (frame.width <= 0 || frame.height <= 0 || image.width <= 0 || image.height <= 0) {
    return { width: 0, height: 0 };
  }
  const ratio = Math.min(frame.width / image.width, frame.height / image.height);
  return { width: image.width * ratio, height: image.height * ratio };
}

/**
 * The honest ceiling: the image may grow until one source pixel maps to one CSS pixel of the
 * largest derivative we actually requested — never an unbounded blur. Always at least 1 (fit),
 * so a small derivative still opens.
 */
export function maxScaleFor(fit: Size, maxSourceWidth: number): number {
  if (fit.width <= 0) return 1;
  return Math.max(1, maxSourceWidth / fit.width);
}

export function clampScale(scale: number, maxScale: number): number {
  return Math.min(Math.max(scale, 1), Math.max(maxScale, 1));
}

/** One rung up or down the geometric ladder, clamped at fit and at the honest ceiling. */
export function stepScale(scale: number, direction: 1 | -1, maxScale: number): number {
  const next = direction === 1 ? scale * ZOOM_STEP_FACTOR : scale / ZOOM_STEP_FACTOR;
  return clampScale(next, maxScale);
}

/** `scale <= 1 + ε` — at fit, Left/Right mean prev/next and a vertical swipe means dismiss. */
export function isAtFit(scale: number): boolean {
  return scale <= 1 + FIT_EPSILON;
}

/**
 * How far the image centre may travel from the frame centre before an image edge would leave
 * the frame edge. Zero on an axis where the scaled image still fits inside the frame — a
 * smaller-than-frame image stays centred, it does not float.
 */
export function panBounds(fit: Size, frame: Size, scale: number): Point {
  return {
    x: Math.max(0, (fit.width * scale - frame.width) / 2),
    y: Math.max(0, (fit.height * scale - frame.height) / 2),
  };
}

/** Pan clamped to the image edges (§5 tests) — total on any input, never NaN out. */
export function clampPan(state: ZoomState, fit: Size, frame: Size): ZoomState {
  const bounds = panBounds(fit, frame, state.scale);
  return {
    scale: state.scale,
    tx: Math.min(Math.max(state.tx, -bounds.x), bounds.x),
    ty: Math.min(Math.max(state.ty, -bounds.y), bounds.y),
  };
}

/** Translate by a delta (drag, arrow keys), staying inside the pan bounds. */
export function panBy(state: ZoomState, dx: number, dy: number, fit: Size, frame: Size): ZoomState {
  return clampPan({ scale: state.scale, tx: state.tx + dx, ty: state.ty + dy }, fit, frame);
}

/**
 * Rescale keeping `point` (cursor, tap) over the same image detail: the image-space point
 * under the frame point is `(point − t) / s`; solving for the new translation that keeps it
 * there gives `t' = point − imagePoint · s'`. Then clamp — near an edge the detail may shift
 * as far as the edge allows, which is the correct, honest behaviour.
 */
export function zoomAtPoint(
  state: ZoomState,
  nextScale: number,
  point: Point,
  fit: Size,
  frame: Size,
  maxScale: number,
): ZoomState {
  const scale = clampScale(nextScale, maxScale);
  if (state.scale <= 0) return clampPan({ scale, tx: 0, ty: 0 }, fit, frame);
  const imageX = (point.x - state.tx) / state.scale;
  const imageY = (point.y - state.ty) / state.scale;
  return clampPan(
    { scale, tx: point.x - imageX * scale, ty: point.y - imageY * scale },
    fit,
    frame,
  );
}

/**
 * §2.2: double-tap toggles fit ↔ 2× at the tapped point — "2×" in the vocabulary the phase
 * defines, i.e. `data-zoom-scale = 2` (twice the image's rendered PDP size), not twice the
 * lightbox fit. Zoomed in at all → back to fit; at fit → the 2× rung, clamped to the honest
 * ceiling.
 */
export function doubleTapTarget(
  scale: number,
  fitWidth: number,
  pdpImageWidth: number,
  maxScale: number,
): number {
  if (!isAtFit(scale)) return 1;
  if (fitWidth <= 0 || pdpImageWidth <= 0) return 1;
  return clampScale((2 * pdpImageWidth) / fitWidth, maxScale);
}

/**
 * The §2.2 definition, verbatim: lightbox CSS px ÷ PDP-frame CSS px, as a plain decimal
 * (two places — enough to read "3", never a float tail like 2.9999999999999996).
 */
export function dataZoomScale(fitWidth: number, scale: number, pdpImageWidth: number): number {
  if (pdpImageWidth <= 0) return 0;
  return Math.round(((fitWidth * scale) / pdpImageWidth) * 100) / 100;
}
