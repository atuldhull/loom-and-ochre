'use client';

import { ImageFrame } from '@repo/ui';
import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import { GALLERY_BASE_WIDTH, type GallerySlideView } from '../../../../../../lib/gallery-view';
import {
  ARROW_PAN_FRACTION,
  clampPan,
  clampScale,
  containedSize,
  dataZoomScale,
  doubleTapTarget,
  FIT_STATE,
  isAtFit,
  maxScaleFor,
  panBy,
  type Point,
  type Size,
  stepScale,
  zoomAtPoint,
  type ZoomState,
} from './zoom-engine';

/**
 * ZoomLightbox — the PDP's true-pixel zoom (phase 08c §2.2). A native `<dialog>` +
 * `showModal()`: top layer, inert background, focus containment and Esc come from the
 * platform, not a library (§3: no lightbox library, no zoom/pan package, ever).
 *
 * The zoom asset is FETCHED ON INTENT ONLY (§18.3.1): nothing here renders until the user
 * opens the dialog, and the w_3000 derivative is requested exactly once, by the one `<img>`
 * below with `fetchpriority="high"` — while it loads, the already-cached gallery derivative
 * holds the frame, upscaled, behind a 1px hairline progress line. Never a spinner.
 *
 * Degraded honestly (§2.4): no zoom asset — a NORMAL state for five of the eight roles — or
 * a zoom that fails to load walks down the ladder (zoom → largest gallery derivative → the
 * gallery base) with the one quiet line underneath. The host being dead entirely still
 * opens, still traps focus, still closes: the linen block with the alt text inside, never an
 * error dialog, never a broken-image icon.
 *
 * Interaction contract (§2.2 — every pointer path has a non-drag alternative, WCAG 2.5.7):
 *  - Zoom: `+`/`−` buttons (≥44px) · the `+`/`-`/`=` keys · the wheel (at the cursor) ·
 *    double-tap (fit ↔ 2× at the tapped point) · native pinch (`touch-action: pinch-zoom` —
 *    never disabled, NN-06).
 *  - Pan: arrow keys (10% of the frame per press, once zoomed) · pointer drag.
 *  - Prev/next: buttons (≥44px) · Left/Right at fit · horizontal swipe at fit.
 *  - Close: `×` (≥44px) · Esc · backdrop click/tap · swipe-down at fit.
 */

const HONEST_LINE = 'This is the largest version I have right now.';

/** Where the trigger sat on the PDP — `data-zoom-scale`'s denominator comes from this box. */
export type LightboxOpenContext = {
  readonly index: number;
  /** The PDP gallery frame's CSS-pixel box, measured at open time. */
  readonly frame: Size;
};

const CENTRE: Point = { x: 0, y: 0 };

/** Two ups within this window and radius are a double-tap (double-click included). */
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_RADIUS = 24;

/** Below this travel a gesture is a tap; above it, a drag/swipe. */
const TAP_SLOP = 8;

/** §2.2 swipe thresholds: down dismisses, horizontal changes image — both only from fit. */
const SWIPE_DOWN_DISTANCE = 64;
const SWIPE_HORIZONTAL_DISTANCE = 48;

type Target = { readonly src: string; readonly width: number };

type Gesture = {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  lastX: number;
  lastY: number;
  readonly startScale: number;
};

/** The §2.4 ladder: the dedicated zoom asset first, then the largest gallery derivative. */
function targetLadder(slide: GallerySlideView): readonly Target[] {
  const full: Target = { src: slide.fullSrc, width: slide.fullSourceWidth };
  if (slide.zoomSrc === null) return [full];
  return [{ src: slide.zoomSrc, width: slide.zoomSourceWidth ?? slide.fullSourceWidth }, full];
}

