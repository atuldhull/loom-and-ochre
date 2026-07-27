/**
 * core/media/upload-policy — the VENDOR-NEUTRAL upload policy, framework-free (canon §8: no
 * vendor SDK, no `any`, no `process.env`, no HTTP). The Cloudinary-specific transformation strings
 * live in `adapters/cloudinary`; the numbers a surface is held to live HERE, in `core/`, so neither
 * the adapter nor the write path keeps its own copy.
 *
 * **Phase 49C** turned this from a single byte constant into the UP-6 policy table: per-surface size
 * and count limits, the accepted image kinds, storage folder and visibility, and the shared
 * dimension / megapixel guards that stop a decompression bomb. It also carries the ONE pure
 * acceptance check the confirm step runs before a `Media` row is written (`checkUploadedImage`).
 */

/**
 * The image kinds we ACCEPT as an upload master (UP-5). Uppercase and source-shaped — distinct from
 * `ImageFormat` in `ports.ts`, which is the lowercase set of DELIVERY formats (`avif`/`webp`/`jpg`)
 * a `<picture>` negotiates. `SVG` is deliberately NOT an `ImageKind`: it is never an accepted master
 * on any surface (an SVG is script, UP-5), so the sniffer returns it as its own token and the policy
 * refuses it.
 */
export type ImageKind = 'JPEG' | 'PNG' | 'WEBP' | 'AVIF' | 'HEIC';

/**
 * The four surfaces that accept an upload (UP-6). Only `ADMIN_MEDIA` has a route in M1 — the review,
 * commission and return surfaces are M2/M4 and have no upload flow yet — but the table carries all
 * four so each is governed the moment its feature ships, with no second copy of the numbers.
 */
export type UploadSurface =
  | 'REVIEW_PHOTO'
  | 'COMMISSION_REFERENCE'
  | 'RETURN_DAMAGE'
  | 'ADMIN_MEDIA';

/** One surface's complete upload policy (UP-6). Every field is data; there is no behaviour here. */
export type UploadPolicy = {
  /** The largest one file may be, in bytes. Baked into the signed upload and re-asserted server-side. */
  readonly maxBytes: number;
  /** The most files this surface may hold (per review / per brief / per Product). */
  readonly maxCount: number;
  /** The accepted master kinds. SVG is absent from every surface (UP-5). */
  readonly formats: readonly ImageKind[];
  /** The neutral storage-folder root (never the brand name, D3). */
  readonly folder: string;
  /** `PRIVATE` ⇒ served only by a short-lived signed URL, authorised per request (UP-9). */
  readonly visibility: 'PUBLIC' | 'PRIVATE';
  /** The shortest edge a real photo has; smaller is a thumbnail or an accident (UP-6). */
  readonly minPx: number;
  /** The longest edge we will process; larger is refused before it is decoded (UP-6). */
  readonly maxPx: number;
  /** The decompression-bomb guard: width × height, in megapixels (UP-6). */
  readonly maxMegapixels: number;
};

/** One mebibyte, so the numbers below read as their UP-6 "MB" values against binary sizes. */
const MB = 1024 * 1024;

/**
 * The shared pixel guards (UP-6), the same on every surface. `maxMegapixels = 100` is the
 * decompression-bomb wall — a 12 000 × 9 000 file is only 108 MP, so a hostile image can exceed the
 * megapixel budget while each edge is under `maxPx`; both bounds are checked, not one.
 */
export const UPLOAD_MIN_PX = 400;
export const UPLOAD_MAX_PX = 12_000;
export const UPLOAD_MAX_MEGAPIXELS = 100;

/** The five kinds every surface accepts (UP-5). SVG is never here. */
const ACCEPTED_FORMATS: readonly ImageKind[] = ['JPEG', 'PNG', 'WEBP', 'AVIF', 'HEIC'];

