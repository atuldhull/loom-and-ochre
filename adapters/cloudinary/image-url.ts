/**
 * adapters/cloudinary/image-url — the ONE image-URL builder (canon §3: the vendor's name lives
 * under adapters/ and nowhere else; the `cloudinaryPublicId` FIELD name is canon §8.2 #9's own).
 *
 * Phase 07c opened this file with exactly what the PLP card needs; phase 8a extended it with the
 * per-preset width allowlists (PRD §18.3.2, now shared with `core/media`'s `IMAGE_PRESET_WIDTHS`),
 * the format-explicit `buildImageUrl`, the zoom asset and the video still. It implements the
 * `ImageUrlBuilder` port from `core/media/ports` — core never imports this file.
 *
 * The rules built in from day one (PRD §18.3.2–§18.3.4, canon §7.6):
 *  - **The width allowlist is closed and per-preset.** A width not on the requested preset's list
 *    fragments the CDN cache and re-encodes on the critical path — it THROWS here, it does not
 *    "work". The lists are ADDITIVE across phases: `plp-card` is phase 7's and is load-bearing
 *    for `/shop` — widths may be added, never removed.
 *  - **`cs_srgb` on every derivative** (canon §7.6): an untagged wide-gamut ochre is a different
 *    ochre on Kavya's monitor, and that is a return.
 *  - **Quality is PINNED, never `q_auto`** (banned — it re-quantises a hand-dyed indigo).
 *    canon §7.6: the Cloudinary `q_` param sits in the 85–90 band — `q_90` with 4:4:4 chroma
 *    when colour-critical (§18.3.4), `q_85` otherwise, for all three formats. PRD §18.3.4's
 *    per-format encoder numbers are NOT Cloudinary's `q_` scale; canon outranks the PRD.
 *  - **`f_auto` is banned on product media** (§18.3.3): the format is explicit —
 *    `f_avif | f_webp | f_jpg` — and the `<picture>` element does the negotiation, not the CDN.
 *  - **No `e_improve`, no `e_vibrance`, no sharpening, no auto-contrast** (§18.3.4): the painting
 *    is the colour authority, not an enhancement filter. No `e_*` param is composable here.
 *  - `c_limit` scales down only — Cloudinary must never upscale a master.
 */

import { IMAGE_PRESET_WIDTHS } from '@repo/core';
import type { ImageFormat, ImagePreset, ImageUrlBuilder, ImageUrlRequest } from '@repo/core';

/**
 * The honest "no DAM account yet" sentinel — `packages/env`'s default for `CLOUDINARY_CLOUD_NAME`.
 * It is not a fake account and it never will be: the owner adds a real one before launch.
 *
 * Phase 15e §2.1.2: while it is the value, no delivery URL can resolve, so the seams that build
 * image slices return `null` and the ONE image component renders its designed placeholder instead
 * of an `<img>` with a dead `src`. Detecting it HERE — beside the builder, under `adapters/` — is
 * how "is the vendor configured?" stays a single, boring, testable question (canon §3).
 */
export const UNCONFIGURED_CLOUD_NAME = 'unconfigured';

/**
 * Development-only "local DAM": with `CLOUDINARY_CLOUD_NAME=local`, every derivative URL points at
 * the storefront's own `/api/local-media/…` route, which resizes the master from `.local-media/`
 * on disk using the same transform string. The route refuses to serve in production.
 */
export const LOCAL_CLOUD_NAME = 'local';

export function isCloudinaryConfigured(cloudName: string): boolean {
  return cloudName.trim() !== '' && cloudName !== UNCONFIGURED_CLOUD_NAME;
}

/** PRD §18.3.2 "PLP / grid card" row — phase 7's list, re-exported from the shared preset table. */
export const PLP_CARD_WIDTHS = IMAGE_PRESET_WIDTHS['plp-card'];

export type PlpCardWidth = (typeof PLP_CARD_WIDTHS)[number];

/** §18.3.3's closed format set. `auto` is refused at runtime, not merely by the type. */
const IMAGE_FORMATS = ['avif', 'webp', 'jpg'] as const satisfies readonly ImageFormat[];

/** canon §7.6: q_ is pinned to the 85–90 band. Colour-critical adds 4:4:4 chroma (§18.3.4). */
const QUALITY_COLOUR_CRITICAL = 'q_90:444';
const QUALITY_STANDARD = 'q_85';

/**
 * §18.3.4: colour-critical → q 90, chroma 4:4:4, explicit sRGB, no auto-anything. Phase 7's
 * card transform, byte-for-byte: every card image is a HERO or TEXTURE_MACRO shot, so every
 * card derivative is colour-critical. Deliberately carries NO `f_` param — the phase-7 card
 * `<img>` contract predates the format-explicit API and changing its URLs is not 8a's call.
 */