export function ZoomLightbox({
  slides,
  productTitle,
  openContext,
  onClose,
}: {
  readonly slides: readonly GallerySlideView[];
  readonly productTitle: string;
  readonly openContext: LightboxOpenContext;
  readonly onClose: () => void;
}) {
  const count = slides.length;
  const many = count > 1;

  const [index, setIndex] = useState(() =>
    Math.min(Math.max(openContext.index, 0), Math.max(count - 1, 0)),
  );
  const [zoom, setZoom] = useState<ZoomState>(FIT_STATE);
  const [stageSize, setStageSize] = useState<Size | null>(null);
  /** Which rung of the §2.4 ladder the target `<img>` is on (past the end = exhausted). */
  const [rung, setRung] = useState(0);
  /** The current rung has actually painted — retire the placeholder underneath it. */
  const [upgraded, setUpgraded] = useState(false);
  /** The base gallery derivative failed too (a dead host) — render the linen block. */
  const [baseBroken, setBaseBroken] = useState(false);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const activePointersRef = useRef(new Set<number>());
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);

  const slide = slides[index];
  if (slide === undefined) {
    // Unreachable: the server component throws on zero media and the index is clamped.
    throw new Error('ZoomLightbox rendered with no slide.');
  }

  const ladder = targetLadder(slide);
  const target = ladder[rung] ?? null;
  /** The ladder settled: the best derivative painted, or every rung failed. */
  const settled = upgraded || target === null;

  /* ------------------------------------------------------------------------------------ */
  /* Geometry — all in CSS pixels (§2.2).                                                   */
  /* ------------------------------------------------------------------------------------ */

  const imageMeta: Size = { width: slide.width, height: slide.height };
  const fit = stageSize === null ? null : containedSize(stageSize, imageMeta);
  /** The §2.2 denominator: what THIS image occupies in the PDP's gallery frame behind us. */
  const pdpImageWidth = Math.max(1, containedSize(openContext.frame, imageMeta).width);
  /**
   * The honest magnification ceiling: the largest derivative currently on (or headed for)
   * the screen — w_3000 for the zoom asset, w_2048 for the §2.4 fallback, the w_1080 base
   * when every rung failed. `data-zoom-scale` reports whatever this honestly allows.
   */
  const maxSourceWidth = target?.width ?? Math.min(GALLERY_BASE_WIDTH, slide.width);
  const maxScale = fit === null ? 1 : maxScaleFor(fit, maxSourceWidth);
  const zoomAttr = fit === null ? 0 : dataZoomScale(fit.width, zoom.scale, pdpImageWidth);

  /** The handlers below live outside React's render loop — they read the latest via a ref. */
  const latestRef = useRef({ zoom, fit, stageSize, maxScale, pdpImageWidth });
  latestRef.current = { zoom, fit, stageSize, maxScale, pdpImageWidth };

  /* ------------------------------------------------------------------------------------ */
  /* Open, measure, resize.                                                                 */
  /* ------------------------------------------------------------------------------------ */

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (!dialog.open) dialog.showModal();
    // §2.2: focus moves to the close button on open (showModal would pick it as the first
    // focusable anyway; being explicit keeps that true if the DOM order ever changes).
    closeRef.current?.focus();

    const measure = () => {
      const stage = stageRef.current;
      if (stage === null) return;
      setStageSize({ width: stage.clientWidth, height: stage.clientHeight });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
    };
  }, []);

  // Geometry moved under the current zoom (a resize, a smaller ceiling after a rung fell):
  // re-clamp scale and pan so the image never detaches from the frame edges.
  useEffect(() => {
    const { fit: currentFit, stageSize: frame, maxScale: ceiling } = latestRef.current;
    if (currentFit === null || frame === null) return;
    setZoom((state) => {
      const next = clampPan(
        { scale: clampScale(state.scale, ceiling), tx: state.tx, ty: state.ty },
        currentFit,
        frame,
      );
      return next.scale === state.scale && next.tx === state.tx && next.ty === state.ty
        ? state
        : next;
    });
  }, [stageSize, rung, index]);

  /* ------------------------------------------------------------------------------------ */
  /* Zoom, pan, navigate.                                                                   */
  /* ------------------------------------------------------------------------------------ */

  const zoomStep = useCallback((direction: 1 | -1, point: Point) => {
    const { zoom: state, fit: fitBox, stageSize: frame, maxScale: ceiling } = latestRef.current;
    if (fitBox === null || frame === null) return;
    const next = stepScale(state.scale, direction, ceiling);
    setZoom(zoomAtPoint(state, next, point, fitBox, frame, ceiling));
  }, []);

  const doubleTap = useCallback((point: Point) => {
    const {
      zoom: state,
      fit: fitBox,
      stageSize: frame,
      maxScale: ceiling,
      pdpImageWidth: pdpWidth,
    } = latestRef.current;
    if (fitBox === null || frame === null) return;
    const targetScale = doubleTapTarget(state.scale, fitBox.width, pdpWidth, ceiling);
    setZoom(zoomAtPoint(state, targetScale, point, fitBox, frame, ceiling));
  }, []);

  const goTo = useCallback(
    (direction: 1 | -1) => {
      // Wrap-around: prev/next never dead-ends, and no button ever disables under focus
      // (a disabled focused control would drop focus out of the trap).
      setIndex((current) => (current + direction + count) % count);
      setZoom(FIT_STATE);
      setRung(0);
      setUpgraded(false);
      setBaseBroken(false);
    },
    [count],
  );

  const closeDialog = useCallback(() => {
    dialogRef.current?.close();
  }, []);

  // React registers wheel listeners passively; zooming must preventDefault (the wheel would
  // otherwise scroll-chain), so the listener is attached by hand, non-passive.
  useEffect(() => {
    const stage = stageRef.current;
    if (stage === null) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      zoomStep(event.deltaY < 0 ? 1 : -1, {
        x: event.clientX - rect.left - rect.width / 2,
        y: event.clientY - rect.top - rect.height / 2,
      });
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      stage.removeEventListener('wheel', onWheel);
    };
  }, [zoomStep]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDialogElement>) => {
      const { zoom: state, fit: fitBox, stageSize: frame } = latestRef.current;
      if (fitBox === null || frame === null) return;
      const stepX = frame.width * ARROW_PAN_FRACTION;
      const stepY = frame.height * ARROW_PAN_FRACTION;
      const pan = (dx: number, dy: number) => {
        setZoom(panBy(state, dx, dy, fitBox, frame));
      };

      switch (event.key) {
        case '+':
        case '=':
          event.preventDefault();
          zoomStep(1, CENTRE);
          break;
        case '-':
          event.preventDefault();
          zoomStep(-1, CENTRE);
          break;
        // §2.2: at fit Left/Right are prev/next; once zoomed, all four arrows pan (pressing
        // toward a direction reveals that side — the image translates the opposite way).
        case 'ArrowLeft':
          event.preventDefault();
          if (isAtFit(state.scale)) {
            if (many) goTo(-1);
          } else pan(stepX, 0);
          break;
        case 'ArrowRight':
          event.preventDefault();
          if (isAtFit(state.scale)) {
            if (many) goTo(1);
          } else pan(-stepX, 0);
          break;
        case 'ArrowUp':
          if (!isAtFit(state.scale)) {
            event.preventDefault();
            pan(0, stepY);
          }
          break;
        case 'ArrowDown':
          if (!isAtFit(state.scale)) {
            event.preventDefault();
            pan(0, -stepY);
          }
          break;
        default:
          break;
      }
    },
    [goTo, many, zoomStep],
  );

  /* ------------------------------------------------------------------------------------ */
  /* Pointers: drag-pan, tap, double-tap, swipe. Two fingers are the BROWSER's — the stage   */
  /* is `touch-action: pinch-zoom` (NN-06), so native pinch fires pointercancel and we get   */
  /* out of the way.                                                                        */
  /* ------------------------------------------------------------------------------------ */

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (activePointersRef.current.size > 0) {
      // A second finger: abandon the single-pointer gesture; the pinch is native.
      gestureRef.current = null;
      activePointersRef.current.add(event.pointerId);
      return;
    }
    activePointersRef.current.add(event.pointerId);
    gestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      startScale: latestRef.current.zoom.scale,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events (tests) have no active pointer to capture — the drag still
      // works through bubbling; capture is only insurance against leaving the stage mid-drag.
    }
  }, []);

  const onPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (gesture === null || gesture.pointerId !== event.pointerId) return;
    const dx = event.clientX - gesture.lastX;
    const dy = event.clientY - gesture.lastY;
    gesture.lastX = event.clientX;
    gesture.lastY = event.clientY;
    const { zoom: state, fit: fitBox, stageSize: frame } = latestRef.current;
    if (fitBox === null || frame === null) return;
    // At fit the pan bounds are zero, so this is a no-op there — the movement is judged as a
    // swipe on pointer-up instead.
    setZoom(panBy(state, dx, dy, fitBox, frame));
  }, []);

  const endGesture = useCallback((pointerId: number): Gesture | null => {
    activePointersRef.current.delete(pointerId);
    const gesture = gestureRef.current;
    if (gesture === null || gesture.pointerId !== pointerId) return null;
    gestureRef.current = null;
    return gesture;
  }, []);

  const onPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const gesture = endGesture(event.pointerId);
      if (gesture === null) return;
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;

      if (Math.hypot(dx, dy) <= TAP_SLOP) {
        const last = lastTapRef.current;
        const now = event.timeStamp;
        if (
          last !== null &&
          now - last.time < DOUBLE_TAP_MS &&
          Math.hypot(event.clientX - last.x, event.clientY - last.y) < DOUBLE_TAP_RADIUS
        ) {
          // §2.2: double-tap (and double-click) toggles fit ↔ 2× at the tapped point.
          lastTapRef.current = null;
          const stage = stageRef.current;
          if (stage !== null) {
            const rect = stage.getBoundingClientRect();
            doubleTap({
              x: event.clientX - rect.left - rect.width / 2,
              y: event.clientY - rect.top - rect.height / 2,
            });
          }
          return;
        }
        lastTapRef.current = { time: now, x: event.clientX, y: event.clientY };
        // A single tap on the stage itself — beside the image — is a backdrop click (§2.2).
        if (event.target === stageRef.current) closeDialog();
        return;
      }

      // Swipes are read only from fit: once zoomed, a drag IS the pan (§2.2's drag path).
      if (isAtFit(gesture.startScale)) {
        if (dy > SWIPE_DOWN_DISTANCE && Math.abs(dy) > Math.abs(dx)) {
          closeDialog();
          return;
        }
        if (Math.abs(dx) > SWIPE_HORIZONTAL_DISTANCE && Math.abs(dx) > Math.abs(dy) && many) {
          goTo(dx < 0 ? 1 : -1);
        }
      }
    },
    [closeDialog, doubleTap, endGesture, goTo, many],
  );

  const onPointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      endGesture(event.pointerId);
    },
    [endGesture],
  );

  /* ------------------------------------------------------------------------------------ */
  /* What the frame shows.                                                                  */
  /* ------------------------------------------------------------------------------------ */

  // Every rung failed AND the base failed: the §2.4 dead-host state — the linen block.
  const broken = baseBroken && target === null;
  const zoomLoaded = upgraded && target !== null && target.src === slide.zoomSrc;
  // §2.4, honest and never an error dialog: the line renders whenever what is on screen is
  // NOT the dedicated zoom asset — missing (a normal state), failed, or everything dead.
  const showHonestLine = slide.zoomSrc === null || (settled && !zoomLoaded);

  const displayWidth = fit === null ? null : fit.width * zoom.scale;

  return (
    <dialog
      ref={dialogRef}
      className="ui-lightbox"
      aria-label={`${productTitle} at full size`}
      onClose={onClose}
      onKeyDown={onKeyDown}
    >
      <div className="ui-lightbox__bar">
        {/* §7.2.6: the counter is not optional inside the dialog either — same aria-live
            rule as the PDP gallery; it follows prev/next. */}
        {many && (
          <p className="ui-lightbox__counter text-micro" aria-live="polite">
            {index + 1} / {count}
          </p>
        )}
        <button
          ref={closeRef}
          type="button"
          className="ui-lightbox__button focus-on-image"
          aria-label="Close full-size view"
          onClick={closeDialog}
        >
          {'×'}
        </button>
      </div>
      {/* The stage is pointer-driven but never pointer-ONLY: every gesture here has a
          keyboard/button twin (WCAG 2.5.7) — the handlers above are the proof. */}
      <div
        ref={stageRef}
        className="ui-lightbox__stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        {broken ? (
          // §2.4 / canon §13.9 + 15e: the designed motif in a linen block — no broken-image
          // icon, no alt text painted into the layout, no error dialog; the lightbox still
          // opens, traps focus and closes.
          <ImageFrame
            source={null}
            seed={slide.id}
            ratio={`${String(slide.width)} / ${String(slide.height)}`}
            frameClassName="ui-lightbox__fallback"
          />
        ) : (
          displayWidth !== null && (
            <div
              key={slide.id}
              className="ui-lightbox__panner"
              // Geometry is DATA (the Media row's aspect at the current zoom), not styling —
              // the same sanctioned inline-style category as the gallery's dominantHex.
              style={{
                width: `${String(displayWidth)}px`,
                aspectRatio: `${String(slide.width)} / ${String(slide.height)}`,
                transform: `translate3d(${String(zoom.tx)}px, ${String(zoom.ty)}px, 0)`,
              }}
            >
              {/* §2.2 while the big derivative loads: the CURRENT gallery derivative holds
                  the frame, upscaled — decorative here, the real alt rides the target img. */}
              {!upgraded && !baseBroken && (
                <ImageFrame
                  source={{
                    src: slide.src,
                    alt: '',
                    width: slide.width,
                    height: slide.height,
                  }}
                  decorative
                  seed={slide.id}
                  frameClassName="ui-lightbox__frame ui-lightbox__frame--placeholder"
                  imageClassName="ui-lightbox__image"
                  draggable={false}
                  onError={() => {
                    setBaseBroken(true);
                  }}
                />
              )}
              {target !== null ? (
                // THE image: the zoom derivative (or its §2.4 fallback), requested exactly
                // once, on intent, with priority — the user is waiting (AC 1).
                // `motif="none"`: this frame is STACKED over the placeholder frame above, and
                // an opaque motif here would hide the image holding the box (15e).
                <ImageFrame
                  source={{
                    src: target.src,
                    alt: slide.alt,
                    width: slide.width,
                    height: slide.height,
                  }}
                  seed={slide.id}
                  motif="none"
                  frameClassName="ui-lightbox__frame"
                  imageClassName="ui-lightbox__image"
                  fetchPriority="high"
                  draggable={false}
                  dataAttributes={{ 'data-zoom-scale': String(zoomAttr) }}
                  // Hidden until painted so a failing rung can never flash a broken icon.
                  imageStyle={upgraded ? undefined : { visibility: 'hidden' }}
                  onLoad={() => {
                    setUpgraded(true);
                  }}
                  onError={() => {
                    setUpgraded(false);
                    setRung((current) => current + 1);
                  }}
                />
              ) : (
                // Every rung failed: the gallery base IS the image now (§2.4's "largest
                // available"), and data-zoom-scale reports the honest lower ceiling.
                <ImageFrame
                  source={{
                    src: slide.src,
                    alt: slide.alt,
                    width: slide.width,
                    height: slide.height,
                  }}
                  seed={slide.id}
                  frameClassName="ui-lightbox__frame"
                  imageClassName="ui-lightbox__image"
                  draggable={false}
                  dataAttributes={{ 'data-zoom-scale': String(zoomAttr) }}
                  onError={() => {
                    setBaseBroken(true);
                  }}
                />
              )}
            </div>
          )
        )}
        {/* §2.2: a 1px line.hairline progress line while the zoom derivative is in flight —
            no spinner, and it deliberately does not animate (reduced-motion safe). */}
        {!settled && <span className="ui-lightbox__progress" aria-hidden="true" />}
      </div>
      <div className="ui-lightbox__controls">
        {many && (
          <button
            type="button"
            className="ui-lightbox__button focus-on-image"
            aria-label="Previous image"
            onClick={() => {
              goTo(-1);
            }}
          >
            {'‹'}
          </button>
        )}
        <button
          type="button"
          className="ui-lightbox__button focus-on-image"
          aria-label="Zoom out"
          onClick={() => {
            zoomStep(-1, CENTRE);
          }}
        >
          {'−'}
        </button>
        <button
          type="button"
          className="ui-lightbox__button focus-on-image"
          aria-label="Zoom in"
          onClick={() => {
            zoomStep(1, CENTRE);
          }}
        >
          +
        </button>
        {many && (
          <button
            type="button"
            className="ui-lightbox__button focus-on-image"
            aria-label="Next image"
            onClick={() => {
              goTo(1);
            }}
          >
            {'›'}
          </button>
        )}
      </div>
      {/* §2.4's one quiet line — role="status" announces politely; never an error dialog. */}
      <p className="ui-lightbox__note text-body-s" role="status">
        {showHonestLine ? HONEST_LINE : ''}
      </p>
    </dialog>
  );
}
