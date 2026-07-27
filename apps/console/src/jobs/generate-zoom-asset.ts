import 'server-only';

import { decideZoomAsset } from '@repo/core';
import type { Tx } from '@repo/core/actions';
import {
  readMediaZoomFacts,
  setMediaZoomAssetPublicId,
} from '@repo/db/repositories/media';

import { consoleDatabase } from '../server/database';

/**
 * jobs/generate-zoom-asset — the idempotent, mediaId-KEYED zoom-asset derivation (phase 35e §2.4;
 * §18.3.1, canon §7.6).
 *
 * For a `Media` whose role is one of the three zoom-eligible shots (HERO / TEXTURE_MACRO /
 * REVERSE_EDGES_SIGNATURE — phase 8's lightbox assumes a zoom asset on all three) and whose source
 * long edge is ≥ 2,000 px, it records the zoom asset by writing `Media.zoomAssetPublicId`. The
 * 2,000–4,000 px sRGB q_85–90 derivative is DELIVERED by `adapters/cloudinary`'s `buildZoomUrl`
 * (phase 8a) at the Cloudinary edge — we never generate a derivative at request time in our own
 * runtime (§18.3.1), so the stored value is simply the source public id the delivery URL derives
 * from. This job names no vendor; the URL builder is the only place "cloudinary" appears.
 *
 * THE TWO PROPERTIES THAT MATTER:
 *  1. **Non-blocking. A NULL `zoomAssetPublicId` is a normal state, not a failure** (phase 8 §2.6).
 *     A non-eligible role and a too-small source both leave it NULL. The too-small case is
 *     surfaced as a NAMED, structured `ZoomDecision` from `core/media` (35h renders the line
 *     "This photo is too small to zoom…"), derivable at any time from the persisted width/height
 *     and role — never a toast string buried here.
 *  2. **Idempotent, keyed by mediaId.** A row whose `zoomAssetPublicId` is already set is left
 *     untouched — a second run writes nothing new.
 *
 * **There is no Inngest runtime on disk** (exactly as `jobs/publish-scheduled-product.ts` found),
 * so this is a PLAIN idempotent function. `applyGenerateZoomAsset(tx, mediaId)` runs inside a
 * caller-supplied transaction — `media.upload` calls it in its OWN transaction so the derivation is
 * atomic with the insert and sees the row it just wrote. `generateZoomAsset(mediaId)` opens its own
 * transaction for the deferred Inngest trigger and for manual replay. When Inngest lands (phase 27's
 * mechanism), its function calls `generateZoomAsset(mediaId)` unchanged, keyed on `mediaId`.
 */

/** What one run did. Every branch but `WRITTEN` leaves `zoomAssetPublicId` as it was. */
export type ZoomJobOutcome =
  | { readonly result: 'WRITTEN'; readonly mediaId: string; readonly zoomAssetPublicId: string }
  /** Idempotent no-op: the asset was already recorded on a previous run. */
  | { readonly result: 'ALREADY_SET'; readonly mediaId: string; readonly zoomAssetPublicId: string }
  /** A zoom-eligible role whose source is below the 2,000 px floor — the NAMED "too small" state. */
  | { readonly result: 'TOO_SMALL'; readonly mediaId: string; readonly longEdgePx: number; readonly message: string }
  /** A role that never carries a zoom asset (§18.3.1). */
  | { readonly result: 'NOT_ELIGIBLE'; readonly mediaId: string }
  /** The Media row is missing or soft-deleted — nothing to do (idempotent no-op). */
  | { readonly result: 'MISSING'; readonly mediaId: string };

/**
 * The job's core logic, over a caller-supplied transaction. Reads the row's role and dimensions,
 * asks `core/media`'s pure `decideZoomAsset`, and writes `zoomAssetPublicId` only when the row is
 * eligible, large enough, and not already set.
 */
export async function applyGenerateZoomAsset(tx: Tx, mediaId: string): Promise<ZoomJobOutcome> {
  const facts = await readMediaZoomFacts(tx, mediaId);
  if (facts === null) {
    return { result: 'MISSING', mediaId };
  }

  const decision = decideZoomAsset({
    role: facts.role,
    width: facts.width,
    height: facts.height,
  });

  if (decision.status === 'NOT_ELIGIBLE') {
    return { result: 'NOT_ELIGIBLE', mediaId };
  }

  if (decision.status === 'TOO_SMALL') {
    // Leave zoomAssetPublicId NULL and report the structured state (35h renders the line).
    return { result: 'TOO_SMALL', mediaId, longEdgePx: decision.longEdgePx, message: decision.message };
  }

  // ELIGIBLE and large enough. Idempotent: if the asset is already recorded, write nothing.
  if (facts.zoomAssetPublicId !== null) {
    return { result: 'ALREADY_SET', mediaId, zoomAssetPublicId: facts.zoomAssetPublicId };
  }

  // The delivery URL (`buildZoomUrl`, phase 8a) derives the 2,000–4,000 px asset from the source
  // public id at the Cloudinary edge — so the recorded zoom asset IS the source public id.
  const zoomAssetPublicId = facts.cloudinaryPublicId;
  await setMediaZoomAssetPublicId(tx, { mediaId, zoomAssetPublicId });
  return { result: 'WRITTEN', mediaId, zoomAssetPublicId };
}

/** The seams a spec (or the deferred Inngest wrapper) replaces. Production uses the real unpooled
 *  transaction — canon, for the row lock — exactly like `jobs/publish-scheduled-product.ts`. */
export type GenerateZoomAssetDeps = {
  readonly transaction: <T>(run: (tx: Tx) => Promise<T>) => Promise<T>;
};

const DEFAULT_DEPS: GenerateZoomAssetDeps = {
  transaction: (run) => consoleDatabase.dbUnpooled.transaction((tx) => run(tx as unknown as Tx)),
};

/**
 * The standalone entry, keyed by `mediaId`. Opens its own transaction and runs the core logic. This
 * is what the deferred Inngest trigger fires and what a manual replay / a spec calls; it never
 * throws for a business outcome (a too-small source is a normal `ZoomJobOutcome`, not an error).
 */
export async function generateZoomAsset(
  mediaId: string,
  overrides: Partial<GenerateZoomAssetDeps> = {},
): Promise<ZoomJobOutcome> {
  const deps: GenerateZoomAssetDeps = { ...DEFAULT_DEPS, ...overrides };
  return deps.transaction((tx) => applyGenerateZoomAsset(tx, mediaId));
}
