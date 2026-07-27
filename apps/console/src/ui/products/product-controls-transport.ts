import type { ActionResult } from '@repo/core/actions';
import type { PriceGuardVerdict } from '@repo/core/pricing';

/**
 * The product editor's transport for the phase-35g CEREMONY controls — Publish / Unpublish /
 * Schedule / Archive (35c/35d), the guarded slug change (35d) and the phase-33 price flow. The panel
 * components never import a server action directly; they POST an envelope to the thin route and get
 * the action's `{ ok, ... }` result back verbatim (34d's contract — the consumer wires the transport).
 *
 * Same-origin `fetch` so the browser sets `Origin` (the CSRF check) and the `__Host-` session cookie
 * rides along. A 404 is the opaque denial (SEC-236), surfaced as the same `NOT_PERMITTED` envelope
 * the action itself would return — the only honest thing a screen can do with it is reload to /signin.
 */

export const PUBLISH_PATH = '/api/admin/product/publish';
export const UNPUBLISH_PATH = '/api/admin/product/unpublish';
export const SCHEDULE_PATH = '/api/admin/product/schedule';
export const ARCHIVE_PATH = '/api/admin/product/archive';
export const SLUG_PATH = '/api/admin/product/slug';
export const PRICE_PATH = '/api/admin/product/price';
export const PRICE_PREVIEW_PATH = '/api/admin/product/price/preview';

/** The `product.previewPriceChange` READ result (phase 33b), as it crosses the wire. */
export type PricePreview =
  | { readonly ok: true; readonly verdict: PriceGuardVerdict; readonly intentToken: string; readonly version: number }
  | {
      readonly ok: false;
      readonly code: 'PRICE_NOT_POSITIVE' | 'PRICE_UNCHANGED' | 'CURRENCY_UNPRICED';
      readonly message: string;
    };

/** `defineQuery`'s envelope around the preview. */
export type PricePreviewResult =
  | { readonly ok: true; readonly data: PricePreview }
  | {
      readonly ok: false;
      readonly code: 'NOT_PERMITTED' | 'INVALID_INPUT' | 'RATE_LIMITED';
      readonly message: string;
    };

const NOT_PERMITTED = { ok: false, code: 'NOT_PERMITTED', message: "You can't do that." } as const;

/** POST a mutation envelope to a thin action route; a 404 becomes the opaque `NOT_PERMITTED`. */
export async function postProductAction<E>(
  path: string,
  payload: Record<string, unknown>,
): Promise<ActionResult<E>> {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (response.status === 404) return NOT_PERMITTED;
  return (await response.json()) as ActionResult<E>;
}

/** POST a price-preview envelope; a 404 becomes the opaque `NOT_PERMITTED`. */
export async function postPricePreview(
  payload: Record<string, unknown>,
): Promise<PricePreviewResult> {
  const response = await fetch(PRICE_PREVIEW_PATH, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (response.status === 404) return NOT_PERMITTED;
  return (await response.json()) as PricePreviewResult;
}
