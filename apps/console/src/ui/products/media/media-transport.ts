'use client';

import type { ActionResult } from '@repo/core/actions';

/**
 * ui/products/media/media-transport — the browser's way IN to the media server (phase 35h). Same
 * thin-route contract 35f/35g use: the panels never import a server action; they POST an envelope to
 * a same-origin thin route and get the action's `{ ok, … }` back verbatim. `credentials:
 * 'same-origin'` so the `__Host-` session cookie rides along and the browser sets `Origin` (CSRF).
 * A 404 is the opaque denial (SEC-236) → the same `NOT_PERMITTED` envelope the action returns.
 *
 * The signing route is the ONE place the vendor is reached; everything else here writes OUR rows.
 * The upload of the bytes themselves does NOT live here — that is `media-uploader` posting straight
 * to Cloudinary, never through our server.
 */

export const SIGN_PATH = '/api/cloudinary/sign';
export const ENQUEUE_PATH = '/api/admin/media/enqueue';
export const MARK_UPLOADED_PATH = '/api/admin/media/mark-uploaded';
export const MARK_FAILED_PATH = '/api/admin/media/mark-failed';
export const MEDIA_UPLOAD_PATH = '/api/admin/media/upload';
export const MEDIA_UPDATE_PATH = '/api/admin/media/update';
export const MEDIA_REORDER_PATH = '/api/admin/media/reorder';
export const MEDIA_DELETE_PATH = '/api/admin/media/delete';

const NOT_PERMITTED = { ok: false, code: 'NOT_PERMITTED', message: "You can't do that." } as const;

/** The signing route's success payload — everything the browser needs to POST to Cloudinary. */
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
};

export type SignResult =
  | { readonly ok: true; readonly signed: SignedUpload }
  /** Cloudinary is not connected yet (`DEGRADED{cloudinary}`) — words still save (35e §2.1). */
  | { readonly ok: false; readonly code: 'MEDIA_UPLOADS_UNAVAILABLE'; readonly message: string }
  | { readonly ok: false; readonly code: 'DENIED'; readonly message: string };

/** Ask the signing route for a signature — `{ productId, clientQueueId }` is ALL it accepts. */
export async function requestSignature(input: {
  readonly productId: string;
  readonly clientQueueId: string;
}): Promise<SignResult> {
  let response: Response;
  try {
    response = await fetch(SIGN_PATH, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
  } catch {
    return { ok: false, code: 'DENIED', message: "That didn't go through. Check your connection and try again." };
  }
  if (response.status === 404) {
    return { ok: false, code: 'DENIED', message: 'You are not signed in. Reload to sign in again.' };
  }
  const payload: unknown = await response.json().catch(() => null);
  if (response.status === 503) {
    const message =
      typeof payload === 'object' && payload !== null && 'message' in payload
        ? String(payload.message)
        : 'Photo uploads are paused because the image service is not connected yet.';
    return { ok: false, code: 'MEDIA_UPLOADS_UNAVAILABLE', message };
  }
  if (!response.ok || typeof payload !== 'object' || payload === null) {
    return { ok: false, code: 'DENIED', message: "That didn't go through. Try again." };
  }
  return { ok: true, signed: payload as SignedUpload };
}

/** POST a mutation envelope to a thin media route; a 404 becomes the opaque `NOT_PERMITTED`. */
export async function postMediaAction<E>(
  path: string,
  payload: Record<string, unknown>,
): Promise<ActionResult<E>> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    return { ok: false, code: 'NETWORK', message: "That didn't go through. Try again." } as unknown as ActionResult<E>;
  }
  if (response.status === 404) return NOT_PERMITTED;
  const payloadJson: unknown = await response.json().catch(() => null);
  if (payloadJson === null) return NOT_PERMITTED;
  return payloadJson as ActionResult<E>;
}

/** A freshly-minted idempotency key for one action call (a retry reuses the caller's, not this). */
export function newIdempotencyKey(): string {
  const globalCrypto = typeof globalThis.crypto === 'undefined' ? undefined : globalThis.crypto;
  if (globalCrypto?.randomUUID !== undefined) return globalCrypto.randomUUID();
  return `idem-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
}

/** A browser-generated `clientQueueId` — the idempotency key of the whole pipeline (35h §2.1). */
export function newClientQueueId(): string {
  const globalCrypto = typeof globalThis.crypto === 'undefined' ? undefined : globalThis.crypto;
  const raw =
    globalCrypto?.randomUUID !== undefined
      ? globalCrypto.randomUUID().replace(/-/g, '')
      : `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  // The signing route pins this into a Cloudinary public_id, so keep it to the safe charset the
  // route's Zod (`[A-Za-z0-9_-]{1,64}`) and `ClientQueueIdSchema` accept.
  return raw.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
}
