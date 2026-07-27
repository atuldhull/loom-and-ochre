import { createCloudinaryImageUrlBuilder } from '@repo/adapter-cloudinary/image-url';
import type { MediaItem } from '@repo/core';
import { IMAGE_PRESET_WIDTHS } from '@repo/core';
import { describe, expect, it } from 'vitest';

import {
  buildGalleryView,
  type GalleryProductContext,
  HERO_SIZES,
  LAZY_SIZES,
} from '../../apps/storefront/src/lib/gallery-view';

/**
 * Phase 08b §2.2 — the PDP gallery view model, pinned. The builder is the REAL adapter bound
 * to a test cloud (the port seam the page uses), so every assertion below runs against the
 * URLs the browser would actually be given.
 */

const builder = createCloudinaryImageUrlBuilder({ cloudName: 'test-cloud' });

/** All launch leaves are paintings (AMENDMENT-02) — colour-critical by leaf slug. */
const PAINTING_PRODUCT: GalleryProductContext = {
  title: 'The Tree of Life at First Light',
  leafCategorySlug: 'mithila-tree-of-life',
  tags: ['material:natural-pigment', 'colour-family:ochre'],
};

function mediaItem(overrides: Partial<MediaItem> & Pick<MediaItem, 'id' | 'role'>): MediaItem {
  return {
    cloudinaryPublicId: `loom-and-ochre/seed/fixture/${overrides.id}`,
    ownerType: 'PRODUCT',
    ownerId: 'owner-1',
    altText: `A hand-painted detail for slide ${overrides.id}, in ochre and indigo.`,
    width: 1600,
    height: 2000,
    dominantHex: '#C98A2D',
    zoomAssetPublicId: `loom-and-ochre/seed/fixture/${overrides.id}-zoom`,
    position: 0,
    isVideo: false,
    videoDurationSec: null,
    ...overrides,
  };
}

