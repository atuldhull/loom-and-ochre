'use client';

import { aspectClass, ImageFrame } from '@repo/ui';
import dynamic from 'next/dynamic';
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';

import type { GallerySlideView, GalleryView } from '../../../../../../lib/gallery-view';
import type { LightboxOpenContext } from './zoom-lightbox';

/**
 * 8c §2.3: the lightbox chunk loads on FIRST OPEN, not on page load — it still counts
 * against PERF-002's 25 KB gallery budget, but it stays out of the initial route JS.
 * `ssr: false` is honest too: a dialog that only ever opens from a click has no server HTML.
 */
const ZoomLightbox = dynamic(
  () => import('./zoom-lightbox').then((module_) => module_.ZoomLightbox),
  { ssr: false },
);

/**
 * GalleryClient — the PDP gallery's ONE client island (phase 08b §2.2; PERF-002: ≤ 25 KB
 * compressed). All slides are server-rendered in the initial HTML in role order, in a single
 * track — mobile (scroll-snap swipe + dots) and desktop (filmstrip + cross-fade) are the same
 * markup under different CSS. No carousel library, no auto-advance, ever (canon §9.4).
 *
 * The lightbox (8c §2.1): every slide's frame is a `<button>` named "Open {title} at full
 * size, image n of m" — click, Enter and Space open the zoom lightbox on that image, and
 * focus RETURNS to that button on close (AC 3). Only the active slide's button is tabbable
 * (the same roving pattern as the dots and thumbs); Left/Right still move between images.
 *
 * Interaction contract:
 *  - Mobile (< lg): native CSS scroll-snap swiping; the dots are real buttons (the
 *    single-pointer alternative WCAG 2.5.7 requires), ≥ 24×24 px targets (2.5.8).
 *  - Desktop (≥ lg): the filmstrip thumbnails are real buttons; click or arrow keys change
 *    the main image with a 180 ms cross-fade (CSS `motion.base` — instant under
 *    `prefers-reduced-motion`), never a slide (§7.2.4).
 *  - The counter ("3 / 8") is always visible on a solid plaque and announces politely.
 *
 * Degraded states (§2.3, canon §13.9): a failed image becomes a `surface.sunken` block in the
 * exact aspect box with the alt text inside — no broken-image icon, no layout shift. When
 * images fail and NONE has loaded (the host is unreachable), one quiet line renders in a slot
 * whose space is reserved from first paint, so its arrival shifts nothing.
 */

type SlideStatus = 'loaded' | 'broken';

const DEGRADED_LINE =
  'The photographs aren’t loading right now. Everything else works — and I’ll have them back shortly.';

/**
 * The capture list the ROOT LAYOUT's listener fills (phase 15e §2.1.2). Error events do not
 * bubble and React only hears the ones fired after hydration, but a dead media host fails an
 * image in milliseconds — so the listener is installed during document parse, once, for the
 * whole site, and the mount scan below reads its list back. There is one mechanism, not two.
 */
function preHydrationErrors(): readonly string[] {
  return (window as unknown as { __loMediaErrors?: string[] }).__loMediaErrors ?? [];
}

/** Arrow-key targets shared by the filmstrip and the dots (§7.2.4: Up/Down AND Left/Right). */
function arrowTarget(key: string, current: number, last: number): number | null {
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowUp':
      return Math.max(current - 1, 0);
    case 'ArrowRight':
    case 'ArrowDown':
      return Math.min(current + 1, last);
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
}

