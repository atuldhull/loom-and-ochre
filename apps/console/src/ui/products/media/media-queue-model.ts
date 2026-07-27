/**
 * ui/products/media/media-queue-model — the PURE, framework-free heart of the resumable upload
 * queue (phase 35h §2.1, §2.2). No React, no IndexedDB, no `fetch`, no DOM — just the rules that
 * make the queue survive a reload and never double-upload. Everything here is deterministically
 * unit-testable in node, which is the whole point: the invariants that matter (the SERVER wins on
 * reconcile; a retry REUSES the `clientQueueId`) are proved without a browser or a real Cloudinary.
 *
 * THE THREE INVARIANTS THIS MODULE ENCODES (35h §1):
 *  3. **The server is the system of record** (canon §3). IndexedDB is a cache of INTENT. On mount
 *     we `reconcile()` the local entries against the server's `MediaUpload` rows and let the server
 *     win: UPLOADED is done and never re-uploaded; FAILED is retryable.
 *  4. **A failure never clears the queue.** A FAILED item stays, individually retryable.
 *  1/5. **A retry reuses the same `clientQueueId`** (`retryClientQueueId`) — the idempotency key of
 *     the whole pipeline — so `mediaUpload.markUploaded` (keyed on `(productId, clientQueueId)`) and
 *     `media.upload` create NO second `MediaUpload` row and NO second `Media` row.
 */

/** The MediaUpload status vocabulary (35a), plus the CLIENT-only `ATTACHED` derivation below. */
export type MediaUploadStatus = 'PENDING' | 'UPLOADING' | 'UPLOADED' | 'FAILED';

/** One staging row as the server reports it (the read side of `db/repositories/media`). */
export type ServerUpload = {
  readonly clientQueueId: string;
  /** The `MediaUpload.id` — what `media.upload` names via `uploadId`. */
  readonly uploadId: string;
  readonly status: MediaUploadStatus;
  readonly originalFilename: string;
  readonly cloudinaryPublicId: string | null;
  readonly width: number;
  readonly height: number;
  readonly dominantHex: string | null;
  readonly errorMessage: string | null;
};

/** One live Media row as the server reports it (a projection, never the ORM row). */
export type ServerMedia = {
  readonly id: string;
  readonly role: string;
  readonly altText: string;
  readonly cloudinaryPublicId: string;
  readonly width: number;
  readonly height: number;
  readonly dominantHex: string | null;
  readonly zoomAssetPublicId: string | null;
  readonly position: number;
  readonly version: number;
};

/**
 * The browser's cached INTENT for one selected file (IndexedDB). It carries the `File` itself, so
 * the queue can resume an upload after a reload, a backgrounded tab or a dropped connection. It is
 * NEVER the source of truth — `reconcile()` lets the server override its status.
 */
export type LocalQueueEntry = {
  readonly productId: string;
  readonly clientQueueId: string;
  readonly originalFilename: string;
  readonly bytes: number;
  /** The actual bytes, kept in IndexedDB so a reload can resume. Absent once the server is done. */
  readonly file: File | null;
  /** The browser's last-known status — a hint only; the server overrides it on reconcile. */
  readonly status: MediaUploadStatus;
  readonly errorMessage: string | null;
};

/**
 * The resolved view one photograph presents in the UI after reconciliation. `attached` marks an
 * UPLOADED staging row that has already become a `Media` row (matched by `cloudinaryPublicId`) — it
 * needs no alt text prompt; an UPLOADED-but-unattached row is exactly what the AltTextPanel works on.
 */
export type ResolvedItem = {
  readonly clientQueueId: string;
  readonly uploadId: string | null;
  readonly originalFilename: string;
  readonly status: MediaUploadStatus;
  readonly attached: boolean;
  readonly cloudinaryPublicId: string | null;
  readonly width: number;
  readonly height: number;
  readonly dominantHex: string | null;
  readonly errorMessage: string | null;
  /** True when the bytes are still held locally, so the uploader can (re)send them. */
  readonly hasLocalFile: boolean;
};

/** Position of a status in the pipeline — used only to keep a stable, sensible display order. */
const STATUS_RANK: Record<MediaUploadStatus, number> = {
  UPLOADING: 0,
  PENDING: 1,
  FAILED: 2,
  UPLOADED: 3,
};

/**
 * RECONCILE the local IndexedDB entries against the server's `MediaUpload` and `Media` rows, and
 * LET THE SERVER WIN (35h §2.1, canon §3). The result is the queue the UI renders on mount.
 *
 *  - Every server upload row appears, with the SERVER's status — even if the tab died mid-request
 *    and the local entry still says `UPLOADING`. A server `UPLOADED` is done and is never
 *    re-uploaded; a server `FAILED` is retryable.
 *  - `attached` is true when an UPLOADED row's `cloudinaryPublicId` is present among the `Media`
 *    rows — i.e. `media.upload` already turned it into a photograph.
 *  - A local entry with NO server row yet (enqueue never landed, or is in flight) is kept as
 *    `PENDING`, so a reload replays it — `mediaUpload.enqueue` is idempotent on
 *    `(productId, clientQueueId)` and will not create a second row.
 *  - The local `File` is preserved for anything the server has NOT finished, so the uploader can
 *    resume; it is irrelevant once the server has the bytes.
 */
