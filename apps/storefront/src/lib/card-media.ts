import {
  buildCardImageSrcSet,
  buildCardImageUrl,
  isCloudinaryConfigured,
} from '@repo/adapter-cloudinary/image-url';
import type { CardImage } from '@repo/core';
import type { ProductCardMedia } from '@repo/ui';

import { env } from '../env';

/**
 * The one seam between the repository's `CardImage` (an asset reference) and the card's
 * `<img>` (URLs). `ui/` never builds a vendor URL (canon §3) — the builder lives in
 * adapters/cloudinary and is called HERE, on the server, in the route layer.
 *
 * Until the real DAM account exists, `CLOUDINARY_CLOUD_NAME` is the `unconfigured` sentinel and NO
 * delivery URL can resolve. Phase 15e §2.1.2: the seam returns `null` then, and `ImageFrame`
 * renders the designed placeholder — a dead `src` is exactly what paints a broken-image icon, so
 * we never emit one.
 */

/**
 * PRD §18.3.5's PLP `sizes` under the paintings grid (the whole launch catalogue): 2-up below
 * `bp.lg` ⇒ 50vw, 3-up at ≥1024 ⇒ 33vw.
 */
const PLP_CARD_SIZES = '(min-width: 1024px) 33vw, 50vw';

/** 640 covers a 3-up desktop column at 2× DPR; the srcset lets the browser go smaller. */
const CARD_FALLBACK_WIDTH = 640;

/** The hover layer is a single URL (a CSS background has no srcset); 828 covers 2× DPR. */
const CARD_HOVER_WIDTH = 828;

export function cardMedia(image: CardImage): ProductCardMedia | null {
  if (!isCloudinaryConfigured(env.CLOUDINARY_CLOUD_NAME)) return null;
  return {
    src: buildCardImageUrl({
      cloudName: env.CLOUDINARY_CLOUD_NAME,
      publicId: image.cloudinaryPublicId,
      width: CARD_FALLBACK_WIDTH,
    }),
    srcSet: buildCardImageSrcSet({
      cloudName: env.CLOUDINARY_CLOUD_NAME,
      publicId: image.cloudinaryPublicId,
    }),
    sizes: PLP_CARD_SIZES,
    alt: image.altText,
    width: image.width,
    height: image.height,
  };
}

export function cardHoverSrc(image: CardImage | null): string | null {
  if (image === null) return null;
  if (!isCloudinaryConfigured(env.CLOUDINARY_CLOUD_NAME)) return null;
  return buildCardImageUrl({
    cloudName: env.CLOUDINARY_CLOUD_NAME,
    publicId: image.cloudinaryPublicId,
    width: CARD_HOVER_WIDTH,
  });
}
