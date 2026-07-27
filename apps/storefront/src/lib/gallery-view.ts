import type { ImageUrlBuilder, MediaItem, MediaRole } from '@repo/core';
import { isColourCritical, sortMediaForGallery } from '@repo/core';

/**
 * lib/gallery-view — the PDP gallery's view model (phase 08b §2.2).
 *
 * A PURE mapper: domain `Media` rows in, serialisable slide views out. The URL builder
 * arrives as the `core/media` PORT (`ImageUrlBuilder`) — this module never names a vendor
 * and never reads `process.env`; the route layer binds `createCloudinaryImageUrlBuilder`
 * once (canon §3, constraint 7). Unit-tested in `tests/lib/gallery-view.test.ts`.
 *
 * The zoom asset (8c): the slide view carries `zoomSrc` for the lightbox, but the ASSET is
 * fetched on intent only (§18.3.1, PERF-002) — it must never appear in an `<img>`, a
 * `srcset` or any request until the user opens the lightbox. `zoomSrc` is legitimately null
 * for the five roles §18.3.1 does not guarantee a zoom master for; that is a normal state
 * (the lightbox falls back to `fullSrc`, the largest gallery derivative), never a failure.
 */

/** §18.3.5 — the PDP hero's `sizes`, verbatim from the phase file §2.2. */
export const HERO_SIZES = '(min-width: 1024px) 640px, (min-width: 768px) 60vw, 100vw';

/**
 * §18.3.5: `sizes="auto"` is permitted only on lazy images and ONLY with the trailing
 * fallback — Safari would fetch the largest candidate on a bare `auto` (CI lints for it).
 */
export const LAZY_SIZES = 'auto, 100vw';

/** The filmstrip thumbnail renders in a 72px box (§7.2.4); 144 covers 2× DPR. */
export const THUMB_SIZES = '72px';

/**
 * 1080 sits mid-list in `gallery-main` — the single-URL fallback `src` width. Exported for
 * the lightbox: when every bigger derivative fails, this is the honest zoom ceiling left.
 */
export const GALLERY_BASE_WIDTH = 1080;
const FALLBACK_WIDTH = GALLERY_BASE_WIDTH;

/** The zoom derivative is pinned at w_3000 by `buildZoomUrl` (8a) — the honest zoom ceiling. */
const ZOOM_SOURCE_WIDTH = 3000;

/** The largest `gallery-main` width — the lightbox's fallback when there is no zoom asset. */
const FULL_WIDTH = 2048;

export type GallerySlideView = {
  readonly id: string;
  /** The shot's place in the locked recipe — rendered as `data-role` (order is testable). */
  readonly role: MediaRole;
  /** `Media.altText`, unchanged (§16.6) — also the text inside the failed-image block. */
  readonly alt: string;
  /** Intrinsic dimensions from the Media row — `width`/`height` on every `<img>` (CLS 0). */
  readonly width: number;
  readonly height: number;
  /** Painted into the aspect box until the image arrives (8a's LQIP resolution). */
  readonly dominantHex: string | null;
  /**
   * Video media renders as a STILL slide only (§2.3): a frame extraction, no `<picture>`
   * (the still is single-format JPEG), no play control — playback is a later phase.
   */
  readonly isVideoStill: boolean;
  /** The JPEG fallback `src` (or the video still) at w_1080. */
  readonly src: string;
  /** `<picture>` sources over the closed `gallery-main` widths; null for video stills. */
  readonly avifSrcSet: string | null;
  readonly webpSrcSet: string | null;
  readonly jpegSrcSet: string | null;
  /** The filmstrip thumbnail (`thumb` preset; the video still reuses `src`). */
  readonly thumbSrc: string;
  readonly thumbSrcSet: string | null;
  /**
   * 8c: the dedicated 2,000–4,000 px zoom derivative (`buildZoomUrl`, w_3000) — FETCHED ON
   * INTENT ONLY, never rendered into an `<img>`/`srcset` until the lightbox opens (§18.3.1).
   * Null for the roles not guaranteed a zoom master — a normal state, not a failure (§2.4).
   */
  readonly zoomSrc: string | null;
  /** The requested zoom width — the honest ceiling `zoom-engine` clamps magnification to. */
  readonly zoomSourceWidth: number | null;
  /** The largest gallery derivative (w_2048) — the lightbox's §2.4 fallback image. */
  readonly fullSrc: string;
  /** min(2048, master width): `c_limit` never upscales, so this is the honest fallback ceiling. */
  readonly fullSourceWidth: number;
};

export type GalleryView = {
  /** `aria-label="Photographs of {title}"` (§7.2.5). */
  readonly productTitle: string;
  readonly slides: readonly GallerySlideView[];
};