export function reconcile(input: {
  readonly local: readonly LocalQueueEntry[];
  readonly serverUploads: readonly ServerUpload[];
  readonly serverMedia: readonly ServerMedia[];
}): ResolvedItem[] {
  const localByKey = new Map(input.local.map((entry) => [entry.clientQueueId, entry]));
  const attachedPublicIds = new Set(input.serverMedia.map((m) => m.cloudinaryPublicId));
  const seen = new Set<string>();
  const resolved: ResolvedItem[] = [];

  // 1. The server rows are authoritative. Iterate them first; the server's status is the truth.
  for (const upload of input.serverUploads) {
    seen.add(upload.clientQueueId);
    const local = localByKey.get(upload.clientQueueId);
    const attached =
      upload.status === 'UPLOADED' &&
      upload.cloudinaryPublicId !== null &&
      attachedPublicIds.has(upload.cloudinaryPublicId);
    resolved.push({
      clientQueueId: upload.clientQueueId,
      uploadId: upload.uploadId,
      originalFilename: upload.originalFilename,
      status: upload.status,
      attached,
      cloudinaryPublicId: upload.cloudinaryPublicId,
      width: upload.width,
      height: upload.height,
      dominantHex: upload.dominantHex,
      errorMessage: upload.errorMessage,
      // Never resurrect a file the server has finished (35h §2.1): once UPLOADED, the bytes are
      // Cloudinary's and the local File is not needed for a re-upload.
      hasLocalFile: upload.status !== 'UPLOADED' && (local?.file ?? null) !== null,
    });
  }

  // 2. Local entries the server has never seen — a reload before enqueue landed. Keep them PENDING
  //    so the queue replays them; enqueue's idempotency guarantees no duplicate row.
  for (const entry of input.local) {
    if (seen.has(entry.clientQueueId)) continue;
    resolved.push({
      clientQueueId: entry.clientQueueId,
      uploadId: null,
      originalFilename: entry.originalFilename,
      status: 'PENDING',
      attached: false,
      cloudinaryPublicId: null,
      width: 0,
      height: 0,
      dominantHex: null,
      errorMessage: entry.errorMessage,
      hasLocalFile: entry.file !== null,
    });
  }

  resolved.sort((a, b) => {
    const byStatus = STATUS_RANK[a.status] - STATUS_RANK[b.status];
    if (byStatus !== 0) return byStatus;
    return a.clientQueueId < b.clientQueueId ? -1 : a.clientQueueId > b.clientQueueId ? 1 : 0;
  });
  return resolved;
}

/**
 * THE RETRY KEY. A retry of a failed file REUSES its `clientQueueId` unchanged (35h §2.2) — this is
 * the whole reason a retry creates no second `MediaUpload` row and no second `Media` row. It is a
 * one-liner precisely so a test can pin it: a retry must NEVER mint a fresh id.
 */
export function retryClientQueueId(item: Pick<ResolvedItem, 'clientQueueId'>): string {
  return item.clientQueueId;
}

/** An item that still needs uploading: PENDING or FAILED, with bytes we can (re)send. */
export function isUploadable(item: ResolvedItem): boolean {
  return (item.status === 'PENDING' || item.status === 'FAILED') && item.hasLocalFile;
}

/** An UPLOADED staging row that has not yet become a `Media` row — the AltTextPanel's queue. */
export function needsAttaching(item: ResolvedItem): boolean {
  return item.status === 'UPLOADED' && !item.attached && item.uploadId !== null;
}

/**
 * The honest failure line (35h §2.2, criterion 9): **"2 of 8 photos didn't upload. Retry?"** No
 * fake progress, no silent drop — the count is real. Returns `null` when nothing has failed, so the
 * banner is absent rather than reading "0 of N". `total` is every item that reached the uploader
 * (i.e. is not still a Media-less PENDING with no attempt) — here, every server-known item.
 */
export function uploadFailureSummary(items: readonly ResolvedItem[]): {
  readonly failedCount: number;
  readonly total: number;
  readonly message: string;
} | null {
  const failed = items.filter((item) => item.status === 'FAILED');
  if (failed.length === 0) return null;
  const total = items.filter((item) => item.uploadId !== null || item.status !== 'PENDING').length;
  const denominator = total === 0 ? failed.length : total;
  // Always "photos": the phrasing is "N of M photos", and M is always ≥ 1 (canon copy, criterion 9).
  return {
    failedCount: failed.length,
    total: denominator,
    message: `${String(failed.length)} of ${String(denominator)} photos didn't upload. Retry?`,
  };
}

/** How many items are still working (uploading or waiting) — for the honest "still going" note. */
export function inFlightCount(items: readonly ResolvedItem[]): number {
  return items.filter((item) => item.status === 'PENDING' || item.status === 'UPLOADING').length;
}
