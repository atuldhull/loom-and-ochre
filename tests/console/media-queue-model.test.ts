import { describe, expect, it } from 'vitest';

import {
  isUploadable,
  needsAttaching,
  reconcile,
  retryClientQueueId,
  uploadFailureSummary,
  type LocalQueueEntry,
  type ResolvedItem,
  type ServerMedia,
  type ServerUpload,
} from '../../apps/console/src/ui/products/media/media-queue-model';

/**
 * Phase 35h — the PURE queue model, proved without a browser, IndexedDB or a real Cloudinary. These
 * are the invariants criteria 1 and 2 rest on: the SERVER wins on reconcile, and a retry REUSES the
 * `clientQueueId` (so no second `MediaUpload` row and no second `Media` row).
 */

function fakeFile(name: string): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type: 'image/jpeg' });
}

function localEntry(over: Partial<LocalQueueEntry> & { clientQueueId: string }): LocalQueueEntry {
  return {
    productId: 'prod-1',
    originalFilename: `${over.clientQueueId}.jpg`,
    bytes: 3,
    file: fakeFile(`${over.clientQueueId}.jpg`),
    status: 'PENDING',
    errorMessage: null,
    ...over,
  };
}

function serverUpload(over: Partial<ServerUpload> & { clientQueueId: string; uploadId: string }): ServerUpload {
  return {
    status: 'PENDING',
    originalFilename: `${over.clientQueueId}.jpg`,
    cloudinaryPublicId: null,
    width: 0,
    height: 0,
    dominantHex: null,
    errorMessage: null,
    ...over,
  };
}

function serverMedia(publicId: string): ServerMedia {
  return {
    id: `media-${publicId}`,
    role: 'HERO',
    altText: 'A charcoal wool shawl folded on a bench.',
    cloudinaryPublicId: publicId,
    width: 3000,
    height: 2000,
    dominantHex: '#334455',
    zoomAssetPublicId: null,
    position: 0,
    version: 1,
  };
}

describe('reconcile — the server is the system of record (35h §2.1, criterion 2)', () => {
  it('given the tab died mid-upload (local UPLOADING) but the server has UPLOADED, then the item is done and NOT re-uploadable', () => {
    const local = [localEntry({ clientQueueId: 'a', status: 'UPLOADING' })];
    const serverUploads = [
      serverUpload({
        clientQueueId: 'a',
        uploadId: 'u-a',
        status: 'UPLOADED',
        cloudinaryPublicId: 'products/prod-1/a',
        width: 3000,
        height: 2000,
      }),
    ];
    const [item] = reconcile({ local, serverUploads, serverMedia: [] });
    expect(item?.status).toBe('UPLOADED');
    expect(item?.hasLocalFile).toBe(false); // never resurrect a file the server has finished
    expect(isUploadable(item as ResolvedItem)).toBe(false);
  });

  it('given the server has FAILED, then the item is retryable and keeps its local bytes', () => {
    const local = [localEntry({ clientQueueId: 'b', status: 'UPLOADING' })];
    const serverUploads = [
      serverUpload({ clientQueueId: 'b', uploadId: 'u-b', status: 'FAILED', errorMessage: 'network dropped' }),
    ];
    const [item] = reconcile({ local, serverUploads, serverMedia: [] });
    expect(item?.status).toBe('FAILED');
    expect(item?.hasLocalFile).toBe(true);
    expect(isUploadable(item as ResolvedItem)).toBe(true);
  });

  it('given an UPLOADED upload whose publicId is a live Media row, then it is attached (no alt-text prompt)', () => {
    const serverUploads = [
      serverUpload({
        clientQueueId: 'c',
        uploadId: 'u-c',
        status: 'UPLOADED',
        cloudinaryPublicId: 'products/prod-1/c',
        width: 3000,
        height: 2000,
      }),
    ];
    const [item] = reconcile({ local: [], serverUploads, serverMedia: [serverMedia('products/prod-1/c')] });
    expect(item?.attached).toBe(true);
    expect(needsAttaching(item as ResolvedItem)).toBe(false);
  });

  it('given an UPLOADED upload with no matching Media row, then it needs attaching (the AltTextPanel queue)', () => {
    const serverUploads = [
      serverUpload({
        clientQueueId: 'd',
        uploadId: 'u-d',
        status: 'UPLOADED',
        cloudinaryPublicId: 'products/prod-1/d',
        width: 3000,
        height: 2000,
      }),
    ];
    const [item] = reconcile({ local: [], serverUploads, serverMedia: [] });
    expect(item?.attached).toBe(false);
    expect(needsAttaching(item as ResolvedItem)).toBe(true);
  });

  it('given a local entry the server has never seen, then it stays PENDING so a reload replays it', () => {
    const local = [localEntry({ clientQueueId: 'e' })];
    const [item] = reconcile({ local, serverUploads: [], serverMedia: [] });
    expect(item?.status).toBe('PENDING');
    expect(item?.uploadId).toBeNull();
    expect(item?.hasLocalFile).toBe(true);
  });
});

describe('retryClientQueueId — a retry reuses the id (35h §2.2, criterion 1)', () => {
  it('given a failed item, when it is retried, then the SAME clientQueueId is used (no new row, no new Media)', () => {
    const item = { clientQueueId: 'keep-me-stable' };
    expect(retryClientQueueId(item)).toBe('keep-me-stable');
  });
});

describe('uploadFailureSummary — honest, counted failures (35h §2.2, criterion 9)', () => {
  it('given 2 failed of 8 known, then the copy is exactly "2 of 8 photos didn\'t upload. Retry?"', () => {
    const items: ResolvedItem[] = Array.from({ length: 8 }, (_, index) => ({
      clientQueueId: `q${String(index)}`,
      uploadId: `u${String(index)}`,
      originalFilename: `q${String(index)}.jpg`,
      status: index < 2 ? 'FAILED' : 'UPLOADED',
      attached: false,
      cloudinaryPublicId: null,
      width: 0,
      height: 0,
      dominantHex: null,
      errorMessage: index < 2 ? 'network dropped' : null,
      hasLocalFile: index < 2,
    }));
    const summary = uploadFailureSummary(items);
    expect(summary).not.toBeNull();
    expect(summary?.failedCount).toBe(2);
    expect(summary?.message).toBe("2 of 8 photos didn't upload. Retry?");
  });

  it('given nothing failed, then there is no banner (null, never "0 of N")', () => {
    const items: ResolvedItem[] = [
      {
        clientQueueId: 'q',
        uploadId: 'u',
        originalFilename: 'q.jpg',
        status: 'UPLOADED',
        attached: false,
        cloudinaryPublicId: null,
        width: 0,
        height: 0,
        dominantHex: null,
        errorMessage: null,
        hasLocalFile: false,
      },
    ];
    expect(uploadFailureSummary(items)).toBeNull();
  });
});
