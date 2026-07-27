import type { MediaRole } from '../catalog/types';

/**
 * core/media/zoom — the zoom-asset DECISION, framework-free (canon §8: no React, no Next, no ORM
 * type, no vendor SDK, no `any`). Phase 35e's `jobs/generate-zoom-asset.ts` reads this to decide
 * whether a `Media` row earns a `zoomAssetPublicId`, and to surface the "too small to zoom" state
 * as a NAMED, structured value rather than a toast string buried in the job (35e §2.4).
 *
 * The URL that DELIVERS the zoom derivative is `adapters/cloudinary`'s `buildZoomUrl` (phase 8a) —
 * a Cloudinary edge transform, never a derivative generated in our own runtime (§18.3.1). This
 * module only decides eligibility and size; it never builds a URL and never names the vendor.
 */

/**
 * §18.3.1 / 35e §2.4: the three roles phase 8's lightbox already assumes a zoom asset on. It is
 * the same trio as `COLOUR_CRITICAL_ROLES` for a reason — these are the shots a collector pinches
 * to inspect brushwork — but it is spelled out separately here because "is it zoomable?" and "does
 * it need q_90:444?" are two different questions that happen to share an answer today.
 */
export const ZOOM_ELIGIBLE_ROLES = [
  'HERO',
  'TEXTURE_MACRO',
  'REVERSE_EDGES_SIGNATURE',
] as const satisfies readonly MediaRole[];

/**
 * §18.3.1 / canon §7.6: the separate zoom asset is 2,000–4,000 px on its long edge. A source whose
 * long edge is under 2,000 px cannot be zoomed usefully — Cloudinary's `c_limit` never upscales a
 * master, so a 3,000 px request against a 1,200 px source would just re-serve 1,200 px, which is
 * not a zoom. We leave `zoomAssetPublicId` NULL and say so honestly.
 */
export const ZOOM_MIN_LONG_EDGE_PX = 2000;
export const ZOOM_MAX_LONG_EDGE_PX = 4000;

/**
 * The line 35h renders when a zoom-eligible shot is too small (35e §2.4). Emitted as part of the
 * structured `ZoomDecision` below, never thrown and never a bare toast — a job that hid this in a
 * log would leave Aarti wondering why her hero photo has no zoom.
 */
export const ZOOM_TOO_SMALL_MESSAGE =
  'This photo is too small to zoom. Collectors zoom. Re-shoot it larger if you can.';

/**
 * What the zoom job decided for one `Media` row. `NOT_ELIGIBLE` (a role that never zooms) and
 * `TOO_SMALL` (an eligible role below the floor) both leave `zoomAssetPublicId` NULL — a null zoom
 * asset is a normal state, not a failure (phase 8 §2.6). `ELIGIBLE` is the only branch that writes.
 */
export type ZoomDecision =
  | { readonly status: 'NOT_ELIGIBLE' }
  | { readonly status: 'TOO_SMALL'; readonly longEdgePx: number; readonly message: string }
  | { readonly status: 'ELIGIBLE'; readonly longEdgePx: number };

/** Is this one of the three roles that carry a zoom asset (§18.3.1)? */
export function isZoomEligibleRole(role: MediaRole): boolean {
  return (ZOOM_ELIGIBLE_ROLES as readonly MediaRole[]).includes(role);
}

/**
 * Decide the zoom asset for a `Media` row from its role and pixel dimensions. Pure — no clock, no
 * IO, no vendor. The long edge is `max(width, height)`; a non-eligible role short-circuits before
 * the size is even consulted, so a small `PACKAGING` shot is `NOT_ELIGIBLE`, never `TOO_SMALL`.
 */
export function decideZoomAsset(input: {
  readonly role: MediaRole;
  readonly width: number;
  readonly height: number;
}): ZoomDecision {
  if (!isZoomEligibleRole(input.role)) {
    return { status: 'NOT_ELIGIBLE' };
  }

  const longEdgePx = Math.max(input.width, input.height);
  if (longEdgePx < ZOOM_MIN_LONG_EDGE_PX) {
    return { status: 'TOO_SMALL', longEdgePx, message: ZOOM_TOO_SMALL_MESSAGE };
  }

  return { status: 'ELIGIBLE', longEdgePx };
}
