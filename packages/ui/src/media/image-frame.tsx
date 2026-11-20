/* canon §7.6 / PRD §18.3.1: every image URL on this site is a pinned Cloudinary derivative built
   through the core/media port; Vercel's optimizer would re-encode a colour-critical painting on
   the critical path, so this is a raw `<img>` by design and `next/image` is never used.
   THIS FILE IS THE ONLY PLACE IN THE STOREFRONT AND THE DESIGN SYSTEM THAT MAY EMIT AN `<img>` —
   `tests/lint/one-image-component.test.ts` fails the suite if a surface hand-rolls one
   (phase 15e AC 6). */
import type { CSSProperties, ReactNode, Ref } from 'react';

import { cn } from '../cn';
import { PlaceholderMotif } from './placeholder-motif';

/**
 * ImageFrame — the ONE image component (phase 15e §2.1).
 *
 * Every image slot on the storefront goes through this: product cards, the PDP gallery, the
 * heroes, the journal, the studio, the editorial body images. Before 15e each surface hand-rolled
 * its own `<img>` and its own failure state, and the failure states had drifted: some rendered the
 * designed placeholder, some rendered a broken-image icon with the alt text spilling across the
 * layout, and one collapsed its own box and left a ~700 px hole mid-page. One component is how
 * that stops recurring.
 *
 * The four rules it enforces, in order of how they fail in the wild:
 *
 *  1. **The box is reserved by the FRAME, never by the image.** `aspect-ratio` sits on the frame
 *     element, so the space is held whether or not a byte ever arrives (CLS 0, and no hole).
 *  2. **No usable source ⇒ NO `<img>` AT ALL.** An unconfigured Cloudinary (the honest current
 *     default), a missing Media row, an empty or whitespace URL — none of these emit an element
 *     with a dead `src`, because a dead `src` is exactly what paints the broken-image icon.
 *  3. **A runtime load failure hides the image and reveals the motif.** The capture-phase listener
 *     installed by the root layout stamps `data-image-failed` on any `<img>` that errors — it runs
 *     during parse, before hydration, because a 404 resolves in milliseconds and React never
 *     replays those events. CSS then hides the element; the motif behind it was always there.
 *  4. **Alt text stays an attribute.** It is never painted into the layout as visible text — the
 *     placeholder is silent, and assistive technology still reads the `alt` on the real path.
 *
 * THE SOLD TILES ARE NOT A BUG — DO NOT "FIX" THEM (phase 15e §2.2). `/studio`'s "Pieces that
 * found a home" rail, the sold PLP cards and the sold spotlight render a DARKER, olive-grey box
 * than the rest. That is `color.scrim.sold` — the deliberate quiet 40 % ink scrim of canon §5.2 —
 * compositing over this same motif. There is one placeholder, and the sold state is one
 * translucent layer on top of it; it is not a second placeholder and there is nothing to unify.
 */

export type ImageFrameSource = {
  readonly src: string;
  readonly srcSet?: string | null | undefined;
  readonly sizes?: string | null | undefined;
  /** Human-written alt (canon §6 rule 5). `''` + `role="presentation"` for decorative images. */
  readonly alt: string;
  /** Intrinsic dimensions from the Media row — `width`/`height` on EVERY `<img>`. */
  readonly width: number;
  readonly height: number;
};

/** A `<picture>` negotiation source (§18.3.3: explicit AVIF → WebP → JPEG, never `f_auto`). */
export type ImageFrameSourceSet = {
  readonly type?: string | undefined;
  readonly media?: string | undefined;
  readonly srcSet: string;
  readonly sizes?: string | undefined;
};