describe('buildGalleryView', () => {
  it('given product and piece media, when built, then one list sorted by role order then position', () => {
    const productMedia = [
      mediaItem({ id: 'pack', role: 'PACKAGING' }),
      mediaItem({ id: 'hero', role: 'HERO' }),
      mediaItem({ id: 'macro-2', role: 'TEXTURE_MACRO', position: 1 }),
      mediaItem({ id: 'macro-1', role: 'TEXTURE_MACRO', position: 0 }),
    ];
    // Canon §8.2 #4: a Piece has "own photos" — merged into the SAME ordering, not appended.
    const pieceMedia = [mediaItem({ id: 'flaw', role: 'MAKERS_MARK', ownerType: 'PIECE' })];

    const view = buildGalleryView({
      builder,
      deliverable: true,
      product: PAINTING_PRODUCT,
      productMedia,
      pieceMedia,
    });

    expect(view.productTitle).toBe(PAINTING_PRODUCT.title);
    expect(view.slides.map((slide) => slide.id)).toEqual([
      'hero',
      'macro-1',
      'macro-2',
      'flaw',
      'pack',
    ]);
    expect(view.slides.map((slide) => slide.role)).toEqual([
      'HERO',
      'TEXTURE_MACRO',
      'TEXTURE_MACRO',
      'MAKERS_MARK',
      'PACKAGING',
    ]);
  });

  it('given a painting leaf, when URLs are built, then every URL is pinned q_90:444 + cs_srgb with an explicit format', () => {
    const view = buildGalleryView({
      builder,
      deliverable: true,
      product: PAINTING_PRODUCT,
      productMedia: [mediaItem({ id: 'hero', role: 'HERO' })],
      pieceMedia: [],
    });
    const slide = view.slides[0];
    if (slide === undefined) throw new Error('expected a slide');

    const urls = [
      slide.src,
      ...(slide.avifSrcSet ?? '').split(', '),
      ...(slide.webpSrcSet ?? '').split(', '),
      ...(slide.jpegSrcSet ?? '').split(', '),
      slide.thumbSrc,
      ...(slide.thumbSrcSet ?? '').split(', '),
    ].map((entry) => entry.split(' ')[0] ?? '');

    for (const url of urls) {
      expect(url).toContain('cs_srgb');
      expect(url).toContain('q_90:444'); // §18.3.4: colour-critical, always, at launch
      expect(url).not.toContain('q_auto');
      expect(url).not.toContain('f_auto');
      expect(url).toMatch(/f_(avif|webp|jpg)/);
    }
    expect(slide.src).toContain('w_1080');
    expect(slide.src).toContain('f_jpg');
  });

  it('given the srcsets, when read, then they cover exactly the closed preset width lists ascending', () => {
    const view = buildGalleryView({
      builder,
      deliverable: true,
      product: PAINTING_PRODUCT,
      productMedia: [mediaItem({ id: 'hero', role: 'HERO' })],
      pieceMedia: [],
    });
    const slide = view.slides[0];
    if (slide === undefined) throw new Error('expected a slide');

    const widthsOf = (srcSet: string | null) =>
      (srcSet ?? '').split(', ').map((entry) => Number(entry.split(' ')[1]?.replace('w', '')));

    expect(widthsOf(slide.avifSrcSet)).toEqual([...IMAGE_PRESET_WIDTHS['gallery-main']]);
    expect(widthsOf(slide.webpSrcSet)).toEqual([...IMAGE_PRESET_WIDTHS['gallery-main']]);
    expect(widthsOf(slide.jpegSrcSet)).toEqual([...IMAGE_PRESET_WIDTHS['gallery-main']]);
    expect(widthsOf(slide.thumbSrcSet)).toEqual([...IMAGE_PRESET_WIDTHS.thumb]);
  });

  it('given a non-critical shot on a non-painting leaf, when built, then quality is q_85', () => {
    // Dormant at launch (every live leaf is a painting) — the branch must still be right.
    const view = buildGalleryView({
      builder,
      deliverable: true,
      product: { title: 'A future object', leafCategorySlug: 'future-leaf', tags: [] },
      productMedia: [mediaItem({ id: 'pack', role: 'PACKAGING' })],
      pieceMedia: [],
    });
    expect(view.slides[0]?.src).toContain('q_85');
    expect(view.slides[0]?.src).not.toContain('q_90');
  });

  it('given video media, when built, then a still slide from /video/upload/ with so_0 and no srcsets', () => {
    const view = buildGalleryView({
      builder,
      deliverable: true,
      product: PAINTING_PRODUCT,
      productMedia: [
        mediaItem({ id: 'hero', role: 'HERO' }),
        mediaItem({ id: 'clip', role: 'PROCESS', isVideo: true, videoDurationSec: 12 }),
      ],
      pieceMedia: [],
    });
    const still = view.slides[1];
    if (still === undefined) throw new Error('expected a slide');

    expect(still.isVideoStill).toBe(true);
    expect(still.src).toContain('/video/upload/');
    expect(still.src).toContain('so_0');
    expect(still.src).toContain('cs_srgb');
    expect(still.avifSrcSet).toBeNull();
    expect(still.webpSrcSet).toBeNull();
    expect(still.jpegSrcSet).toBeNull();
  });

  it('given a zoom asset, when built, then zoomSrc is the w_3000 q_90:444 f_jpg derivative and fullSrc the w_2048 fallback (8c §2.2)', () => {
    // 8b's "no zoom in the serialised view" pin is deliberately retired by 8c: the lightbox
    // needs the URL, but the ASSET must still never render into an <img>/srcset until the
    // user opens it — that half of AC 5 is pinned by the e2e network assertions
    // (pdp-gallery.spec.ts, pdp-lightbox.spec.ts), not here.
    const view = buildGalleryView({
      builder,
      deliverable: true,
      product: PAINTING_PRODUCT,
      productMedia: [mediaItem({ id: 'hero', role: 'HERO' })],
      pieceMedia: [],
    });
    const slide = view.slides[0];
    if (slide === undefined) throw new Error('expected a slide');

    expect(slide.zoomSrc).toContain('loom-and-ochre/seed/fixture/hero-zoom');
    expect(slide.zoomSrc).toContain('w_3000');
    expect(slide.zoomSrc).toContain('q_90:444'); // the zoom exists to inspect brushwork
    expect(slide.zoomSrc).toContain('f_jpg');
    expect(slide.zoomSrc).toContain('cs_srgb');
    expect(slide.zoomSourceWidth).toBe(3000);

    // §2.4's fallback: the largest gallery-main derivative, honestly capped by the master.
    expect(slide.fullSrc).toContain('w_2048');
    expect(slide.fullSrc).toContain('f_jpg');
    expect(slide.fullSourceWidth).toBe(1600); // min(2048, master width 1600)
  });

  it('given no zoom asset, when built, then zoomSrc is null — a normal state, not a failure (§2.4)', () => {
    const view = buildGalleryView({
      builder,
      deliverable: true,
      product: PAINTING_PRODUCT,
      productMedia: [mediaItem({ id: 'pack', role: 'PACKAGING', zoomAssetPublicId: null })],
      pieceMedia: [],
    });
    const slide = view.slides[0];
    if (slide === undefined) throw new Error('expected a slide');

    expect(slide.zoomSrc).toBeNull();
    expect(slide.zoomSourceWidth).toBeNull();
    expect(slide.fullSrc).toContain('w_2048');
  });

  it('given the srcsets and img srcs, when read, then the zoom asset appears in NONE of them (AC 5, the render half)', () => {
    const view = buildGalleryView({
      builder,
      deliverable: true,
      product: PAINTING_PRODUCT,
      productMedia: [
        mediaItem({ id: 'hero', role: 'HERO' }),
        mediaItem({ id: 'macro', role: 'TEXTURE_MACRO' }),
      ],
      pieceMedia: [mediaItem({ id: 'flaw', role: 'MAKERS_MARK', ownerType: 'PIECE' })],
    });
    for (const slide of view.slides) {
      // Everything that reaches an <img>/<source> attribute — zoom must not be among them.
      for (const rendered of [
        slide.src,
        slide.avifSrcSet,
        slide.webpSrcSet,
        slide.jpegSrcSet,
        slide.thumbSrc,
        slide.thumbSrcSet,
        slide.fullSrc,
      ]) {
        expect(rendered ?? '').not.toContain('zoom');
      }
    }
  });

  it('given an unconfigured DAM, when built, then no slide carries a URL that would 404 (15e)', () => {
    // Phase 15e §2.1.2: a dead src is exactly what paints a broken-image icon, so the mapper
    // emits an EMPTY string and ImageFrame renders the designed placeholder instead of an <img>.
    const view = buildGalleryView({
      builder,
      deliverable: false,
      product: PAINTING_PRODUCT,
      productMedia: [mediaItem({ id: 'hero', role: 'HERO' })],
      pieceMedia: [],
    });

    const slide = view.slides[0];
    expect(slide?.src).toBe('');
    expect(slide?.thumbSrc).toBe('');
    expect(slide?.fullSrc).toBe('');
    expect(slide?.avifSrcSet).toBeNull();
    expect(slide?.webpSrcSet).toBeNull();
    expect(slide?.jpegSrcSet).toBeNull();
    expect(slide?.thumbSrcSet).toBeNull();
    expect(slide?.zoomSrc).toBeNull();
    // The alt text and the intrinsic box survive — the placeholder still reserves the space.
    expect(slide?.alt).not.toBe('');
    expect(slide?.width).toBeGreaterThan(0);
  });

  it('given the sizes constants, when read, then they are the §18.3.5 strings verbatim', () => {
    expect(HERO_SIZES).toBe('(min-width: 1024px) 640px, (min-width: 768px) 60vw, 100vw');
    // Never a bare `sizes="auto"` — Safari would fetch the largest candidate (§18.3.5).
    expect(LAZY_SIZES).toBe('auto, 100vw');
  });
});