export type GalleryProductContext = {
  readonly title: string;
  readonly leafCategorySlug: string;
  /** Exact `type:value` strings from the closed vocabulary (canon §4.2). */
  readonly tags: readonly string[];
};

/**
 * Merge the Product's shots with its Piece's own photos (canon §8.2 #4: a Piece has "own
 * photos"), then sort the ONE list by the single `sortMediaForGallery` rule — role order,
 * then `position` within a role (phase 08b §1.3).
 */
export function buildGalleryView(input: {
  readonly builder: ImageUrlBuilder;
  /**
   * Is the DAM configured? Phase 15e §2.1.2: while it is not, every derivative URL is known to
   * 404, so the slides carry an EMPTY `src` and `ImageFrame` renders the designed placeholder
   * instead of an `<img>` with a dead src. The mapper stays pure and vendor-blind — the route
   * layer answers the question and passes the answer down.
   */
  readonly deliverable: boolean;
  readonly product: GalleryProductContext;
  readonly productMedia: readonly MediaItem[];
  readonly pieceMedia: readonly MediaItem[];
}): GalleryView {
  const media = sortMediaForGallery([...input.productMedia, ...input.pieceMedia]);
  const productContext = {
    leafCategorySlug: input.product.leafCategorySlug,
    tags: input.product.tags,
  };

  // An undeliverable derivative is an empty string, never a URL that 404s (15e).
  const url = (build: () => string): string => (input.deliverable ? build() : '');
  const optionalUrl = (build: () => string): string | null => (input.deliverable ? build() : null);

  const slides = media.map((item): GallerySlideView => {
    const base = {
      id: item.id,
      role: item.role,
      alt: item.altText,
      width: item.width,
      height: item.height,
      dominantHex: item.dominantHex,
    };

    // 8c: built here, on the server, through the port — the client never composes a URL.
    const zoomSrc =
      item.zoomAssetPublicId === null
        ? null
        : optionalUrl(() => input.builder.buildZoomUrl(item.zoomAssetPublicId ?? ''));

    if (item.isVideo) {
      // §2.3: a still slide from the first frame — there is no `poster` column (canon §8.2 #9).
      const still = url(() =>
        input.builder.buildVideoStillUrl(item.cloudinaryPublicId, FALLBACK_WIDTH),
      );
      return {
        ...base,
        isVideoStill: true,
        src: still,
        avifSrcSet: null,
        webpSrcSet: null,
        jpegSrcSet: null,
        // A 72px box showing a gallery-width still is wasteful but boring; no video media
        // exists in the seed and the `thumb` preset is image-resource-only.
        thumbSrc: still,
        thumbSrcSet: null,
        zoomSrc,
        zoomSourceWidth: zoomSrc === null ? null : ZOOM_SOURCE_WIDTH,
        fullSrc: url(() => input.builder.buildVideoStillUrl(item.cloudinaryPublicId, FULL_WIDTH)),
        fullSourceWidth: Math.min(FULL_WIDTH, item.width),
      };
    }

    // §18.3.4 — decided by the ONE core rule, never guessed at the call site. Every launch
    // leaf is a painting (AMENDMENT-02), so this is `true` across the live catalogue.
    const colourCritical = isColourCritical(item, productContext);
    const request = {
      publicId: item.cloudinaryPublicId,
      colourCritical,
    } as const;

    return {
      ...base,
      isVideoStill: false,
      src: url(() =>
        input.builder.buildImageUrl({
          ...request,
          preset: 'gallery-main',
          width: FALLBACK_WIDTH,
          format: 'jpg',
        }),
      ),
      avifSrcSet: optionalUrl(() =>
        input.builder.buildImageSrcSet({ ...request, preset: 'gallery-main', format: 'avif' }),
      ),
      webpSrcSet: optionalUrl(() =>
        input.builder.buildImageSrcSet({ ...request, preset: 'gallery-main', format: 'webp' }),
      ),
      jpegSrcSet: optionalUrl(() =>
        input.builder.buildImageSrcSet({ ...request, preset: 'gallery-main', format: 'jpg' }),
      ),
      thumbSrc: url(() =>
        input.builder.buildImageUrl({ ...request, preset: 'thumb', width: 144, format: 'jpg' }),
      ),
      thumbSrcSet: optionalUrl(() =>
        input.builder.buildImageSrcSet({ ...request, preset: 'thumb', format: 'jpg' }),
      ),
      zoomSrc,
      zoomSourceWidth: zoomSrc === null ? null : ZOOM_SOURCE_WIDTH,
      fullSrc: url(() =>
        input.builder.buildImageUrl({
          ...request,
          preset: 'gallery-main',
          width: FULL_WIDTH,
          format: 'jpg',
        }),
      ),
      fullSourceWidth: Math.min(FULL_WIDTH, item.width),
    };
  });

  return { productTitle: input.product.title, slides };
}
