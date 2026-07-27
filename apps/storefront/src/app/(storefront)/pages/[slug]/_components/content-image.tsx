import {
  createCloudinaryImageUrlBuilder,
  isCloudinaryConfigured,
} from '@repo/adapter-cloudinary/image-url';
import { ImageFrame } from '@repo/ui';

import { env } from '../../../../../env';

/**
 * An editorial `imageBlock` inside a `/pages/*` body (phase 12D §2.2). The alt text is real,
 * human-written text from Sanity (rule 5) — the renderer omits the block entirely when it is
 * empty, so by the time we render, `altText` is non-empty.
 *
 * Phase 12A's `imageBlock` carries a Cloudinary public id and alt text ONLY — it has no
 * intrinsic width/height field, and that schema is frozen (do not add one, §3). We therefore
 * request an explicit `gallery-main` derivative and reserve its space with a declared 3:2
 * ratio in an aspect-ratio frame, so the image contributes 0 to CLS. Flagged: the six policy
 * pages this phase ships use no `imageBlock`, so this path is present-and-tested but unexercised
 * by the seed; a later phase that needs pixel-exact dimensions should add them to 12A's schema.
 */

// A declared ratio for CLS reservation — the frame's aspect, not the asset's true pixels.
const EDITORIAL_WIDTH = 1280;
const EDITORIAL_HEIGHT = 853;

export function ContentImage({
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
      frameClassName="block w-full"
      loading="lazy"
      decoding="async"
    />
  );
}
