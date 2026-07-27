import {
  buildCardImageSrcSet,
  buildCardImageUrl,
  isCloudinaryConfigured,
} from '@repo/adapter-cloudinary/image-url';
import type { Media } from '@repo/core';

import { env } from '../../env';

/**
 * The one seam between a Postgres `Media` row and an editorial `<img>` (phase 13c). `ui/` never
 * builds a vendor URL (canon §3) — the Cloudinary builder is called HERE, on the server. The
 * `plp-card` preset's pinned quality + explicit sRGB + closed width ladder (§18.3) is exactly
 * what these editorial stills want, so MAKER / PROCESS / CATEGORY_TILES / JOURNAL_TEASER all
 * reuse it rather than inventing a second transform.
 *
 * Until the real DAM account exists, `CLOUDINARY_CLOUD_NAME` is the `unconfigured` sentinel and no
 * delivery URL can resolve. Phase 15e §2.1.2: the seam returns `null` then, and `ImageFrame`
 * renders the designed placeholder instead of an `<img>` with a dead `src`.
 */

const FALLBACK_WIDTH = 640;

export type HomeImageSlice = {
  readonly src: string;
  readonly srcSet: string;
  readonly sizes: string;
  readonly alt: string;
  readonly width: number;
  readonly height: number;
};

/**
 * Build the resolved image slice for an editorial module still. `alt` is passed explicitly so a
 * caller can prefer a words-layer alt (Sanity `heroAltText`) over the Media row's own, falling
 * back to `media.altText` — the alt is ALWAYS the Media's human-written sentence when no words
 * override exists (NN-03), never a title.
 */
export function homeImageSlice(media: Media, sizes: string, alt?: string): HomeImageSlice | null {
  if (!isCloudinaryConfigured(env.CLOUDINARY_CLOUD_NAME)) return null;
  return {
    src: buildCardImageUrl({
      cloudName: env.CLOUDINARY_CLOUD_NAME,
      publicId: media.cloudinaryPublicId,
      width: FALLBACK_WIDTH,
    }),
    srcSet: buildCardImageSrcSet({
      cloudName: env.CLOUDINARY_CLOUD_NAME,
      publicId: media.cloudinaryPublicId,
    }),
    sizes,
    alt: alt !== undefined && alt.trim() !== '' ? alt : media.altText,
    width: media.width,
    height: media.height,
  };
}