/**
 * The UP-6 table, verbatim. A checked-in expectation test (`tests/core/media/upload-policy.test.ts`)
 * pins every number, so a future edit to a limit fails a test rather than sliding silently.
 *
 *   review          ≤ 10 MB × 4   PUBLIC   (shows on the PDP)
 *   commission ref   ≤ 15 MB × 8   PRIVATE  (a customer's room/reference photos, UP-9)
 *   return damage    ≤ 10 MB × 6   PRIVATE  (a customer's damaged-goods photos, UP-9)
 *   admin media      ≤ 40 MB × 24  PUBLIC   (a camera master for a Product)
 */
const POLICY: Readonly<Record<UploadSurface, UploadPolicy>> = {
  REVIEW_PHOTO: {
    maxBytes: 10 * MB,
    maxCount: 4,
    formats: ACCEPTED_FORMATS,
    folder: 'reviews',
    visibility: 'PUBLIC',
    minPx: UPLOAD_MIN_PX,
    maxPx: UPLOAD_MAX_PX,
    maxMegapixels: UPLOAD_MAX_MEGAPIXELS,
  },
  COMMISSION_REFERENCE: {
    maxBytes: 15 * MB,
    maxCount: 8,
    formats: ACCEPTED_FORMATS,
    folder: 'commissions',
    visibility: 'PRIVATE',
    minPx: UPLOAD_MIN_PX,
    maxPx: UPLOAD_MAX_PX,
    maxMegapixels: UPLOAD_MAX_MEGAPIXELS,
  },
  RETURN_DAMAGE: {
    maxBytes: 10 * MB,
    maxCount: 6,
    formats: ACCEPTED_FORMATS,
    folder: 'returns',
    visibility: 'PRIVATE',
    minPx: UPLOAD_MIN_PX,
    maxPx: UPLOAD_MAX_PX,
    maxMegapixels: UPLOAD_MAX_MEGAPIXELS,
  },
  ADMIN_MEDIA: {
    maxBytes: 40 * MB,
    maxCount: 24,
    formats: ACCEPTED_FORMATS,
    // The admin master lands under `products/<productId>/…`; the folder ROOT matches
    // `adapters/cloudinary/sign`'s `CLOUDINARY_FOLDER_ROOT` (that adapter names the vendor, this
    // names only the neutral path segment).
    folder: 'products',
    visibility: 'PUBLIC',
    minPx: UPLOAD_MIN_PX,
    maxPx: UPLOAD_MAX_PX,
    maxMegapixels: UPLOAD_MAX_MEGAPIXELS,
  },
};

/** The one policy a surface is held to (UP-6). Pure lookup; the union makes an unknown surface a
 *  compile error, so there is no runtime "unknown surface" branch to get wrong. */
export function policyFor(surface: UploadSurface): UploadPolicy {
  return POLICY[surface];
}

/**
 * The server-chosen maximum size of ONE admin master, in bytes, as WIRED into `mediaUpload.enqueue`
 * today (35e §2.1). It is a **deliberately stricter** wall than UP-6's 40 MB `ADMIN_MEDIA` ceiling —
 * ~25 MB is generous headroom for a high-resolution painting scan while refusing a runaway file, and
 * a stricter cap is never a security regression. Kept a named constant (not derived from `policyFor`)
 * so the enqueue Zod and the signing adapter share ONE number without silently loosening to 40 MB.
 *
 * FLAGGED (49C): the enqueue ceiling (this constant, 25 MB) and `policyFor('ADMIN_MEDIA').maxBytes`
 * (40 MB, faithful to UP-6) are two different numbers on purpose. Unifying them — either raising the
 * enqueue wall to 40 MB or amending UP-6 — is a Lead-PM call, not a silent edit here.
 */
export const MEDIA_MAX_UPLOAD_BYTES = 25 * MB;

/** Why an uploaded image was refused on the confirm step (UP-5/UP-6). Each maps to honest copy. */
export type UploadRejectionReason =
  | 'NOT_AN_IMAGE'
  | 'FORMAT_NOT_ALLOWED'
  | 'TOO_FEW_PIXELS'
  | 'TOO_MANY_PIXELS'
  | 'TOO_MANY_MEGAPIXELS';

/** A refusal: the machine reason and the first-person line a panel announces (`role="status"`). */
export type UploadRejection = {
  readonly reason: UploadRejectionReason;
  readonly message: string;
};

