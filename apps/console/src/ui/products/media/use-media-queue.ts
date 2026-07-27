'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { patchQueueEntry, putQueueEntry, readQueueEntries } from './media-queue-db';
import {
  inFlightCount,
  reconcile,
  uploadFailureSummary,
  type ResolvedItem,
  type ServerMedia,
  type ServerUpload,
} from './media-queue-model';
import {
  ENQUEUE_PATH,
  MARK_FAILED_PATH,
  MARK_UPLOADED_PATH,
  newClientQueueId,
  newIdempotencyKey,
  postMediaAction,
  requestSignature,
} from './media-transport';
import { CloudinaryUploadError, uploadToCloudinary } from './media-uploader';
import { extractDominantHex } from './dominant-hex';

/**
 * ui/products/media/use-media-queue — the orchestrator that ties the pure model, the IndexedDB
 * cache, the signing route, the chunked uploader and the staging actions together (phase 35h
 * §2.1/§2.2). It owns the pipeline for ONE Product; the SERVER is the system of record and this hook
 * reconciles the browser's intent against it on every mount.
 *
 * THE PIPELINE, per file: enqueue (idempotent on `(productId, clientQueueId)`) → sign → upload the
 * bytes straight to Cloudinary (chunked XHR, real progress) → `markUploaded`. A failure → `markFailed`
 * and the file STAYS in the queue, retryable under the SAME `clientQueueId` (so no second row, ever).
 *
 * The `File` bytes live in a ref keyed by `clientQueueId`, separate from the rendered views, so a
 * snapshot to React state never carries a `File` and per-file progress updates cleanly.
 */

const MAX_CONCURRENT = 2;

/** The MediaUpload row shape the enqueue / markUploaded thin routes return as their entity. */
type MediaUploadEntity = {
  readonly id: string;
  readonly clientQueueId: string;
  readonly status: string;
  readonly cloudinaryPublicId: string | null;
  readonly width: number;
  readonly height: number;
  readonly dominantHex: string | null;
};

/** One row the UI renders: the resolved server/local view plus live progress. */
export type QueueItemView = ResolvedItem & { readonly progress: number };

export type MediaQueueState = {
  readonly items: readonly QueueItemView[];
  readonly failure: ReturnType<typeof uploadFailureSummary>;
  readonly inFlight: number;
  /** Non-null when the signing route reports Cloudinary is not connected — words still save. */
  readonly uploadsUnavailable: string | null;
};

