import {
  createCloudinaryImageUrlBuilder,
  isCloudinaryConfigured,
} from '@repo/adapter-cloudinary/image-url';
import { ImageFrame } from '@repo/ui';

import { env } from '../../../../../env';

/**
 * A body `imageBlock` inside a Journal Post (phase 14b §2, §15.28). Like 12D's `ContentImage`, the
 * `mediaId` is a Cloudinary public id (12A's `imageBlock` carries a public id + alt text ONLY, and
 * that schema is frozen — §3), and the alt text is real, human-written text (rule 5 / AC-POST-03);
 * the renderer omits the block entirely when the alt is empty, so by the time we render it is
 * non-empty.
 *
 * Every body image below the lead is `loading="lazy" decoding="async" fetchpriority="low"` (§15.28
 * PERF-200). `width`/`height` are ALWAYS set (AC 5): 12A's schema has no dimension field, so we
 * request an explicit `gallery-main` derivative and declare its 3:2 frame, reserving the box so the
 * image contributes 0 to CLS whether it renders full-bleed (below `md`) or in-column (≥ `md`). The
 * full-bleed geometry and the landscape `env(safe-area-inset-*)` insets live in `styles.css`, on the
 * `<figure>` the renderer wraps this in.
 */

// A declared 3:2 ratio for CLS reservation — the frame's aspect, not the asset's true pixels.
const EDITORIAL_WIDTH = 1280;
const EDITORIAL_HEIGHT = 853;

export function JournalImage({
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
      frameClassName="ui-journal-post__image"
      loading="lazy"
      decoding="async"
      fetchPriority="low"
    />
  );
}
