/**
 * core/media/ports — the image-URL PORT (canon §3: core defines interfaces, adapters
 * implement them; a vendor's name appears in `adapters/` and nowhere else). The PDP imports
 * URL building through this interface; `adapters/cloudinary/image-url.ts` is the one
 * implementation.
 */

/**
 * §18.3.3: an explicit format on every product derivative — AVIF → WebP → JPEG via
 * `<picture>`. `auto` is deliberately NOT representable here; implementations must still
 * REFUSE a forged `'auto'` at runtime (`f_auto`/`q_auto` are banned on product media,
 * canon §7.6) so an untyped caller cannot slip one through.
 */
export type ImageFormat = 'avif' | 'webp' | 'jpg';

/**
 * PRD §18.3.2 — derivative widths per surface, a closed allowlist. "A width not on this
 * list is a bug: it fragments the CDN cache and re-encodes on the critical path." The lists
 * are ADDITIVE across phases: `plp-card` is phase 7's and is load-bearing for `/shop` —
 * widths may be added, never removed.
 */
export const IMAGE_PRESET_WIDTHS = {
  /** PDP hero / gallery main (phase 8). */
  'gallery-main': [640, 828, 1080, 1280, 1600, 2048],
  /** Filmstrip / line thumbs (phase 8). */
  thumb: [96, 144, 192],
  /** The separate 2,000–4,000 px zoom asset, fetched on intent only (canon §7.6). */
  zoom: [2000, 3000, 4000],
  /** PLP / grid card (phase 7 — do not remove a width). */
  'plp-card': [320, 400, 512, 640, 828, 1024],
  /**
   * Full-bleed editorial hero — PRD §18.3.2's "Home hero (full-bleed)" row (phase 13a: the
   * collection hero is the same 100vw surface; 13b's homepage hero reuses it). 2560 is the
   * ceiling — we do not serve 3840.
   */
  'home-hero': [828, 1280, 1600, 2048, 2560],
} as const satisfies Record<string, readonly number[]>;

export type ImagePreset = keyof typeof IMAGE_PRESET_WIDTHS;

/** One derivative request. `width` must be on the requested preset's §18.3.2 list. */
export type ImageUrlRequest = {
  readonly publicId: string;
  readonly preset: ImagePreset;
  readonly width: number;
  readonly format: ImageFormat;
  /** §18.3.4 — decided by `isColourCritical`, never guessed at the call site. */
  readonly colourCritical: boolean;
};

/**
 * The port. Implementations must pin quality to canon §7.6's 85–90 band (`q_90` + 4:4:4
 * chroma when colour-critical, `q_85` otherwise), tag every derivative `cs_srgb`, and
 * throw on `q_auto`, `f_auto` or an off-allowlist width.
 */
export interface ImageUrlBuilder {
  /** One derivative URL. */
  buildImageUrl(request: ImageUrlRequest): string;
  /** The full `srcset` over the preset's closed width list, ascending (§18.3.5). */
  buildImageSrcSet(request: Omit<ImageUrlRequest, 'width'>): string;
  /** The zoom asset at width 3000, colour-critical quality (8c consumes this). */
  buildZoomUrl(zoomAssetPublicId: string): string;
  /**
   * A frame-extraction still for video media (`so_0`, JPEG, `cs_srgb`, pinned quality,
   * `gallery-main` widths). There is no `poster` column on `Media`; 8b renders video as a
   * still slide from this — no player, no play control.
   */
  buildVideoStillUrl(cloudinaryPublicId: string, width?: number): string;
}