const CARD_TRANSFORM = `c_limit,${QUALITY_COLOUR_CRITICAL},cs_srgb`;

/**
 * A public id is a path (`loom-and-ochre/seed/…/hero`): encode each segment, keep the slashes.
 * Total on hostile input — encodeURIComponent never throws on a string.
 */
function encodePublicId(publicId: string): string {
  return publicId.split('/').map(encodeURIComponent).join('/');
}

/** One delivery URL. `resourceType` is `image` everywhere except the video-still extraction. */
function composeUrl(
  cloudName: string,
  resourceType: 'image' | 'video',
  transform: string,
  publicId: string,
): string {
  if (cloudName === LOCAL_CLOUD_NAME) {
    return `/api/local-media/${resourceType}/${transform}/${encodePublicId(publicId)}`;
  }
  return (
    `https://res.cloudinary.com/${encodeURIComponent(cloudName)}/${resourceType}/upload/` +
    `${transform}/${encodePublicId(publicId)}`
  );
}

/** §18.3.2: "a width not on this list is a bug" — per-preset, and it throws, never rounds. */
function assertWidthOnPreset(preset: ImagePreset, width: number): void {
  const allowlist: readonly number[] = IMAGE_PRESET_WIDTHS[preset];
  if (!allowlist.includes(width)) {
    throw new Error(
      `Image width ${String(width)} is not on the PRD §18.3.2 "${preset}" allowlist ` +
        `(${allowlist.join(', ')}). An off-list width fragments the CDN cache — add it to ` +
        'the allowlist deliberately or use the nearest listed width.',
    );
  }
}

/** §18.3.3: `f_auto` is banned on product media; the format is one of the closed three. */
function assertFormat(format: string): asserts format is ImageFormat {
  if (!(IMAGE_FORMATS as readonly string[]).includes(format)) {
    throw new Error(
      `Image format "${format}" is not allowed. f_auto is banned on product media ` +
        '(PRD §18.3.3) — pass an explicit f_avif | f_webp | f_jpg and let <picture> negotiate.',
    );
  }
}

/**
 * canon §7.6: quality is pinned by `colourCritical`, never chosen per call. A forged request
 * smuggling a `quality` field (`q_auto` or any number) is refused loudly, not ignored.
 */
function assertNoQualityOverride(request: object): void {
  if ('quality' in request) {
    throw new Error(
      'Image quality is pinned (canon §7.6: q_90:444 colour-critical, q_85 otherwise). ' +
        'q_auto — and any per-call quality — is banned on product media; pass colourCritical instead.',
    );
  }
}

function qualityFor(colourCritical: boolean): string {
  return colourCritical ? QUALITY_COLOUR_CRITICAL : QUALITY_STANDARD;
}

/**
 * One product-image derivative URL (§18.3.2–§18.3.4): always `cs_srgb`, an explicit format,
 * a pinned quality and an allowlisted width for the requested preset. Throws on `f_auto`,
 * on any quality override and on an off-allowlist width — never a silent near-miss.
 */
export function buildImageUrl(input: { readonly cloudName: string } & ImageUrlRequest): string {
  assertNoQualityOverride(input);
  assertFormat(input.format);
  assertWidthOnPreset(input.preset, input.width);
  const transform = `c_limit,f_${input.format},${qualityFor(input.colourCritical)},cs_srgb,w_${String(input.width)}`;
  return composeUrl(input.cloudName, 'image', transform, input.publicId);
}

/** The full `srcset` over the requested preset's closed width list, ascending (§18.3.5). */
export function buildImageSrcSet(
  input: { readonly cloudName: string } & Omit<ImageUrlRequest, 'width'>,
): string {
  return IMAGE_PRESET_WIDTHS[input.preset]
    .map((width) => `${buildImageUrl({ ...input, width })} ${String(width)}w`)
    .join(', ');
}

/**
 * The separate zoom asset (canon §7.6: 2,000–4,000 px, fetched on intent only). Width 3000,
 * colour-critical quality — the zoom exists to inspect brushwork, so 4:4:4 chroma always.
 * JPEG: the zoom is a single JS-fetched URL with no `<picture>` to negotiate formats, so the
 * most boring universally-decodable format wins. Phase 8c consumes this; it is exported and
 * tested here so 8c has a stable dependency.
 */
export function buildZoomUrl(input: {
  readonly cloudName: string;
  readonly zoomAssetPublicId: string;
}): string {
  return buildImageUrl({
    cloudName: input.cloudName,
    publicId: input.zoomAssetPublicId,
    preset: 'zoom',
    width: 3000,
    format: 'jpg',
    colourCritical: true,
  });
}

