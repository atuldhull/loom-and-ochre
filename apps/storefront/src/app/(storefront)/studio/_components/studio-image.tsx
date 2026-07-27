import {
  createCloudinaryImageUrlBuilder,
  isCloudinaryConfigured,
} from '@repo/adapter-cloudinary/image-url';
import { ImageFrame } from '@repo/ui';

import { env } from '../../../../env';

/**
 * A body `imageBlock` inside the Artisan story (phase 14d). 12A's `imageBlock` carries a Cloudinary
 * public id + human-written alt text ONLY, and that schema is frozen — the shared renderer omits an
 * alt-less block entirely, so by the time we render, the alt is non-empty (rule 5, NN-03).
 *
 * Below the portrait, so `loading="lazy" decoding="async" fetchpriority="low"` (PERF-200). 12A's
 * schema has no dimension field, so we request an explicit `gallery-main` derivative and declare its
 * 3:2 frame — `width`/`height` on EVERY `<img>` reserves the box, so the image contributes 0 to CLS.
 */

const EDITORIAL_WIDTH = 1280;
const EDITORIAL_HEIGHT = 853;

export function StudioImage({
  mediaId,
  altText,
}: {
  readonly mediaId: string;
  readonly altText: string;
}) {
  const builder = createCloudinaryImageUrlBuilder({ cloudName: env.CLOUDINARY_CLOUD_NAME });
  // Phase 15e §2.1.2: no DAM account ⇒ no `<img>` at all, and the ImageFrame motif is the block.
  const source = isCloudinaryConfigured(env.CLOUDINARY_CLOUD_NAME)
    ? {
        src: builder.buildImageUrl({
          publicId: mediaId,
          // Paintings are the whole launch catalogue (AMENDMENT-02) — colour-critical delivery.
          colourCritical: true,
          preset: 'gallery-main',
          width: EDITORIAL_WIDTH,
          format: 'jpg',
        }),
        alt: altText,
        width: EDITORIAL_WIDTH,
        height: EDITORIAL_HEIGHT,
      }
    : null;
  return (
    <ImageFrame
      source={source}
      seed={mediaId}
      ratio={`${String(EDITORIAL_WIDTH)} / ${String(EDITORIAL_HEIGHT)}`}
      frameClassName="ui-studio-image"
      loading="lazy"
      decoding="async"
      fetchPriority="low"
    />
  );
}