export type ImageFrameProps = {
  /**
   * The resolved image, or `null` when there is nothing to show. `null` is a first-class state,
   * not an error: the owner has not uploaded this photograph yet.
   */
  readonly source: ImageFrameSource | null;
  /**
   * The motif seed — a product id, a slug, a media id. Stable per slot, so the same piece keeps
   * the same motif across reloads and re-sorts (AC 1b).
   */
  readonly seed: string;
  /**
   * The reserved aspect ratio, as a CSS `aspect-ratio` value (`'4 / 5'`). Omit ONLY when the
   * surface's own stylesheet already pins the ratio on `frameClassName` (it then wins, because
   * the component's default sits in a zero-specificity `:where()`).
   */
  readonly ratio?: string | undefined;
  readonly frameClassName?: string | undefined;
  readonly imageClassName?: string | undefined;
  /** `<picture>` sources, in negotiation order. Ignored when `source` is null. */
  readonly sources?: readonly ImageFrameSourceSet[] | undefined;
  /** Scrims, badges, counters — anything that overlays the image inside the same box. */
  readonly children?: ReactNode | undefined;
  readonly loading?: 'eager' | 'lazy' | undefined;
  readonly fetchPriority?: 'high' | 'low' | 'auto' | undefined;
  readonly decoding?: 'async' | 'sync' | 'auto' | undefined;
  /** Decorative image: `alt=""` AND `role="presentation"`, both (canon §6 rule 5). */
  readonly decorative?: boolean | undefined;
  /**
   * `'none'` suppresses the motif for THIS frame. The only sanctioned use is a frame stacked
   * directly ON TOP of another ImageFrame (the zoom lightbox's rung ladder), where an opaque
   * motif would hide the layer below. The bottom-most frame in any stack always keeps its motif,
   * so the box is never empty — do not use this to opt a surface out of the placeholder.
   */
  readonly motif?: 'auto' | 'none' | undefined;
  readonly draggable?: boolean | undefined;
  readonly imageRef?: Ref<HTMLImageElement> | undefined;
  readonly imageStyle?: CSSProperties | undefined;
  readonly frameStyle?: CSSProperties | undefined;
  readonly onLoad?: (() => void) | undefined;
  readonly onError?: (() => void) | undefined;
  /** Extra data attributes some surfaces read back in tests or client code. */
  readonly dataAttributes?: Readonly<Record<string, string>> | undefined;
};

/**
 * Is there anything to render? A whitespace-only or empty `src` is treated exactly like a missing
 * Media row — both mean "no photograph", and both must reach the placeholder, not an `<img>`.
 */
export function hasUsableSource(source: ImageFrameSource | null | undefined): boolean {
  return source !== null && source !== undefined && source.src.trim() !== '';
}

/** `'4 / 5'` → `'ui-frame-ar-16'` (ratio × 20, clamped 0.20 … 5.00). Unparseable → no class. */
export function frameRatioClass(ratio: string | undefined): string | undefined {
  if (ratio === undefined) return undefined;
  const [w, h] = ratio.split('/').map((part) => Number.parseFloat(part.trim()));
  if (w === undefined || h === undefined || !(w > 0) || !(h > 0)) return undefined;
  const n = Math.min(100, Math.max(4, Math.round((w / h) * 20)));
  return `ui-frame-ar-${String(n)}`;
}

export function ImageFrame({
  source,
  seed,
  ratio,
  frameClassName,
  imageClassName,
  sources,
  children,
  loading,
  fetchPriority,
  decoding,
  decorative = false,
  motif = 'auto',
  draggable,
  imageRef,
  imageStyle,
  frameStyle,
  onLoad,
  onError,
  dataAttributes,
}: ImageFrameProps) {
  const usable = hasUsableSource(source);
  // The ratio travels as a CLASS (`ui-frame-ar-<n>`, n = ratio × 20): the public CSP has no
  // 'unsafe-inline' for styles, so an inline custom property would be silently dropped.
  // `frameStyle` stays for client-only callers (set after hydration, which CSP allows).
  const ratioClass = frameRatioClass(ratio);
  const style: CSSProperties | undefined = frameStyle;

  const image =
    usable && source !== null ? (
      <img
        ref={imageRef}
        className={cn('ui-image-frame__img', imageClassName)}
        src={source.src}
        srcSet={source.srcSet ?? undefined}
        sizes={source.sizes ?? undefined}
        alt={decorative ? '' : source.alt}
        role={decorative ? 'presentation' : undefined}
        width={source.width}
        height={source.height}
        loading={loading}
        fetchPriority={fetchPriority}
        decoding={decoding}
        draggable={draggable}
        style={imageStyle}
        onLoad={onLoad}
        onError={onError}
        {...dataAttributes}
      />
    ) : null;

  return (
    <span className={cn('ui-image-frame', ratioClass, frameClassName)} style={style}>
      {/* Always rendered, always behind: when the image loads it is simply covered, and when it
          fails (or never existed) it is the page. No swap, no flash, no second mechanism. */}
      {motif === 'auto' && <PlaceholderMotif seed={seed} />}
      {image !== null && sources !== undefined && sources.length > 0 ? (
        <picture>
          {sources.map((entry) => (
            <source
              key={`${entry.type ?? ''}|${entry.media ?? ''}|${entry.srcSet}`}
              type={entry.type}
              media={entry.media}
              srcSet={entry.srcSet}
              sizes={entry.sizes}
            />
          ))}
          {image}
        </picture>
      ) : (
        image
      )}
      {children}
    </span>
  );
}