export function GalleryClient({
  view,
  heroSizes,
  lazySizes,
  thumbSizes,
  sold = false,
}: {
  readonly view: GalleryView;
  readonly heroSizes: string;
  readonly lazySizes: string;
  readonly thumbSizes: string;
  /** SOLD_ARCHIVED (phase 9b): the 40% ink scrim over the HERO slide — canon §5.2's quiet
      overlay, never a stamp. `pointer-events: none`, so the lightbox trigger under it keeps
      working: the sold state removes nothing except add-to-cart (§11.7.1). */
  readonly sold?: boolean;
}) {
  const { slides, productTitle } = view;
  const count = slides.length;
  const last = count - 1;
  // §2.2 "Only one image": no filmstrip, no counter, no dots — the page still renders.
  const many = count > 1;

  const [active, setActive] = useState(0);
  // Keys are `slide:{id}` and `thumb:{id}` — one record, one mount scan, and the thumbnail's
  // broken state (hide it, no icon) never confuses the slide's (render the alt-text block).
  const [status, setStatus] = useState<Readonly<Record<string, SlideStatus>>>({});

  // 8c: which image the lightbox is open on (null = closed) plus the PDP frame box measured
  // at open time — `data-zoom-scale`'s §2.2 denominator. The index doubles as the trigger to
  // return focus to on close (AC 3).
  const [lightbox, setLightbox] = useState<LightboxOpenContext | null>(null);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const imagesRef = useRef(new Map<string, HTMLImageElement>());
  const thumbsRef = useRef(new Map<number, HTMLButtonElement>());
  const dotsRef = useRef(new Map<number, HTMLButtonElement>());
  const slideBoxesRef = useRef(new Map<number, HTMLDivElement>());
  const openButtonsRef = useRef(new Map<number, HTMLButtonElement>());
  const scrollFrameRef = useRef<number | null>(null);

  const mark = useCallback((key: string, next: SlideStatus) => {
    setStatus((previous) => (previous[key] === next ? previous : { ...previous, [key]: next }));
  }, []);

  /** Keeps `imagesRef` current for the mount scan; keyed like `status`. */
  const imageRef = useCallback((key: string) => {
    return (element: HTMLImageElement | null) => {
      if (element === null) imagesRef.current.delete(key);
      else imagesRef.current.set(key, element);
    };
  }, []);

  // A 404 is fast: images can settle BEFORE hydration and React never replays their events —
  // so read the DOM truth once on mount, then let onLoad/onError keep it current.
  //
  // The trap (proven in a live probe): a DEFERRED lazy image reports `complete === true,
  // naturalWidth === 0` in Chromium — byte-identical to a broken image. So "broken" may only
  // be inferred at mount for the EAGER hero (never deferred); every lazy image gets its
  // fetch around hydration and its real onLoad/onError lands on the React handler.
  const heroKey = slides[0] === undefined ? null : `slide:${slides[0].id}`;
  useEffect(() => {
    const failed = preHydrationErrors();
    for (const [key, image] of imagesRef.current) {
      if (image.complete && image.naturalWidth > 0) mark(key, 'loaded');
      else if (image.currentSrc !== '' && failed.includes(image.currentSrc)) {
        mark(key, 'broken');
      } else if (key === heroKey && image.complete && image.currentSrc !== '') {
        // The eager hero is never deferred: complete-with-no-pixels means it failed.
        mark(key, 'broken');
      }
    }
  }, [heroKey, mark]);

  const isDesktop = () => window.matchMedia('(min-width: 1024px)').matches;
  const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const goTo = useCallback(
    (index: number): number => {
      const next = Math.min(Math.max(index, 0), last);
      setActive(next);
      const track = trackRef.current;
      // Desktop changes the main image by CSS cross-fade; mobile scrolls the snap track.
      if (track !== null && !isDesktop()) {
        track.scrollTo({
          left: next * track.clientWidth,
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        });
      }
      return next;
    },
    [last],
  );

  // Swiping is the platform's (§15.7) — this only keeps the counter and dots honest.
  const onTrackScroll = useCallback(() => {
    if (scrollFrameRef.current !== null) return;
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null;
      const track = trackRef.current;
      if (track === null || track.clientWidth === 0 || isDesktop()) return;
      const index = Math.min(Math.max(Math.round(track.scrollLeft / track.clientWidth), 0), last);
      setActive(index);
    });
  }, [last]);

  const onThumbKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      const target = arrowTarget(event.key, active, last);
      if (target === null) return;
      event.preventDefault();
      thumbsRef.current.get(goTo(target))?.focus();
    },
    [active, goTo, last],
  );

  const onDotKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      const target = arrowTarget(event.key, active, last);
      if (target === null) return;
      event.preventDefault();
      dotsRef.current.get(goTo(target))?.focus();
    },
    [active, goTo, last],
  );

  const openLightbox = useCallback((index: number) => {
    const box = slideBoxesRef.current.get(index);
    // The PDP frame's CSS-pixel box — measured from the DOM truth, not recomputed from CSS.
    const frame =
      box === undefined
        ? { width: 1, height: 1 }
        : { width: box.clientWidth, height: box.clientHeight };
    setLightbox({ index, frame });
  }, []);

  const closeLightbox = () => {
    // AC 3: focus returns to the element that opened the dialog. This runs from the dialog's
    // `close` event, so the top layer is already gone and the button can take focus now.
    if (lightbox !== null) openButtonsRef.current.get(lightbox.index)?.focus();
    setLightbox(null);
  };

  const slideStatuses = slides.map((slide) => status[`slide:${slide.id}`]);
  // The whole-gallery degraded line only when something failed and NOTHING has painted —
  // a single bad derivative degrades one slide quietly, not the page (§2.3).
  const degraded = slideStatuses.includes('broken') && !slideStatuses.includes('loaded');

  const renderSlide = (slide: GallerySlideView, index: number) => {
    const isHero = index === 0;
    const slideStatus = status[`slide:${slide.id}`];
    const sizes = isHero ? heroSizes : lazySizes;
    // §18.3.7/§18.3.8: the HERO is the LCP element — fetchpriority="high", sync decode,
    // NEVER lazy. Every other slide is lazy + low priority + async decode.
    const imgPriorityProps = isHero
      ? ({ fetchPriority: 'high', decoding: 'sync' } as const)
      : ({ loading: 'lazy', fetchPriority: 'low', decoding: 'async' } as const);

    return (
      <div
        key={slide.id}
        ref={(element) => {
          if (element === null) slideBoxesRef.current.delete(index);
          else slideBoxesRef.current.set(index, element);
        }}
        className="ui-gallery__slide"
        role="group"
        aria-roledescription="image"
        aria-label={`Image ${String(index + 1)} of ${String(count)}: ${slide.alt}`}
        data-gallery-slide=""
        data-role={slide.role}
        data-active={index === active || undefined}
        // The flat dominantHex block fills the box until the image paints (8a's LQIP
        // resolution): zero bytes, zero requests, no spinner, no shift. Once painted (or
        // failed) the box falls back to the `surface.sunken` letterbox (§18.3.6). The hex is
        // DATA from the Media row, not a styled component colour (06c's recorded decision).
        style={
          slide.dominantHex !== null && slideStatus === undefined
            ? { backgroundColor: slide.dominantHex }
            : undefined
        }
      >
        {/* 8c §2.1: the frame IS the trigger — a real button (Enter and Space for free) that
            opens the lightbox on this image, even when the image itself is broken (§2.4: the
            lightbox must still open with the host dead). Roving tabindex like the thumbs. */}
        <button
          type="button"
          ref={(element) => {
            if (element === null) openButtonsRef.current.delete(index);
            else openButtonsRef.current.set(index, element);
          }}
          className="ui-gallery__open focus-on-image"
          aria-label={`Open ${productTitle} at full size, image ${String(index + 1)} of ${String(count)}`}
          aria-haspopup="dialog"
          tabIndex={index === active ? 0 : -1}
          onClick={() => {
            openLightbox(index);
          }}
        >
          {/* Phase 15e: the ONE image component. A broken slide passes `source={null}`, so the
              image element is REMOVED and the designed motif is the slide — no broken-image
              icon, no alt text painted into the box (the alt stays on the real image path),
              no layout shift, and the lightbox trigger under it still works.
              §18.3.3: AVIF then WebP then JPEG, explicit — the picture element negotiates,
              never f_auto. A video still has no negotiated derivatives: one JPEG frame. */}
          <ImageFrame
            source={
              slideStatus === 'broken'
                ? null
                : {
                    src: slide.src,
                    srcSet: slide.isVideoStill ? null : slide.jpegSrcSet,
                    sizes,
                    alt: slide.alt,
                    width: slide.width,
                    height: slide.height,
                  }
            }
            sources={
              slide.isVideoStill
                ? []
                : [
                    { type: 'image/avif', srcSet: slide.avifSrcSet ?? '', sizes },
                    { type: 'image/webp', srcSet: slide.webpSrcSet ?? '', sizes },
                  ].filter((entry) => entry.srcSet !== '')
            }
            seed={slide.id}
            frameClassName="ui-gallery__frame"
            imageClassName="ui-gallery__image"
            imageRef={imageRef(`slide:${slide.id}`)}
            {...imgPriorityProps}
            onLoad={() => {
              mark(`slide:${slide.id}`, 'loaded');
            }}
            onError={() => {
              mark(`slide:${slide.id}`, 'broken');
            }}
          />
        </button>
        {/* The Sold treatment (canon §5.2): a quiet scrim on the HERO only. aria-hidden — the
            words live in the buy box's badge and line; colour is never the only cue. */}
        {sold && isHero && (
          <span aria-hidden="true" className="ui-gallery__sold-scrim" data-testid="sold-scrim" />
        )}
      </div>
    );
  };

  // The stage takes the HERO photograph's own shape on desktop (clamped between 4:5 tall and 2:1
  // wide), so a landscape painting is not letterboxed inside a square and a tall one is not lost.
  // (A class, not an inline style: the CSP drops inline style attributes.)
  const heroSlide = slides[0];
  const stageClass =
    heroSlide === undefined ? 'ui-ar-20' : aspectClass(heroSlide.width, heroSlide.height, 0.8, 2);

  return (
    <section
      className={`ui-gallery ${stageClass}`}
      role="group"
      aria-roledescription="image gallery"
      aria-label={`Photographs of ${productTitle}`}
    >
      {many && (
        <div
          className="ui-gallery__strip"
          // FR-PDP-004 territory: up to 12 shots. ≤ 8 are all visible without scrolling;
          // 9–12 scroll within the strip behind a visible cue — never hidden images (§7.2.4).
          data-overflow={count > 8 || undefined}
        >
          {slides.map((slide, index) => (
            <button
              key={slide.id}
              ref={(element) => {
                if (element === null) thumbsRef.current.delete(index);
                else thumbsRef.current.set(index, element);
              }}
              type="button"
              className="ui-gallery__thumb"
              data-active={index === active || undefined}
              tabIndex={index === active ? 0 : -1}
              aria-label={`Show image ${String(index + 1)} of ${String(count)}`}
              aria-current={index === active ? 'true' : undefined}
              onClick={() => {
                goTo(index);
              }}
              onKeyDown={onThumbKeyDown}
            >
              {/* §16.6.1 branch 3: the button's label carries the action, so the thumbnail
                  photo is decorative here — alt="" AND role="presentation", both. A broken
                  thumbnail drops to the same motif every other slot shows: no icon, ever. */}
              <ImageFrame
                source={
                  status[`thumb:${slide.id}`] === 'broken'
                    ? null
                    : {
                        src: slide.thumbSrc,
                        srcSet: slide.thumbSrcSet,
                        sizes: thumbSizes,
                        alt: '',
                        width: slide.width,
                        height: slide.height,
                      }
                }
                decorative
                seed={slide.id}
                ratio="1 / 1"
                frameClassName="ui-gallery__thumb-frame"
                imageRef={imageRef(`thumb:${slide.id}`)}
                loading="lazy"
                fetchPriority="low"
                decoding="async"
                onError={() => {
                  mark(`thumb:${slide.id}`, 'broken');
                }}
              />
            </button>
          ))}
        </div>
      )}
      <div className="ui-gallery__stage">
        {/* The track is a scrollable region below lg, so it must itself be focusable — axe
            `scrollable-region-focusable` (serious) fails it otherwise; jsx-a11y cannot know
            an element is scrollable, so the two rules are excepted HERE only, deliberately.
            Once focused, Left/Right move between images on every breakpoint (§7.2.4's
            keyboard path without the 8c button). */}
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions --
            keyboard support for the scrollable snap track (WCAG 2.1.1); see above. */}
        <div
          className="ui-gallery__track"
          ref={trackRef}
          onScroll={onTrackScroll}
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- see block comment
          tabIndex={0}
          role="group"
          aria-label={`Photographs of ${productTitle}`}
          onKeyDown={(event) => {
            const target = arrowTarget(event.key, active, last);
            if (target === null) return;
            event.preventDefault();
            goTo(target);
          }}
        >
          {slides.map(renderSlide)}
        </div>
        {many && (
          // §15.7: the count is not optional and is never replaced by the dots alone — a
          // solid `surface.page` plaque so it stays legible over a pale photograph.
          <p className="ui-gallery__counter text-micro" aria-live="polite">
            {active + 1} / {count}
          </p>
        )}
      </div>
      {many && (
        <div className="ui-gallery__dots">
          {slides.map((slide, index) => (
            <button
              key={slide.id}
              ref={(element) => {
                if (element === null) dotsRef.current.delete(index);
                else dotsRef.current.set(index, element);
              }}
              type="button"
              className="ui-gallery__dot"
              data-active={index === active || undefined}
              tabIndex={index === active ? 0 : -1}
              aria-label={`Go to image ${String(index + 1)} of ${String(count)}`}
              aria-current={index === active ? 'true' : undefined}
              onClick={() => {
                goTo(index);
              }}
              onKeyDown={onDotKeyDown}
            />
          ))}
        </div>
      )}
      {/* The degraded line's slot reserves its space from first paint (CLS 0 even when the
          host dies mid-session); `role="status"` announces its arrival politely. */}
      <p className="ui-gallery__status text-body-s text-ink-secondary" role="status">
        {degraded ? DEGRADED_LINE : ''}
      </p>
      {/* Mounted on demand: the chunk fetches on the first open and the <dialog> shows
          itself via showModal() in its own mount effect. */}
      {lightbox !== null && (
        <ZoomLightbox
          slides={slides}
          productTitle={productTitle}
          openContext={lightbox}
          onClose={closeLightbox}
        />
      )}
    </section>
  );
}
