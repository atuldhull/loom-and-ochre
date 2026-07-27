import type { ImageKind } from './upload-policy';

/**
 * core/media/magic-bytes — a pure content sniffer (phase 49C §2.2). It reads the LEADING BYTES of a
 * file and nothing else: never the filename, never the client's `Content-Type`, never an extension
 * (`_context.md` §6 rule 3 — never trust the client). A `.jpg`-named PHP script therefore sniffs
 * `UNKNOWN` and is refused; an SVG (which is script, UP-5) sniffs `SVG` and is refused on every
 * customer surface.
 *
 * POLYGLOT: a file whose HEAD is a valid image and whose TAIL is a script is identified by its HEAD
 * KIND (a JPEG-headed polyglot returns `JPEG`). Sniffing is identification, not acceptance — the
 * acceptance decision still refuses a polyglot, because §2.3's re-encode to our own derivative is
 * what neutralises the appended payload. This module only names what the head is.
 *
 * Framework-free: bytes in, a token out. No Buffer, no Node APIs — a `Uint8Array` so it runs on the
 * edge and in the browser alike.
 */

/** ASCII compare `bytes[offset..]` against `ascii`, byte for byte. False if the head is too short. */
function matchesAt(bytes: Uint8Array, offset: number, ascii: string): boolean {
  if (offset + ascii.length > bytes.length) return false;
  for (let i = 0; i < ascii.length; i += 1) {
    if (bytes[offset + i] !== ascii.charCodeAt(i)) return false;
  }
  return true;
}

/** Compare a run of raw byte values at an offset (for signatures with non-printable bytes). */
function bytesEqualAt(bytes: Uint8Array, offset: number, expected: readonly number[]): boolean {
  if (offset + expected.length > bytes.length) return false;
  for (let i = 0; i < expected.length; i += 1) {
    if (bytes[offset + i] !== expected[i]) return false;
  }
  return true;
}

/** The four ISO-BMFF (`ftyp`) brands we treat as AVIF. */
const AVIF_BRANDS: ReadonlySet<string> = new Set(['avif', 'avis']);

/**
 * The HEIC/HEIF brands. `mif1`/`msf1` are the generic HEIF brands an iPhone still may write; we map
 * them to `HEIC` because the signed upload converts every accepted master to JPEG anyway (35e), so
 * the only thing that matters here is "an ISO-BMFF image container", not the exact HEIF flavour.
 */
const HEIC_BRANDS: ReadonlySet<string> = new Set([
  'heic',
  'heix',
  'hevc',
  'hevx',
  'heim',
  'heis',
  'hevm',
  'hevs',
  'mif1',
  'msf1',
]);

/** Decode four bytes at an offset as an ASCII brand (`''` if the head is too short). */
function brandAt(bytes: Uint8Array, offset: number): string {
  if (offset + 4 > bytes.length) return '';
  let out = '';
  for (let i = 0; i < 4; i += 1) out += String.fromCharCode(bytes[offset + i]!);
  return out;
}

/**
 * Sniff the image kind from a file's leading bytes — magic bytes ONLY. Returns one of the accepted
 * `ImageKind`s, `'SVG'` (rejected on customer surfaces, UP-5), or `'UNKNOWN'` (a PHP script, a text
 * file, an empty buffer — anything not a recognised image container). Never throws.
 */
export function sniffImageKind(head: Uint8Array): ImageKind | 'SVG' | 'UNKNOWN' {
  if (head.length === 0) return 'UNKNOWN';

  // JPEG — FF D8 FF. (A JPEG-headed polyglot lands here: head kind, per the module contract.)
  if (bytesEqualAt(head, 0, [0xff, 0xd8, 0xff])) return 'JPEG';

  // PNG — the 8-byte signature.
  if (bytesEqualAt(head, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'PNG';

  // WebP — RIFF container with a `WEBP` form type at offset 8 (RIFF alone is also WAV/AVI).
  if (matchesAt(head, 0, 'RIFF') && matchesAt(head, 8, 'WEBP')) return 'WEBP';

  // ISO-BMFF (`ftyp` box at offset 4) — AVIF and HEIC share the container; the brand distinguishes.
  if (matchesAt(head, 4, 'ftyp')) {
    const brand = brandAt(head, 8).toLowerCase();
    if (AVIF_BRANDS.has(brand)) return 'AVIF';
    if (HEIC_BRANDS.has(brand)) return 'HEIC';
    // An `ftyp` box of some other brand (mp4/mov/…) is not an image we accept.
    return 'UNKNOWN';
  }

  // SVG — text, not a binary signature. Scan a bounded prefix as Latin-1 for a `<svg` tag; this also
  // catches `<?xml …?>` preambles that precede the root `<svg>`. A `<?php`/`<?=` opener has no
  // `<svg`, so it stays UNKNOWN. Bounded to the first 1 KiB so a huge head is not fully scanned.
  const svgScanLimit = Math.min(head.length, 1024);
  let text = '';
  for (let i = 0; i < svgScanLimit; i += 1) text += String.fromCharCode(head[i]!);
  if (text.toLowerCase().includes('<svg')) return 'SVG';

  return 'UNKNOWN';
}
