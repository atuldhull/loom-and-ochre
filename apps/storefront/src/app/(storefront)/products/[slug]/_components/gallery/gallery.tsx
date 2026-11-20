import {
  createCloudinaryImageUrlBuilder,
  isCloudinaryConfigured,
} from '@repo/adapter-cloudinary/image-url';
import type { ImageUrlBuilder, MediaItem } from '@repo/core';

import { env } from '../../../../../../env';
import {
  buildGalleryView,
  type GalleryProductContext,
  HERO_SIZES,
  LAZY_SIZES,
  THUMB_SIZES,
} from '../../../../../../lib/gallery-view';
import { GalleryClient } from './gallery-client';

/**
 * Gallery — the server side (phase 08b §2.2). Binds the `core/media` `ImageUrlBuilder` port
 * to its one implementation (constraint 7: the page reaches the DAM only through the port;
 * the vendor's name stays in `adapters/`), builds the serialisable view model, and hands it
 * to the client island. The HERO `<picture>` is therefore in the INITIAL HTML — the island
 * is server-rendered, never mounted-on-interaction (§18.3.7: the preload scanner must see
 * the LCP image).
 */
export function Gallery({
  product,
  productMedia,
  pieceMedia,
  sold = false,
}: {
  readonly product: GalleryProductContext;
  readonly productMedia: readonly MediaItem[];
  readonly pieceMedia: readonly MediaItem[];
  /** SOLD_ARCHIVED: the quiet 40% ink scrim on the hero (canon §5.2 — phase 9b renders it). */
  readonly sold?: boolean;
}) {
  // Bound once, here — never a vendor call at a component site (canon §3).
  const builder: ImageUrlBuilder = createCloudinaryImageUrlBuilder({
    cloudName: env.CLOUDINARY_CLOUD_NAME,
  });
  const view = buildGalleryView({
    builder,
    // 15e §2.1.2: with no DAM account every derivative 404s, so the slides carry no src and
    // the gallery renders the designed placeholder rather than a broken-image icon.
    deliverable: isCloudinaryConfigured(env.CLOUDINARY_CLOUD_NAME),
    product,
    productMedia,
    pieceMedia,
  });

  const first = view.slides[0];
  if (first === undefined) {
    // §2.3: a PUBLISHED Product with zero media cannot occur (the publish gate floors at a
    // HERO, phase 35; the only zero-media seed row is DRAFT and 404s). Loud beats an empty
    // gallery — the 07b `toCard` posture.
    throw new Error(
      `Product "${product.title}" is published with zero live media — a seed or publish-gate bug.`,
    );
  }

  // §18.3.7: warm the media origin before the hero request — but only when there IS one. With
  // no DAM account the slide carries no URL (15e), and there is nothing to preconnect to.
  const mediaOrigin = first.src === '' || first.src.startsWith('/') ? null : new URL(first.src).origin;

  return (
    <>
      {/* React hoists this to <head>; the origin is derived from a built URL, so no vendor
          literal lives here. */}
      {mediaOrigin !== null && <link rel="preconnect" href={mediaOrigin} />}
      <GalleryClient
        view={view}
        heroSizes={HERO_SIZES}
        lazySizes={LAZY_SIZES}
        thumbSizes={THUMB_SIZES}
        sold={sold}
      />
    </>
  );
}
