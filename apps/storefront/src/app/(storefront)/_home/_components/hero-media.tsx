// canon §7.6 / PRD §18.3.1: editorial media goes through the Cloudinary builder (explicit
// cs_srgb, pinned quality), NOT Vercel's optimizer — the URLs are built here and handed to the
// design system's ONE image component (phase 15e).
import {
  buildHeroImageSrcSet,
  buildHeroImageUrl,
  isCloudinaryConfigured,
} from '@repo/adapter-cloudinary/image-url';
import type { Media } from '@repo/core';
import { ImageFrame } from '@repo/ui';

import { env } from '../../../../env';

/**
 * The homepage hero image (phase 13b §2.2; PRD §5.1.1, §18.3). This is the page's LCP element:
 * in the initial HTML, `fetchpriority="high"`, NO `loading` attribute at all, sync decode
 * (§18.3.5/§18.3.7 — an async decode on the LCP element can defer the paint), `<picture>` AVIF
 * → WebP → JPEG with pinned quality and explicit sRGB (§18.3.3, no `q_auto`/`f_auto`).
 *
 * Below `bp.md` the sources are the 4:5 ART-DIRECTED Cloudinary derivatives — a real
 * `c_fill,ar_4:5` crop of the master, not a CSS crop (§5.1.1 mobile deltas) — and the frame
 * reserves its box from the declared ratio so the image contributes 0 to CLS and a failed
 * Cloudinary fetch leaves the sunken box intact with the alt text inside it (no broken-image
 * icon, zero shift). Alt text is the Media row's own human-written sentence (NN-03), never a
 * product title.
 */
const MOBILE_MEDIA = '(max-width: 767px)';
const HERO_SIZES = '100vw';
const HERO_FALLBACK_WIDTH = 1600;

export function HomeHeroMedia({ media }: { readonly media: Media }) {
  const cloudName = env.CLOUDINARY_CLOUD_NAME;
  const base = { cloudName, publicId: media.cloudinaryPublicId } as const;
  const srcSet = (format: 'avif' | 'webp' | 'jpg', aspect?: '4:5') =>
    buildHeroImageSrcSet(aspect === undefined ? { ...base, format } : { ...base, format, aspect });

  // Phase 15e §2.1.2: no DAM account ⇒ no `<img>` and no `<source>` at all — the ImageFrame
  // motif is the hero, at the same declared ratio, so the band's geometry never changes.
  const configured = isCloudinaryConfigured(cloudName);
  const source = configured
    ? {
        src: buildHeroImageUrl({ ...base, format: 'jpg', width: HERO_FALLBACK_WIDTH }),
        srcSet: srcSet('jpg'),
        sizes: HERO_SIZES,
        alt: media.altText,
        width: media.width,
        height: media.height,
      }
    : null;
  // Art direction first (most specific media condition), formats within it.
  const sources = configured
    ? [
        {
          media: MOBILE_MEDIA,
          type: 'image/avif',
          srcSet: srcSet('avif', '4:5'),
          sizes: HERO_SIZES,
        },
        {
          media: MOBILE_MEDIA,
          type: 'image/webp',
          srcSet: srcSet('webp', '4:5'),
          sizes: HERO_SIZES,
        },
        { media: MOBILE_MEDIA, srcSet: srcSet('jpg', '4:5'), sizes: HERO_SIZES },
        { type: 'image/avif', srcSet: srcSet('avif'), sizes: HERO_SIZES },
        { type: 'image/webp', srcSet: srcSet('webp'), sizes: HERO_SIZES },
      ]
    : [];

  return (
    <ImageFrame
      source={source}
      sources={sources}
      seed={media.id}
      frameClassName="ui-home-hero__frame"
      imageClassName="ui-home-hero__media"
      frameStyle={{ ['--hero-ar' as string]: `${String(media.width)} / ${String(media.height)}` }}
      fetchPriority="high"
    />
  );
}
