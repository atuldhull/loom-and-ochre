import { sniffImageKind } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * core/media/magic-bytes — the pure content sniffer (phase 49C §2.2). Magic bytes ONLY: never a
 * filename, never a `Content-Type`, never an extension. These are real container heads, built here
 * as bytes so the fixtures are self-describing and small (no binary files checked in).
 *
 * Proves AC 1 (a `.jpg`-named PHP file sniffs `UNKNOWN`) and AC 2 (an SVG sniffs `SVG`), plus the
 * polyglot contract (head kind, not the tail) and the empty-buffer safety.
 */

/** Build a `Uint8Array` from a list of byte values. */
function bytes(...values: number[]): Uint8Array {
  return Uint8Array.from(values);
}

/** ASCII string → bytes (Latin-1), for the text-shaped fixtures (SVG, PHP). */
function ascii(text: string): Uint8Array {
  return Uint8Array.from([...text].map((c) => c.charCodeAt(0)));
}

/** An ISO-BMFF `ftyp` head for a given four-char brand: [size][ftyp][brand]. */
function ftypHead(brand: string): Uint8Array {
  return Uint8Array.from([
    0x00,
    0x00,
    0x00,
    0x18,
    ...ascii('ftyp'),
    ...ascii(brand),
  ]);
}

describe('sniffImageKind — real container heads', () => {
  it('identifies a JPEG by FF D8 FF', () => {
    expect(sniffImageKind(bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10))).toBe('JPEG');
  });

  it('identifies a PNG by its 8-byte signature', () => {
    expect(sniffImageKind(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00))).toBe('PNG');
  });

  it('identifies a WebP by RIFF….WEBP (and not a bare RIFF/WAV)', () => {
    const webp = Uint8Array.from([
      ...ascii('RIFF'),
      0x24,
      0x00,
      0x00,
      0x00,
      ...ascii('WEBP'),
    ]);
    expect(sniffImageKind(webp)).toBe('WEBP');

    // RIFF with a WAVE form type is audio, not an image → UNKNOWN.
    const wav = Uint8Array.from([...ascii('RIFF'), 0x24, 0, 0, 0, ...ascii('WAVE')]);
    expect(sniffImageKind(wav)).toBe('UNKNOWN');
  });

  it('identifies AVIF and HEIC by their ftyp brand', () => {
    expect(sniffImageKind(ftypHead('avif'))).toBe('AVIF');
    expect(sniffImageKind(ftypHead('avis'))).toBe('AVIF');
    expect(sniffImageKind(ftypHead('heic'))).toBe('HEIC');
    expect(sniffImageKind(ftypHead('heix'))).toBe('HEIC');
    expect(sniffImageKind(ftypHead('mif1'))).toBe('HEIC');
    // A video ftyp brand is not an accepted image.
    expect(sniffImageKind(ftypHead('mp42'))).toBe('UNKNOWN');
  });

  it('identifies an SVG — bare and with an <?xml preamble', () => {
    expect(sniffImageKind(ascii('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe('SVG');
    expect(
      sniffImageKind(ascii('<?xml version="1.0"?>\n<svg width="10" height="10"></svg>')),
    ).toBe('SVG');
  });

  it('sniffs a .jpg-named PHP file as UNKNOWN (AC 1 — the filename is never consulted)', () => {
    // The bytes are a PHP script; the *name* it might arrive under is irrelevant to the sniffer.
    expect(sniffImageKind(ascii('<?php system($_GET["c"]); ?>'))).toBe('UNKNOWN');
    // A `<?=` short-echo opener likewise has no `<svg` and stays UNKNOWN.
    expect(sniffImageKind(ascii('<?= `id` ?>'))).toBe('UNKNOWN');
  });

  it('identifies a JPEG-headed polyglot by its HEAD kind, not its PHP tail', () => {
    const polyglot = Uint8Array.from([
      0xff,
      0xd8,
      0xff,
      0xe0,
      ...ascii('JFIF............'),
      ...ascii('<?php system($_GET["c"]); ?>'),
    ]);
    // Sniffing is identification; acceptance still refuses it (§2.3's re-encode neutralises it).
    expect(sniffImageKind(polyglot)).toBe('JPEG');
  });

  it('returns UNKNOWN for an empty buffer and for random noise — never throws', () => {
    expect(sniffImageKind(new Uint8Array(0))).toBe('UNKNOWN');
    expect(sniffImageKind(bytes(0x00, 0x01, 0x02, 0x03))).toBe('UNKNOWN');
    // A one-byte head that is a JPEG prefix but too short to confirm is UNKNOWN, not a throw.
    expect(sniffImageKind(bytes(0xff))).toBe('UNKNOWN');
  });
});