export function useMediaQueue(input: {
  readonly productId: string;
  readonly serverUploads: readonly ServerUpload[];
  readonly serverMedia: readonly ServerMedia[];
}): {
  readonly state: MediaQueueState;
  readonly chooseFiles: (files: readonly File[]) => void;
  readonly retry: (clientQueueId: string) => void;
  readonly retryAllFailed: () => void;
} {
  // The rendered views, mirrored to React state. A ref lets the async pipeline read the latest
  // without stale closures; `publish()` snapshots it. The `File` bytes live in a SEPARATE ref, so a
  // snapshot never carries a File.
  const itemsRef = useRef<Map<string, QueueItemView>>(new Map());
  const filesRef = useRef<Map<string, File>>(new Map());
  const [snapshot, setSnapshot] = useState<readonly QueueItemView[]>([]);
  const uploadsUnavailableRef = useRef<string | null>(null);
  const [uploadsUnavailable, setUploadsUnavailable] = useState<string | null>(null);
  const activeRef = useRef(0);
  const productId = input.productId;

  const publish = useCallback((): void => {
    setSnapshot([...itemsRef.current.values()]);
  }, []);

  const setItem = useCallback(
    (clientQueueId: string, patch: Partial<QueueItemView>): void => {
      const current = itemsRef.current.get(clientQueueId);
      if (current === undefined) return;
      itemsRef.current.set(clientQueueId, { ...current, ...patch });
      publish();
    },
    [publish],
  );

  const markUploadsUnavailable = useCallback((message: string): void => {
    uploadsUnavailableRef.current = message;
    setUploadsUnavailable(message);
  }, []);

  const recordFailure = useCallback(
    async (clientQueueId: string, message: string): Promise<void> => {
      setItem(clientQueueId, { status: 'FAILED', errorMessage: message, progress: 0 });
      await patchQueueEntry(productId, clientQueueId, { status: 'FAILED', errorMessage: message });
    },
    [productId, setItem],
  );

  const processItem = useCallback(
    async (clientQueueId: string): Promise<void> => {
      const item = itemsRef.current.get(clientQueueId);
      const file = filesRef.current.get(clientQueueId);
      if (item === undefined || file === undefined) return;
      setItem(clientQueueId, { status: 'UPLOADING', progress: 0, errorMessage: null });
      await patchQueueEntry(productId, clientQueueId, { status: 'UPLOADING' });

      // 1. Enqueue — idempotent on (productId, clientQueueId); a replay returns the existing row.
      const enqueued = await postMediaAction<MediaUploadEntity>(ENQUEUE_PATH, {
        productId,
        clientQueueId,
        originalFilename: item.originalFilename,
        bytes: file.size,
        idempotencyKey: newIdempotencyKey(),
      });
      if (!enqueued.ok) {
        await recordFailure(clientQueueId, 'I could not add that photo to the queue. Try again.');
        return;
      }
      const uploadId = enqueued.entity.id;
      setItem(clientQueueId, { uploadId });

      // 2. Sign — {productId, clientQueueId} is all the route accepts.
      const signature = await requestSignature({ productId, clientQueueId });
      if (!signature.ok) {
        if (signature.code === 'MEDIA_UPLOADS_UNAVAILABLE') {
          // DEGRADED{cloudinary}: pause uploads honestly; leave the file PENDING and retryable.
          markUploadsUnavailable(signature.message);
          setItem(clientQueueId, { status: 'PENDING', progress: 0 });
          await patchQueueEntry(productId, clientQueueId, { status: 'PENDING' });
          return;
        }
        await recordFailure(clientQueueId, signature.message);
        return;
      }

      // 3. The dominant-hex placeholder, computed from the bytes before they leave.
      const dominantHex = await extractDominantHex(file);

      // 4. Upload the bytes straight to Cloudinary — chunked XHR, real progress, X-Unique-Upload-Id.
      let result;
      try {
        result = await uploadToCloudinary({
          signed: signature.signed,
          file,
          uniqueUploadId: clientQueueId,
          onProgress: (fraction) => {
            setItem(clientQueueId, { progress: fraction });
          },
        });
      } catch (error: unknown) {
        const message =
          error instanceof CloudinaryUploadError ? error.message : 'The upload failed. Try again.';
        // Record the real reason on the SERVER; the file STAYS, retryable under the same id.
        await postMediaAction(MARK_FAILED_PATH, {
          productId,
          clientQueueId,
          errorMessage: message,
          idempotencyKey: newIdempotencyKey(),
        });
        await recordFailure(clientQueueId, message);
        return;
      }

      // 5. Record UPLOADED with the facts Cloudinary returned.
      const marked = await postMediaAction<MediaUploadEntity>(MARK_UPLOADED_PATH, {
        productId,
        clientQueueId,
        cloudinaryPublicId: result.publicId,
        width: result.width,
        height: result.height,
        dominantHex,
        idempotencyKey: newIdempotencyKey(),
      });
      if (!marked.ok) {
        await recordFailure(clientQueueId, 'The photo uploaded but I could not record it. Retry.');
        return;
      }

      // 6. Done. The bytes are Cloudinary's now — drop the local File, keep the row as UPLOADED.
      filesRef.current.delete(clientQueueId);
      setItem(clientQueueId, {
        status: 'UPLOADED',
        progress: 1,
        uploadId,
        cloudinaryPublicId: result.publicId,
        width: result.width,
        height: result.height,
        dominantHex,
        errorMessage: null,
        hasLocalFile: false,
      });
      await patchQueueEntry(productId, clientQueueId, { status: 'UPLOADED', dropFile: true });
    },
    [productId, setItem, recordFailure, markUploadsUnavailable],
  );

  // The pump: keep MAX_CONCURRENT uploads running over PENDING items that still hold bytes. A
  // FAILED item is NEVER auto-retried (it would loop, and a reload would silently re-attempt it) —
  // it waits for an explicit Retry, which flips it back to PENDING (35h §2.2, criterion 9).
  const pump = useCallback((): void => {
    if (uploadsUnavailableRef.current !== null) return;
    for (const item of itemsRef.current.values()) {
      if (activeRef.current >= MAX_CONCURRENT) break;
      if (item.status !== 'PENDING' || !filesRef.current.has(item.clientQueueId)) continue;
      activeRef.current += 1;
      void processItem(item.clientQueueId).finally(() => {
        activeRef.current -= 1;
        pump();
      });
    }
  }, [processItem]);

  // Reconcile on mount: read IndexedDB, let the SERVER win, seed the queue, resume the unfinished.
  const serverUploads = input.serverUploads;
  const serverMedia = input.serverMedia;
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const local = await readQueueEntries(productId);
      const resolved = reconcile({ local, serverUploads, serverMedia });
      if (cancelled) return;
      const localByKey = new Map(local.map((entry) => [entry.clientQueueId, entry]));
      const nextItems = new Map<string, QueueItemView>();
      const nextFiles = new Map<string, File>();
      for (const item of resolved) {
        nextItems.set(item.clientQueueId, {
          ...item,
          progress: item.status === 'UPLOADED' ? 1 : 0,
        });
        const file = localByKey.get(item.clientQueueId)?.file ?? null;
        if (item.hasLocalFile && file !== null) nextFiles.set(item.clientQueueId, file);
      }
      itemsRef.current = nextItems;
      filesRef.current = nextFiles;
      publish();
      pump();
    })();
    return () => {
      cancelled = true;
    };
    // Mount-only: the initial server props ARE the reconcile input; later server changes arrive via
    // a full page reload (the same no-optimism discipline 35g's PublishPanel uses). Re-running on
    // every render would wipe an in-progress upload. (No exhaustive-deps rule is configured here.)
  }, [productId]);

  // Entry points (ADM-046): "Take a photo" / "Choose from photos" both land here.
  const chooseFiles = useCallback(
    (files: readonly File[]): void => {
      for (const file of files) {
        const clientQueueId = newClientQueueId();
        filesRef.current.set(clientQueueId, file);
        itemsRef.current.set(clientQueueId, {
          clientQueueId,
          uploadId: null,
          originalFilename: file.name,
          status: 'PENDING',
          attached: false,
          cloudinaryPublicId: null,
          width: 0,
          height: 0,
          dominantHex: null,
          errorMessage: null,
          hasLocalFile: true,
          progress: 0,
        });
        // Persist intent BEFORE the network so a reload mid-upload still finds the file.
        void putQueueEntry({
          productId,
          clientQueueId,
          originalFilename: file.name,
          bytes: file.size,
          file,
          status: 'PENDING',
          errorMessage: null,
        });
      }
      publish();
      pump();
    },
    [productId, publish, pump],
  );

  // Retry: REUSE the same clientQueueId — no new row, no new Media (35h §2.2).
  const retry = useCallback(
    (clientQueueId: string): void => {
      if (!filesRef.current.has(clientQueueId)) return;
      setItem(clientQueueId, { status: 'PENDING', errorMessage: null, progress: 0 });
      pump();
    },
    [setItem, pump],
  );

  const retryAllFailed = useCallback((): void => {
    for (const item of itemsRef.current.values()) {
      if (item.status === 'FAILED' && filesRef.current.has(item.clientQueueId)) {
        setItem(item.clientQueueId, { status: 'PENDING', errorMessage: null, progress: 0 });
      }
    }
    pump();
  }, [setItem, pump]);

  const state: MediaQueueState = {
    items: snapshot,
    failure: uploadFailureSummary(snapshot),
    inFlight: inFlightCount(snapshot),
    uploadsUnavailable,
  };

  return { state, chooseFiles, retry, retryAllFailed };
}
