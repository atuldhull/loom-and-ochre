'use client';

import type { SignedUpload } from './media-transport';

/**
 * ui/products/media/media-uploader — our OWN chunked `XMLHttpRequest` upload, browser → Cloudinary
 * DIRECTLY (phase 35h §2.2). NOT `fetch` (it gives no upload progress), NOT the Cloudinary widget or
 * JS SDK (no third-party script on the admin origin — CI asserts it), and NEVER through our own
 * server (the server only SIGNS and RECORDS). The bytes leave the browser for Cloudinary's REST
 * endpoint and nowhere else.
 *
 * WHAT MAKES IT RESUMABLE AND HONEST:
 *  - **`X-Unique-Upload-Id`** (Cloudinary's own resumability header) is the file's `clientQueueId`,
 *    stable across every retry — so a retry re-sends into the SAME assembly and never starts a
 *    second upload.
 *  - **Chunked** with `Content-Range`, so a huge photo on Slow 3G is sent in pieces.
 *  - **Per-chunk retry with backoff** — a dropped chunk is retried, not the whole file.
 *  - **Real progress** from `xhr.upload.onprogress`, summed across chunks. No fake progress, no
 *    spinner that lies (35h §2.2, criterion 9).
 *
 * The signature covers SERVER-CHOSEN params only (`folder`, `public_id`, `format`, `allowed_formats`,
 * `transformation`, `timestamp`); the browser echoes exactly those back with `api_key`, `signature`
 * and the file, and Cloudinary refuses anything else. We add no `upload_preset`, no `eager`, no
 * client-chosen `public_id`.
 */

/** Cloudinary's signed-upload REST endpoint. The cloud name is in the PATH, not a third party. */
function uploadEndpoint(cloudName: string): string {
  return `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`;
}

/** What Cloudinary returns for the final chunk — the facts `mediaUpload.markUploaded` needs. */
export type CloudinaryUploadResult = {
  readonly publicId: string;
  readonly width: number;
  readonly height: number;
};

export type UploadOptions = {
  readonly signed: SignedUpload;
  readonly file: File;
  /** The file's `clientQueueId` — its `X-Unique-Upload-Id` and its Cloudinary `public_id`. */
  readonly uniqueUploadId: string;
  /** 0..1, called as bytes are acknowledged. */
  readonly onProgress?: (fraction: number) => void;
  /** Bytes per chunk. Default 6 MB (Cloudinary wants ≥ 5 MB except the last chunk). */
  readonly chunkSize?: number;
  /** Attempts per chunk before the file is declared FAILED. Default 4. */
  readonly attemptsPerChunk?: number;
  /** Cancels an in-flight upload (a reload, a navigation). */
  readonly signal?: AbortSignal;
};

const DEFAULT_CHUNK_SIZE = 6 * 1024 * 1024;
const DEFAULT_ATTEMPTS = 4;

/** A named failure the queue records via `mediaUpload.markFailed`, then keeps the file retryable. */
export class CloudinaryUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CloudinaryUploadError';
  }
}

function backoffMs(attempt: number): number {
  // 0.4s, 0.8s, 1.6s … capped — gentle on a phone that just lost the network for a moment.
  return Math.min(400 * 2 ** attempt, 8000);
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(new CloudinaryUploadError('The upload was cancelled.'));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new CloudinaryUploadError('The upload was cancelled.'));
      },
      { once: true },
    );
  });
}

/** The signed form fields the browser echoes back, exactly as signed — nothing added. */
function signedFields(signed: SignedUpload): readonly [string, string][] {
  return [
    ['api_key', signed.apiKey],
    ['timestamp', String(signed.timestamp)],
    ['signature', signed.signature],
    ['folder', signed.folder],
    ['public_id', signed.publicId],
    ['format', signed.format],
    ['allowed_formats', signed.allowedFormats],
    ['transformation', signed.transformation],
  ];
}

type ChunkOutcome = { readonly done: boolean; readonly result: CloudinaryUploadResult | null };

