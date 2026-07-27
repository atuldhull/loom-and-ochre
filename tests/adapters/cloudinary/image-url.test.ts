import {
  buildCardImageSrcSet,
  buildCardImageUrl,
  buildImageSrcSet,
  buildImageUrl,
  buildVideoStillUrl,
  buildZoomUrl,
  createCloudinaryImageUrlBuilder,
  PLP_CARD_WIDTHS,
} from '@repo/adapter-cloudinary/image-url';
import { IMAGE_PRESET_WIDTHS } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * The ONE image-URL builder: phase 07c's plp-card slice plus phase 8a's per-preset,
 * format-explicit API (PRD §18.3.2–§18.3.4, canon §7.6). The plp-card regression tests are
 * load-bearing — phase 7's `/shop` cards break if they fail.
 */

const input = { cloudName: 'demo-cloud', publicId: 'loom-and-ochre/seed/some-piece/hero' };

/** §18.3.4: no enhancement filter may appear on any product derivative. */
const BANNED_EFFECTS = [
  'e_improve',
  'e_vibrance',
  'e_sharpen',
  'e_unsharp_mask',
  'e_auto_contrast',
];

describe('buildImageUrl — the preset API (phase 8a, PRD §18.3.2–§18.3.4, canon §7.6)', () => {
  it('given a colour-critical gallery-main request, when built, then the URL carries cs_srgb, the explicit format and q_90:444', () => {
    const url = buildImageUrl({
      ...input,
      preset: 'gallery-main',
      width: 1080,
      format: 'avif',
      colourCritical: true,
    });

    expect(url).toBe(
      'https://res.cloudinary.com/demo-cloud/image/upload/c_limit,f_avif,q_90:444,cs_srgb,w_1080/loom-and-ochre/seed/some-piece/hero',
    );
  });

  it('given a non-colour-critical request, when built, then quality is the pinned q_85 — never q_auto', () => {
    const url = buildImageUrl({
      ...input,
      preset: 'gallery-main',
      width: 828,
      format: 'webp',
      colourCritical: false,
    });

    expect(url).toContain('q_85');
    expect(url).not.toContain('q_90');
    expect(url).not.toContain('q_auto');
  });

  it.each(['avif', 'webp', 'jpg'] as const)(
    'given format %s, when built, then the URL carries the explicit f_ param, cs_srgb, and no banned effect',
    (format) => {
      const url = buildImageUrl({
        ...input,
        preset: 'thumb',
        width: 144,
        format,
        colourCritical: false,
      });

      expect(url).toContain(`f_${format}`);
      expect(url).toContain('cs_srgb');
      expect(url).not.toContain('f_auto');
      for (const effect of BANNED_EFFECTS) expect(url).not.toContain(effect);
    },
  );

  it('given f_auto, when requested, then it THROWS — the format is explicit on product media (§18.3.3)', () => {
    expect(() =>
      buildImageUrl({
        ...input,
        preset: 'gallery-main',
        width: 1080,
        format: 'auto' as never,
        colourCritical: true,
      }),
    ).toThrow(/f_auto is banned/);
  });

  it('given q_auto (or any per-call quality), when requested, then it THROWS — quality is pinned by canon §7.6', () => {
    const forged = {
      ...input,
      preset: 'gallery-main',
      width: 1080,
      format: 'jpg',
      colourCritical: true,
      quality: 'auto',
    };

    expect(() => buildImageUrl(forged as never)).toThrow(/quality is pinned/i);
    expect(() => buildImageUrl({ ...forged, quality: 60 } as never)).toThrow(/quality is pinned/i);
  });

  it('given a width off the requested preset allowlist, when built, then it THROWS — even a width valid for another preset', () => {
    // 750 is on no list at all.
    expect(() =>
      buildImageUrl({
        ...input,
        preset: 'gallery-main',
        width: 750,
        format: 'jpg',
        colourCritical: false,
      }),
    ).toThrow(/allowlist/);
    // 320 is a plp-card width — it is NOT a gallery-main width.
    expect(() =>
      buildImageUrl({
        ...input,
        preset: 'gallery-main',
        width: 320,
        format: 'jpg',
        colourCritical: false,
      }),
    ).toThrow(/allowlist/);
    // 2000 is a zoom width — it is NOT a thumb width.
    expect(() =>
      buildImageUrl({
        ...input,
        preset: 'thumb',
        width: 2000,
        format: 'jpg',
        colourCritical: false,
      }),
    ).toThrow(/allowlist/);
  });
});