/**
 * The full-bleed hero derivative (phase 13a §2.3; PRD §5.1.6 mobile deltas, §18.3.2's
 * "Home hero" widths). `aspect: '4:5'` is the ART-DIRECTED portrait crop for below `bp.md` —
 * a real Cloudinary derivative (`c_fill,ar_4:5`, centre gravity: deterministic, no AI
 * gravity, no `e_*`), never a CSS crop of the landscape asset. Hero shots are colour-critical
 * by role (§18.3.4), so quality is pinned at the top of the band.
 */
export function buildHeroImageUrl(input: {
  readonly cloudName: string;
  readonly publicId: string;
  readonly width: number;
  readonly format: ImageFormat;
  readonly aspect?: '4:5';
}): string {
  assertFormat(input.format);
  assertWidthOnPreset('home-hero', input.width);
  const crop = input.aspect === '4:5' ? 'c_fill,ar_4:5' : 'c_limit';
  const transform = `${crop},f_${input.format},${QUALITY_COLOUR_CRITICAL},cs_srgb,w_${String(input.width)}`;
  return composeUrl(input.cloudName, 'image', transform, input.publicId);
}

/** The hero `srcset` over the closed `home-hero` widths, ascending (§18.3.5). */
export function buildHeroImageSrcSet(input: {
  readonly cloudName: string;
  readonly publicId: string;
  readonly format: ImageFormat;
  readonly aspect?: '4:5';
}): string {
  return IMAGE_PRESET_WIDTHS['home-hero']
    .map((width) => `${buildHeroImageUrl({ ...input, width })} ${String(width)}w`)
    .join(', ');
}

/** 1080 sits mid-list in `gallery-main` — a sane default for a gallery-width still slide. */
const VIDEO_STILL_DEFAULT_WIDTH = 1080;

/**
 * A frame-extraction still for video media: `so_0` (the first frame) against the VIDEO
 * resource type, delivered as `f_jpg` with `cs_srgb` and the pinned standard quality, at a
 * `gallery-main` width. There is no `poster` column on `Media` (canon §8.2 #9) — 8b renders
 * video media as a still slide from this. No player, no play control — playback is a later
 * phase. `q_85`: a video frame is never one of §18.3.4's colour-critical roles.
 */
export function buildVideoStillUrl(input: {
  readonly cloudName: string;
  readonly cloudinaryPublicId: string;
  readonly width?: number | undefined;
}): string {
  const width = input.width ?? VIDEO_STILL_DEFAULT_WIDTH;
  assertWidthOnPreset('gallery-main', width);
  const transform = `c_limit,f_jpg,${QUALITY_STANDARD},cs_srgb,so_0,w_${String(width)}`;
  return composeUrl(input.cloudName, 'video', transform, input.cloudinaryPublicId);
}

/**
 * The `ImageUrlBuilder` port implementation (core/media/ports.ts) — the PDP imports URL
 * building through the port; the cloud name is bound once here, never at a call site.
 */
export function createCloudinaryImageUrlBuilder(config: {
  readonly cloudName: string;
}): ImageUrlBuilder {
  const { cloudName } = config;
  return {
    buildImageUrl: (request) => buildImageUrl({ cloudName, ...request }),
    buildImageSrcSet: (request) => buildImageSrcSet({ cloudName, ...request }),
    buildZoomUrl: (zoomAssetPublicId) => buildZoomUrl({ cloudName, zoomAssetPublicId }),
    buildVideoStillUrl: (cloudinaryPublicId, width) =>
      buildVideoStillUrl({ cloudName, cloudinaryPublicId, width }),
  };
}

/**
 * One `plp-card` derivative URL (phase 7's card contract, now the `plp-card` preset surface of
 * this one builder). Throws on an off-allowlist width — never a silent near-miss.
 */
export function buildCardImageUrl(input: {
  readonly cloudName: string;
  readonly publicId: string;
  readonly width: number;
}): string {
  assertWidthOnPreset('plp-card', input.width);
  return composeUrl(
    input.cloudName,
    'image',
    `${CARD_TRANSFORM},w_${String(input.width)}`,
    input.publicId,
  );
}

/** The full `srcset` over the closed plp-card widths, width descriptors ascending (§18.3.5). */
export function buildCardImageSrcSet(input: {
  readonly cloudName: string;
  readonly publicId: string;
}): string {
  return PLP_CARD_WIDTHS.map(
    (width) =>
      `${buildCardImageUrl({ cloudName: input.cloudName, publicId: input.publicId, width })} ${String(width)}w`,
  ).join(', ');
}