/** POST one chunk with a real progress callback. Resolves with the final JSON on the last chunk. */
function postChunk(input: {
  readonly signed: SignedUpload;
  readonly file: File;
  readonly uniqueUploadId: string;
  readonly start: number;
  readonly end: number; // exclusive
  readonly total: number;
  readonly onChunkProgress: (bytesThisChunk: number) => void;
  readonly signal: AbortSignal | undefined;
}): Promise<ChunkOutcome> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', uploadEndpoint(input.signed.cloudName), true);
    // Cloudinary's resumability: every chunk of one file shares this id.
    xhr.setRequestHeader('X-Unique-Upload-Id', input.uniqueUploadId);
    xhr.setRequestHeader('Content-Range', `bytes ${String(input.start)}-${String(input.end - 1)}/${String(input.total)}`);

    xhr.upload.onprogress = (event): void => {
      if (event.lengthComputable) input.onChunkProgress(event.loaded);
    };

    xhr.onload = (): void => {
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new CloudinaryUploadError(`Cloudinary answered ${String(xhr.status)}.`));
        return;
      }
      let payload: unknown = null;
      try {
        payload = JSON.parse(xhr.responseText);
      } catch {
        payload = null;
      }
      const isLast = input.end >= input.total;
      if (!isLast) {
        resolve({ done: false, result: null });
        return;
      }
      const record = payload as { public_id?: unknown; width?: unknown; height?: unknown } | null;
      const publicId = typeof record?.public_id === 'string' ? record.public_id : null;
      const width = typeof record?.width === 'number' ? record.width : 0;
      const height = typeof record?.height === 'number' ? record.height : 0;
      if (publicId === null || width <= 0 || height <= 0) {
        reject(new CloudinaryUploadError('Cloudinary did not return the photo’s details.'));
        return;
      }
      resolve({ done: true, result: { publicId, width, height } });
    };

    xhr.onerror = (): void => {
      reject(new CloudinaryUploadError('The network dropped mid-upload.'));
    };
    xhr.ontimeout = (): void => {
      reject(new CloudinaryUploadError('The upload timed out.'));
    };
    xhr.onabort = (): void => {
      reject(new CloudinaryUploadError('The upload was cancelled.'));
    };

    input.signal?.addEventListener('abort', () => {
      xhr.abort();
    }, { once: true });

    const form = new FormData();
    for (const [key, value] of signedFields(input.signed)) form.append(key, value);
    form.append('file', input.file.slice(input.start, input.end));
    xhr.send(form);
  });
}

/**
 * Upload one file to Cloudinary in chunks, retrying each chunk with backoff, reporting real
 * progress, and resolving with the `{ publicId, width, height }` the final chunk returned. Throws a
 * `CloudinaryUploadError` if a chunk exhausts its retries — the queue then records `markFailed` and
 * KEEPS the file, retryable, under the same `clientQueueId` (35h §2.2).
 */
export async function uploadToCloudinary(options: UploadOptions): Promise<CloudinaryUploadResult> {
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const attemptsPerChunk = options.attemptsPerChunk ?? DEFAULT_ATTEMPTS;
  const total = options.file.size;
  let sentBytes = 0;
  let final: CloudinaryUploadResult | null = null;
  // A function (not an inline `=== true`) so TS does not narrow `aborted` across the `await`s below
  // — the signal is mutable and CAN flip to aborted mid-loop, which control-flow narrowing misses.
  const isAborted = (): boolean => options.signal?.aborted ?? false;

  for (let start = 0; start < total; start += chunkSize) {
    const end = Math.min(start + chunkSize, total);
    const chunkBytes = end - start;
    let attempt = 0;

    for (;;) {
      if (isAborted()) throw new CloudinaryUploadError('The upload was cancelled.');
      try {
        const outcome = await postChunk({
          signed: options.signed,
          file: options.file,
          uniqueUploadId: options.uniqueUploadId,
          start,
          end,
          total,
          onChunkProgress: (bytesThisChunk) => {
            options.onProgress?.(Math.min((sentBytes + bytesThisChunk) / total, 1));
          },
          signal: options.signal,
        });
        if (outcome.done) final = outcome.result;
        break;
      } catch (error: unknown) {
        attempt += 1;
        if (isAborted() || attempt >= attemptsPerChunk) {
          throw error instanceof CloudinaryUploadError
            ? error
            : new CloudinaryUploadError('The upload failed.');
        }
        await delay(backoffMs(attempt), options.signal);
      }
    }

    sentBytes += chunkBytes;
    options.onProgress?.(Math.min(sentBytes / total, 1));
  }

  if (final === null) {
    throw new CloudinaryUploadError('The upload finished without confirming the photo.');
  }
  return final;
}