describe('buildImageSrcSet', () => {
  it('given a preset, when built, then every closed width appears once, ascending, with width descriptors', () => {
    const srcSet = buildImageSrcSet({
      ...input,
      preset: 'gallery-main',
      format: 'avif',
      colourCritical: true,
    });
    const descriptors = srcSet.split(', ').map((entry) => entry.split(' ')[1]);

    expect(descriptors).toEqual(
      IMAGE_PRESET_WIDTHS['gallery-main'].map((width) => `${String(width)}w`),
    );
    expect(IMAGE_PRESET_WIDTHS['gallery-main']).toEqual([640, 828, 1080, 1280, 1600, 2048]);
  });
});

describe('buildZoomUrl — the separate zoom asset (canon §7.6; 8c consumes this)', () => {
  it('given a zoom asset public id, when built, then the URL is width 3000 at colour-critical quality with cs_srgb and an explicit format', () => {
    const url = buildZoomUrl({
      cloudName: 'demo-cloud',
      zoomAssetPublicId: 'loom-and-ochre/seed/some-piece/hero-zoom',
    });

    expect(url).toBe(
      'https://res.cloudinary.com/demo-cloud/image/upload/c_limit,f_jpg,q_90:444,cs_srgb,w_3000/loom-and-ochre/seed/some-piece/hero-zoom',
    );
    expect(IMAGE_PRESET_WIDTHS.zoom).toContain(3000);
  });
});

describe('buildVideoStillUrl — frame extraction, no player (phase 8a AC 5)', () => {
  it('given a video public id, when built, then the URL carries so_0, f_jpg, cs_srgb and a pinned q_ against the video resource type', () => {
    const url = buildVideoStillUrl({
      cloudName: 'demo-cloud',
      cloudinaryPublicId: 'loom-and-ochre/seed/some-piece/process-video',
    });

    expect(url).toBe(
      'https://res.cloudinary.com/demo-cloud/video/upload/c_limit,f_jpg,q_85,cs_srgb,so_0,w_1080/loom-and-ochre/seed/some-piece/process-video',
    );
  });

  it('given an explicit width, when built, then it must be on the gallery-main list — thumb and zoom widths THROW', () => {
    expect(
      buildVideoStillUrl({
        cloudName: 'demo-cloud',
        cloudinaryPublicId: 'a/b',
        width: 640,
      }),
    ).toContain('w_640');
    expect(() =>
      buildVideoStillUrl({ cloudName: 'demo-cloud', cloudinaryPublicId: 'a/b', width: 192 }),
    ).toThrow(/allowlist/);
    expect(() =>
      buildVideoStillUrl({ cloudName: 'demo-cloud', cloudinaryPublicId: 'a/b', width: 4000 }),
    ).toThrow(/allowlist/);
  });
});

describe('createCloudinaryImageUrlBuilder — the core/media port implementation', () => {
  it('given a bound cloud name, when each port method runs, then it matches the standalone builder byte for byte', () => {
    const builder = createCloudinaryImageUrlBuilder({ cloudName: 'demo-cloud' });
    const request = {
      publicId: input.publicId,
      preset: 'gallery-main',
      width: 1280,
      format: 'webp',
      colourCritical: true,
    } as const;

    expect(builder.buildImageUrl(request)).toBe(
      buildImageUrl({ cloudName: 'demo-cloud', ...request }),
    );
    expect(builder.buildImageSrcSet(request)).toBe(
      buildImageSrcSet({ cloudName: 'demo-cloud', ...request }),
    );
    expect(builder.buildZoomUrl('a/zoom')).toBe(
      buildZoomUrl({ cloudName: 'demo-cloud', zoomAssetPublicId: 'a/zoom' }),
    );
    expect(builder.buildVideoStillUrl('a/vid', 828)).toBe(
      buildVideoStillUrl({ cloudName: 'demo-cloud', cloudinaryPublicId: 'a/vid', width: 828 }),
    );
  });
});

