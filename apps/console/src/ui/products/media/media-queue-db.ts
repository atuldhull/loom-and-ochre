'use client';

import type { LocalQueueEntry, MediaUploadStatus } from './media-queue-model';

/**
 * ui/products/media/media-queue-db — the IndexedDB cache of upload INTENT (phase 35h §2.1). A thin,
 * boring promise wrapper over one object store; the RULES live in `media-queue-model` (pure), and
 * the SERVER is the system of record (canon §3) — this is only where the browser keeps the `File`
 * bytes and the last-known status so an upload survives a reload, a backgrounded tab and a dropped
 * connection. On mount the panel `reconcile()`s these against the server's `MediaUpload` rows and
 * lets the server win; nothing here ever overrides the server.
 *
 * Keyed by the compound `[productId, clientQueueId]` — the `clientQueueId` is the idempotency key of
 * the whole pipeline, generated once in the browser (35h §2.1), so a replay after a reload matches
 * the same row and `mediaUpload.enqueue` (idempotent on `(productId, clientQueueId)`) never inserts a
 * second staging row.
 *
 * All access is guarded for a runtime with no IndexedDB (SSR, or a locked-down browser): every
 * function degrades to a no-op / empty read rather than throwing, so the editor still loads and the
 * server-driven view still renders. The queue is an enhancement over the server truth, never a
 * prerequisite for it.
 */

const DB_NAME = 'bua-media-upload-queue';
const DB_VERSION = 1;
const STORE = 'entries';
const PRODUCT_INDEX = 'byProduct';

/** The row shape actually stored — the model's `LocalQueueEntry` (which is structured-clonable). */
type StoredEntry = LocalQueueEntry;

function indexedDb(): IDBFactory | null {
  if (typeof globalThis === 'undefined') return null;
  const candidate = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  return candidate ?? null;
}

function openDb(): Promise<IDBDatabase | null> {
  const factory = indexedDb();
  if (factory === null) return Promise.resolve(null);
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: ['productId', 'clientQueueId'] });
        store.createIndex(PRODUCT_INDEX, 'productId', { unique: false });
      }
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      resolve(null);
    };
  });
}

function finish(db: IDBDatabase, tx: IDBTransaction): Promise<void> {
  return new Promise((resolve) => {
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      resolve();
    };
    tx.onabort = () => {
      db.close();
      resolve();
    };
  });
}

/** Every cached entry for one Product, in no particular order (the model sorts). Empty on error. */
export async function readQueueEntries(productId: string): Promise<LocalQueueEntry[]> {
  const db = await openDb();
  if (db === null) return [];
  return new Promise((resolve) => {
    const entries: LocalQueueEntry[] = [];
    let tx: IDBTransaction;
    try {
      tx = db.transaction(STORE, 'readonly');
    } catch {
      db.close();
      resolve([]);
      return;
    }
    const index = tx.objectStore(STORE).index(PRODUCT_INDEX);
    const request = index.openCursor(IDBKeyRange.only(productId));
    request.onsuccess = () => {
      const cursor = request.result;
      if (cursor === null) return;
      entries.push(cursor.value as StoredEntry);
      cursor.continue();
    };
    tx.oncomplete = () => {
      db.close();
      resolve(entries);
    };
    tx.onerror = () => {
      db.close();
      resolve(entries);
    };
  });
}

/** Insert or overwrite one entry (`put` — the compound key makes a replay idempotent locally too). */
export async function putQueueEntry(entry: LocalQueueEntry): Promise<void> {
  const db = await openDb();
  if (db === null) return;
  const tx = db.transaction(STORE, 'readwrite');
  tx.objectStore(STORE).put(entry);
  await finish(db, tx);
}

/** Patch one entry's status / error, keeping its stored `File` untouched. No-op if it is gone. */
export async function patchQueueEntry(
  productId: string,
  clientQueueId: string,
  patch: { readonly status?: MediaUploadStatus; readonly errorMessage?: string | null; readonly dropFile?: boolean },
): Promise<void> {
  const db = await openDb();
  if (db === null) return;
  const tx = db.transaction(STORE, 'readwrite');
  const store = tx.objectStore(STORE);
  const getReq = store.get([productId, clientQueueId]);
  getReq.onsuccess = () => {
    const current = getReq.result as StoredEntry | undefined;
    if (current === undefined) return;
    const next: StoredEntry = {
      ...current,
      status: patch.status ?? current.status,
      errorMessage: patch.errorMessage === undefined ? current.errorMessage : patch.errorMessage,
      file: patch.dropFile === true ? null : current.file,
    };
    store.put(next);
  };
  await finish(db, tx);
}

/** Remove one entry entirely (used once the server confirms UPLOADED — the bytes are Cloudinary's). */
export async function deleteQueueEntry(productId: string, clientQueueId: string): Promise<void> {
  const db = await openDb();
  if (db === null) return;
  const tx = db.transaction(STORE, 'readwrite');
  tx.objectStore(STORE).delete([productId, clientQueueId]);
  await finish(db, tx);
}
