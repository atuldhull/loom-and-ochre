import {
  checkUploadedImage,
  MEDIA_MAX_UPLOAD_BYTES,
  policyFor,
  UPLOAD_MAX_MEGAPIXELS,
  UPLOAD_MAX_PX,
  UPLOAD_MIN_PX,
} from '@repo/core';
import type { UploadSurface } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * core/media/upload-policy — the UP-6 policy table and the pure confirm-step acceptance check
 * (phase 49C §2.1/§2.3). A checked-in expectation table: a future edit to any limit fails HERE
 * rather than sliding silently into production.
 */

const MB = 1024 * 1024;

describe('policyFor — the UP-6 table, verbatim', () => {
  // [surface, maxBytes, maxCount, visibility]
  it.each<[UploadSurface, number, number, 'PUBLIC' | 'PRIVATE']>([
    ['REVIEW_PHOTO', 10 * MB, 4, 'PUBLIC'],
    ['COMMISSION_REFERENCE', 15 * MB, 8, 'PRIVATE'],
    ['RETURN_DAMAGE', 10 * MB, 6, 'PRIVATE'],
    ['ADMIN_MEDIA', 40 * MB, 24, 'PUBLIC'],
  ])('%s carries UP-6 limits', (surface, maxBytes, maxCount, visibility) => {
    const policy = policyFor(surface);
    expect(policy.maxBytes).toBe(maxBytes);
    expect(policy.maxCount).toBe(maxCount);
    expect(policy.visibility).toBe(visibility);
    // Every surface shares the same pixel guards.
    expect(policy.minPx).toBe(UPLOAD_MIN_PX);
    expect(policy.maxPx).toBe(UPLOAD_MAX_PX);
    expect(policy.maxMegapixels).toBe(UPLOAD_MAX_MEGAPIXELS);
  });

  it('the shared pixel guards are UP-6 (400 / 12000 / 100)', () => {
    expect(UPLOAD_MIN_PX).toBe(400);
    expect(UPLOAD_MAX_PX).toBe(12_000);
    expect(UPLOAD_MAX_MEGAPIXELS).toBe(100);
  });

  it('SVG is accepted on NO surface (UP-5) — no surface lists it as a format', () => {
    for (const surface of [
      'REVIEW_PHOTO',
      'COMMISSION_REFERENCE',
      'RETURN_DAMAGE',
      'ADMIN_MEDIA',
    ] as const) {
      const formats: readonly string[] = policyFor(surface).formats;
      expect(formats).not.toContain('SVG');
      expect(formats).toEqual(['JPEG', 'PNG', 'WEBP', 'AVIF', 'HEIC']);
    }
  });

  it('COMMISSION_REFERENCE and RETURN_DAMAGE are PRIVATE; REVIEW/ADMIN are PUBLIC', () => {
    expect(policyFor('COMMISSION_REFERENCE').visibility).toBe('PRIVATE');
    expect(policyFor('RETURN_DAMAGE').visibility).toBe('PRIVATE');
    expect(policyFor('REVIEW_PHOTO').visibility).toBe('PUBLIC');
    expect(policyFor('ADMIN_MEDIA').visibility).toBe('PUBLIC');
  });

  it('the wired enqueue ceiling is a deliberately stricter 25 MiB (flagged divergence from UP-6 40 MB)', () => {
    expect(MEDIA_MAX_UPLOAD_BYTES).toBe(25 * MB);
    expect(MEDIA_MAX_UPLOAD_BYTES).toBeLessThan(policyFor('ADMIN_MEDIA').maxBytes);
  });
});

describe('checkUploadedImage — the confirm-step acceptance check', () => {
  it('accepts a normal camera master (3000 × 2400)', () => {
    expect(
      checkUploadedImage({ surface: 'ADMIN_MEDIA', width: 3000, height: 2400 }),
    ).toBeNull();
  });

  it('refuses an over-maxPx image (20 000 px) as TOO_MANY_PIXELS (AC 3)', () => {
    const rejection = checkUploadedImage({ surface: 'ADMIN_MEDIA', width: 20_000, height: 3000 });
    expect(rejection?.reason).toBe('TOO_MANY_PIXELS');
    expect(rejection?.message.length).toBeGreaterThan(0);
  });

  it('refuses a decompression bomb under maxPx on both edges (12 000 × 9 000 = 108 MP) (AC 5)', () => {
    const rejection = checkUploadedImage({ surface: 'ADMIN_MEDIA', width: 12_000, height: 9_000 });
    expect(rejection?.reason).toBe('TOO_MANY_MEGAPIXELS');
  });

  it('refuses a sub-minPx thumbnail (100 × 100) as TOO_FEW_PIXELS', () => {
    expect(checkUploadedImage({ surface: 'ADMIN_MEDIA', width: 100, height: 100 })?.reason).toBe(
      'TOO_FEW_PIXELS',
    );
  });

  it('treats a non-positive / non-integer dimension as NOT_AN_IMAGE', () => {
    expect(checkUploadedImage({ surface: 'ADMIN_MEDIA', width: 0, height: 500 })?.reason).toBe(
      'NOT_AN_IMAGE',
    );
    expect(checkUploadedImage({ surface: 'ADMIN_MEDIA', width: 500.5, height: 500 })?.reason).toBe(
      'NOT_AN_IMAGE',
    );
  });

  describe('format check — only when a magic-byte sniff is supplied', () => {
    it('refuses SVG as FORMAT_NOT_ALLOWED (AC 2)', () => {
      expect(
        checkUploadedImage({ surface: 'REVIEW_PHOTO', width: 800, height: 600, sniffed: 'SVG' })
          ?.reason,
      ).toBe('FORMAT_NOT_ALLOWED');
    });

    it('refuses an UNKNOWN sniff (a .jpg-named PHP file) as NOT_AN_IMAGE (AC 1)', () => {
      expect(
        checkUploadedImage({ surface: 'ADMIN_MEDIA', width: 800, height: 600, sniffed: 'UNKNOWN' })
          ?.reason,
      ).toBe('NOT_AN_IMAGE');
    });

    it('accepts an allowed sniffed kind (JPEG)', () => {
      expect(
        checkUploadedImage({ surface: 'ADMIN_MEDIA', width: 800, height: 600, sniffed: 'JPEG' }),
      ).toBeNull();
    });
  });
});