describe('buildCardImageUrl — PRD §18.3.2/§18.3.4 (phase 07c contract, unchanged by 8a)', () => {
  it('given an allowlisted width, when built, then the URL pins cs_srgb and q_90 with 4:4:4 chroma — never q_auto, never f_auto', () => {
    const url = buildCardImageUrl({ ...input, width: 640 });

    expect(url).toBe(
      'https://res.cloudinary.com/demo-cloud/image/upload/c_limit,q_90:444,cs_srgb,w_640/loom-and-ochre/seed/some-piece/hero',
    );
    expect(url).toContain('cs_srgb');
    expect(url).not.toContain('q_auto');
    expect(url).not.toContain('f_auto');
  });

  it('given the phase-8a regression pair, when built, then 320 and 1024 both resolve', () => {
    expect(buildCardImageUrl({ ...input, width: 320 })).toContain('w_320');
    expect(buildCardImageUrl({ ...input, width: 1024 })).toContain('w_1024');
  });

  it('given an off-allowlist width, when built, then it THROWS — an off-list width fragments the CDN cache', () => {
    expect(() => buildCardImageUrl({ ...input, width: 641 })).toThrow(/allowlist/);
    expect(() => buildCardImageUrl({ ...input, width: 0 })).toThrow(/allowlist/);
  });

  it('given the shared preset table, when read, then plp-card kept every phase-7 width — additive, never narrowed', () => {
    expect(PLP_CARD_WIDTHS).toEqual([320, 400, 512, 640, 828, 1024]);
    expect(IMAGE_PRESET_WIDTHS['plp-card']).toEqual([320, 400, 512, 640, 828, 1024]);
  });
});

describe('buildCardImageSrcSet', () => {
  it('given a public id, when built, then every closed plp-card width appears once, ascending, with width descriptors', () => {
    const srcSet = buildCardImageSrcSet(input);
    const descriptors = srcSet.split(', ').map((entry) => entry.split(' ')[1]);

    expect(descriptors).toEqual(PLP_CARD_WIDTHS.map((width) => `${String(width)}w`));
  });
});

describe('FR-PDP-008 — colour truth on the image pipeline (phase 10a §2.3)', () => {
  it('given EVERY preset, width and format the builder can emit, when built, then the URL carries explicit cs_srgb and never q_auto or f_auto', () => {
    const presets = Object.keys(IMAGE_PRESET_WIDTHS) as (keyof typeof IMAGE_PRESET_WIDTHS)[];
    const formats = ['avif', 'webp', 'jpg'] as const;
    for (const preset of presets) {
      for (const width of IMAGE_PRESET_WIDTHS[preset]) {
        for (const format of formats) {
          for (const colourCritical of [true, false]) {
            const url = buildImageUrl({
              cloudName: input.cloudName,
              publicId: input.publicId,
              preset,
              width,
              format,
              colourCritical,
            });
            expect(url, url).toContain('cs_srgb');
            expect(url, url).not.toContain('q_auto');
            expect(url, url).not.toContain('f_auto');
          }
        }
      }
    }
  });

  it('given the phase-7 card helpers and the zoom/video-still builders, when built, then the same rule holds', () => {
    for (const width of PLP_CARD_WIDTHS) {
      const url = buildCardImageUrl({ ...input, width });
      expect(url).toContain('cs_srgb');
      expect(url).not.toContain('q_auto');
    }
    expect(buildCardImageSrcSet(input)).not.toContain('q_auto');
    const zoom = buildZoomUrl({
      cloudName: input.cloudName,
      zoomAssetPublicId: `${input.publicId}-zoom`,
    });
    expect(zoom).toContain('cs_srgb');
    expect(zoom).not.toContain('q_auto');
    const still = buildVideoStillUrl({
      cloudName: input.cloudName,
      cloudinaryPublicId: input.publicId,
    });
    expect(still).toContain('cs_srgb');
    expect(still).not.toContain('q_auto');
  });
});
