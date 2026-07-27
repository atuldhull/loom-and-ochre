import { createHash } from 'node:crypto';

import { MEDIA_MAX_UPLOAD_BYTES } from '@repo/core';

/**
 * adapters/cloudinary/sign — the SIGNED-UPLOAD signature builder (phase 35e §2.1; canon §3: the
 * vendor's name and its crypto live under `adapters/` and nowhere else). The `/api/cloudinary/sign`
 * route is its ONE caller; core never imports it.
 *
 * THE SINGLE MOST DANGEROUS THING IN PHASE 35 (35e §1): a signing endpoint that signs
 * client-supplied parameters is an open upload relay on our Cloudinary account. So the signature
 * is computed over SERVER-CHOSEN parameters ONLY. The route pins the folder, the `public_id`, the
 * stored format, the incoming transformation and the accepted formats; it NEVER signs a
 * client-echoed `folder`, `public_id`, `upload_preset`, `transformation`, `eager` or
 * `notification_url` — it rejects the request outright if one appears. This module only computes
 * the SHA-1 over whatever the route pinned; the "reject unknown keys" rule is the route's Zod.
 */

/**
 * The stored master's format. HEIC/HEIF from an iPhone is converted to JPEG on upload (`format:
 * 'jpg'`), so the DAM never holds a format Safari-only decoders produced (35e §2.1). Delivery
 * derivatives (AVIF/WebP/JPEG) are negotiated later by `<picture>` (phase 8a), never here.
 */
export const CLOUDINARY_UPLOAD_FORMAT = 'jpg';

/**
 * The input formats a browser may hand Cloudinary. A signed upload of anything else is refused by
 * Cloudinary itself — a second wall behind the browser's own accept filter (35h).
 */
export const CLOUDINARY_ALLOWED_FORMATS = 'jpg,jpeg,png,webp,heic,heif';

/**
 * The INCOMING transformation pinned onto the stored master (35e §2.1): explicit sRGB (canon §7.6
 * — an untagged wide-gamut ochre is a return), the top of canon §7.6's 85–90 quality band for the
 * master (delivery derivatives step down per role), and `fl_strip_profile`, which drops the colour
 * profile and the EXIF/GPS metadata block so a customer photo never ships a maker's home
 * coordinates (§6.4, privacy). `f_jpg` completes the HEIC→JPEG conversion.
 */
export const CLOUDINARY_INCOMING_TRANSFORMATION = 'f_jpg,q_90,cs_srgb,fl_strip_profile';

/**
 * The storage folder root. NOT the brand name (D3: never hard-code the brand in logic) — a neutral,
 * stable path segment. Every product's media lands under `products/<productId>/…`, so the folder a
 * signature authorises is derived from the SERVER-verified `productId`, never from the client.
 */
export const CLOUDINARY_FOLDER_ROOT = 'products';

/**
 * The server-chosen upload ceiling, sourced from `core/media` (the one copy both this adapter and
 * `mediaUpload.enqueue` read). Cloudinary's signed-upload API carries no signed per-request byte
 * cap, so it is enforced at enqueue and returned to the browser so 35h can refuse early.
 */
export const CLOUDINARY_MAX_UPLOAD_BYTES = MEDIA_MAX_UPLOAD_BYTES;

/** The folder a given Product's uploads are pinned to. Server-derived from the verified productId. */
export function cloudinaryProductFolder(productId: string): string {
  return `${CLOUDINARY_FOLDER_ROOT}/${productId}`;
}

/**
 * Cloudinary's signature: take the params to be signed, drop empties, sort keys alphabetically,
 * join as `k=v&k2=v2`, append the API secret, SHA-1 the whole string, return the hex digest. This
 * is Cloudinary's documented scheme verbatim; `file`, `cloud_name`, `resource_type`, `api_key` and
 * `signature` are never among the signed params and must not be passed here.
 */
export function signUploadParams(
  params: Readonly<Record<string, string | number>>,
  apiSecret: string,
): string {
  const toSign = Object.entries(params)
    .filter(([, value]) => value !== '' && value !== undefined && value !== null)
    .map(([key, value]) => [key, String(value)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');

  return createHash('sha1').update(`${toSign}${apiSecret}`).digest('hex');
}

/** Everything the browser needs to POST the file straight to Cloudinary. Secrets stay server-side. */
export type SignedUpload = {
  readonly cloudName: string;
  readonly apiKey: string;
  readonly timestamp: number;
  readonly signature: string;
  readonly folder: string;
  readonly publicId: string;
  readonly format: string;
  readonly allowedFormats: string;
  readonly transformation: string;
  readonly maxBytes: number;
  /** The exact set of params covered by the signature — returned so a caller/test can prove it. */
  readonly signedParams: Readonly<Record<string, string | number>>;
};

/**
 * Build a signed direct-upload payload from SERVER-CHOSEN parameters only. The two client-derived
 * values — `productId` (verified server-side to exist and not be soft-deleted) and `clientQueueId`
 * (validated to a safe `[A-Za-z0-9_-]` charset by the route's Zod) — shape the folder and the
 * `public_id`; every other signed param is a server constant. Nothing the client sent beyond those
 * two ever reaches the signature.
 */
export function buildSignedUpload(input: {
  readonly cloudName: string;
  readonly apiKey: string;
  readonly apiSecret: string;
  readonly productId: string;
  readonly clientQueueId: string;
  readonly now: () => Date;
}): SignedUpload {
  const timestamp = Math.floor(input.now().getTime() / 1000);
  const folder = cloudinaryProductFolder(input.productId);
  const publicId = input.clientQueueId;

  // The signed set — SERVER-CHOSEN, in one place, so the signature and the returned payload cannot
  // disagree. `folder`/`public_id` are derived from the two verified client fields; the rest are
  // constants pinned above. There is deliberately no `upload_preset`, no `eager`, no
  // `notification_url` and no client-echoed `transformation`.
  const signedParams: Record<string, string | number> = {
    allowed_formats: CLOUDINARY_ALLOWED_FORMATS,
    folder,
    format: CLOUDINARY_UPLOAD_FORMAT,
    public_id: publicId,
    timestamp,
    transformation: CLOUDINARY_INCOMING_TRANSFORMATION,
  };

  const signature = signUploadParams(signedParams, input.apiSecret);

  return {
    cloudName: input.cloudName,
    apiKey: input.apiKey,
    timestamp,
    signature,
    folder,
    publicId,
    format: CLOUDINARY_UPLOAD_FORMAT,
    allowedFormats: CLOUDINARY_ALLOWED_FORMATS,
    transformation: CLOUDINARY_INCOMING_TRANSFORMATION,
    maxBytes: CLOUDINARY_MAX_UPLOAD_BYTES,
    signedParams,
  };
}
