'use client';

import type { MediaRole } from '@repo/core';
import { useCallback, useState } from 'react';

import { useStepUp } from '../use-step-up';

import { AltTextPanel, type AttachResult } from './alt-text-panel';
import { MediaQueuePanel, type AttachedMedia } from './media-queue-panel';
import { needsAttaching, type ServerMedia, type ServerUpload } from './media-queue-model';
import {
  MEDIA_DELETE_PATH,
  MEDIA_REORDER_PATH,
  MEDIA_UPLOAD_PATH,
  newIdempotencyKey,
  postMediaAction,
} from './media-transport';
import { useMediaQueue } from './use-media-queue';

/**
 * MediaStudio (phase 35h §2.5) — the ONE client mount that owns the resumable queue for a Product
 * and renders both photograph panels: `MediaQueuePanel` (uploads, roles, gallery) and `AltTextPanel`
 * (describe each photo → `media.upload`). The SERVER is the system of record: every server mutation
 * (attach, reorder, delete) reloads the page so the gate, the checklist and the gallery all reflect
 * fresh DB truth — the same no-optimism discipline 35g's PublishPanel uses.
 *
 * It talks to the server ONLY through the thin media routes; it never imports a server action, and
 * the bytes go browser → Cloudinary directly (never through our server).
 */

export function MediaStudio({
  productId,
  productTitle,
  serverUploads,
  serverMedia,
  locked,
  lockedReason,
}: {
  readonly productId: string;
  readonly productTitle: string;
  readonly serverUploads: readonly ServerUpload[];
  readonly serverMedia: readonly ServerMedia[];
  readonly locked: boolean;
  readonly lockedReason: string;
}) {
  const { state, chooseFiles, retry, retryAllFailed } = useMediaQueue({
    productId,
    serverUploads,
    serverMedia,
  });
  const stepUp = useStepUp();
  const [busy, setBusy] = useState(false);

  const attached: readonly AttachedMedia[] = [...serverMedia]
    .sort((a, b) => a.position - b.position)
    .map((m) => ({
      id: m.id,
      role: m.role as MediaRole,
      altText: m.altText,
      width: m.width,
      height: m.height,
      dominantHex: m.dominantHex,
      zoomAssetPublicId: m.zoomAssetPublicId,
      position: m.position,
      version: m.version,
    }));

  const waiting = state.items.filter(needsAttaching);

  // media.upload — the ONLY path that inserts a Media row. On success, reload the server truth.
  const onAttach = useCallback(
    async (uploadId: string, role: MediaRole, altText: string): Promise<AttachResult> => {
      const result = await postMediaAction<{ id: string }>(MEDIA_UPLOAD_PATH, {
        uploadId,
        role,
        altText,
        idempotencyKey: newIdempotencyKey(),
      });
      if (result.ok) {
        window.location.reload();
        return { ok: true };
      }
      // The action's own honest words ride back (alt-text rejection, not-ready, stale). Named by
      // position in the panel; here we just surface the server's message.
      return { ok: false, message: result.message };
    },
    [],
  );

  const onReorder = useCallback(
    async (orderedIds: readonly string[]): Promise<void> => {
      setBusy(true);
      const result = await postMediaAction(MEDIA_REORDER_PATH, {
        productId,
        orderedIds,
        idempotencyKey: newIdempotencyKey(),
      });
      if (result.ok) {
        window.location.reload();
        return;
      }
      setBusy(false);
    },
    [productId],
  );

  const onDelete = useCallback(
    async (media: AttachedMedia): Promise<void> => {
      setBusy(true);
      // media.softDelete is GUARDED — a fresh DELETION passkey step-up before the server will write.
      const stepped = await stepUp('DELETION');
      if (!stepped.ok) {
        setBusy(false);
        return;
      }
      const result = await postMediaAction(MEDIA_DELETE_PATH, {
        mediaId: media.id,
        expectedVersion: media.version,
        reason: 'Removed from the piece in the editor.',
        idempotencyKey: newIdempotencyKey(),
      });
      if (result.ok) {
        window.location.reload();
        return;
      }
      setBusy(false);
    },
    [stepUp],
  );

  return (
    <>
      <MediaQueuePanel
        items={state.items}
        attached={attached}
        failure={state.failure}
        inFlight={state.inFlight}
        uploadsUnavailable={state.uploadsUnavailable}
        onChoose={chooseFiles}
        onRetry={retry}
        onRetryAll={retryAllFailed}
        onReorder={(orderedIds) => void onReorder(orderedIds)}
        onDelete={(media) => void onDelete(media)}
        busy={busy}
        locked={locked}
        lockedReason={lockedReason}
      />
      <AltTextPanel
        waiting={waiting}
        productTitle={productTitle}
        onAttach={onAttach}
        locked={locked}
        lockedReason={lockedReason}
      />
    </>
  );
}