/** Honest, specific, first-person copy per reason (UP: "never a blank error, never a stack trace"). */
function rejectionCopy(reason: UploadRejectionReason, policy: UploadPolicy): string {
  switch (reason) {
    case 'NOT_AN_IMAGE':
      return 'That file is not an image I can read. Upload a JPEG, PNG or WebP photo of the piece.';
    case 'FORMAT_NOT_ALLOWED':
      return 'I can’t take that kind of file here — SVG and other non-photo formats are not allowed. Upload a JPEG, PNG or WebP photo.';
    case 'TOO_FEW_PIXELS':
      return `That image is too small — it needs to be at least ${policy.minPx} pixels on its shortest side. Upload a larger photo.`;
    case 'TOO_MANY_PIXELS':
      return `That image is too large to process — keep it under ${policy.maxPx.toLocaleString('en')} pixels on its longest side, then try again.`;
    case 'TOO_MANY_MEGAPIXELS':
      return 'That image is too large to process safely. Export it at a smaller resolution and upload it again.';
  }
}

/**
 * THE ONE pure acceptance check the confirm step runs BEFORE a `Media` row is written (UP-5/UP-6,
 * 49C §2.3 "the lock behind the signature's fence"). Returns `null` when the image is acceptable, or
 * a typed `UploadRejection` — never throws, so the caller decides how to surface it.
 *
 * DIMENSION and MEGAPIXEL are always checked against server-known width/height. FORMAT is checked
 * ONLY when a magic-byte `sniffed` kind is supplied: in M1's direct-to-Cloudinary flow the server
 * never holds the bytes on the confirm step, so no sniff is available there and the signed
 * `allowed_formats` fence + the pinned `format: jpg` re-encode are what bound the format (35e). The
 * moment a byte-bearing path exists (a server-proxied upload, or a fetch-back verification), pass
 * `sniffImageKind(head)` here and the format wall is enforced belt-and-braces with the fence.
 */
export function checkUploadedImage(input: {
  readonly surface: UploadSurface;
  readonly width: number;
  readonly height: number;
  readonly sniffed?: ImageKind | 'SVG' | 'UNKNOWN';
}): UploadRejection | null {
  const policy = policyFor(input.surface);

  // FORMAT — only when a real magic-byte sniff is available (never the filename, never a header).
  if (input.sniffed !== undefined) {
    if (input.sniffed === 'UNKNOWN') {
      return { reason: 'NOT_AN_IMAGE', message: rejectionCopy('NOT_AN_IMAGE', policy) };
    }
    if (input.sniffed === 'SVG' || !policy.formats.includes(input.sniffed)) {
      return { reason: 'FORMAT_NOT_ALLOWED', message: rejectionCopy('FORMAT_NOT_ALLOWED', policy) };
    }
  }

  // A non-positive dimension is "not a decodable image" — the same answer as an unreadable file.
  if (
    !Number.isInteger(input.width) ||
    !Number.isInteger(input.height) ||
    input.width <= 0 ||
    input.height <= 0
  ) {
    return { reason: 'NOT_AN_IMAGE', message: rejectionCopy('NOT_AN_IMAGE', policy) };
  }

  const shortEdge = Math.min(input.width, input.height);
  const longEdge = Math.max(input.width, input.height);

  if (shortEdge < policy.minPx) {
    return { reason: 'TOO_FEW_PIXELS', message: rejectionCopy('TOO_FEW_PIXELS', policy) };
  }
  if (longEdge > policy.maxPx) {
    return { reason: 'TOO_MANY_PIXELS', message: rejectionCopy('TOO_MANY_PIXELS', policy) };
  }
  // Megapixels: computed from width × height, so a file under `maxPx` on both edges can still be
  // refused as a decompression bomb (e.g. 12 000 × 9 000 = 108 MP > 100).
  const megapixels = (input.width * input.height) / 1_000_000;
  if (megapixels > policy.maxMegapixels) {
    return { reason: 'TOO_MANY_MEGAPIXELS', message: rejectionCopy('TOO_MANY_MEGAPIXELS', policy) };
  }

  return null;
}
