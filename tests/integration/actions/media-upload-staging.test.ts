import { evaluatePublishGate, newId } from '@repo/core';
import { loadPublishGateInput } from '@repo/db/repositories/publish-gate';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  enqueueMediaUpload,
  markMediaUploadFailedAction,
  markMediaUploadUploadedAction,
} from '../../../apps/console/src/actions/media';
import { consoleDatabase } from '../../../apps/console/src/server/database';
import {
  deleteAdminFixtures,
  insertAdminUser,
} from '../../console/helpers/admin-session-fixtures';
import { makeProductFixture } from '../../db/helpers/product-fixture';
import {
  closeAllPools,
  countStaging,
  deleteMediaData,
  fullyAuthedSession,
  readStaging,
  requestFor,
} from '../helpers/media-fixtures';

/**
 * Phase 35e §6 — the staging actions (`mediaUpload.enqueue` / `.markUploaded` / `.markFailed`)
 * against a REAL Postgres, plus the proof the publish gate reads the SAME staging table
 * (criteria 6, 7). Enqueue is idempotent on `(productId, clientQueueId)`; ownership is re-derived
 * by the FULL key every time; a FAILED staging row fails gate condition 12.
 */

let adminUserId: string;

afterAll(async () => {
  await closeAllPools();
});

beforeEach(async () => {
  adminUserId = await insertAdminUser({ isActive: true });
});

afterEach(async () => {
  await deleteAdminFixtures(adminUserId);
});

describe('mediaUpload.enqueue — idempotent on (productId, clientQueueId) (criterion 6)', () => {
  it('given enqueue is called twice for the same file, when it runs, then there is exactly ONE staging row', async () => {
    const product = await makeProductFixture();
    const { rawToken } = await fullyAuthedSession(adminUserId);
    const clientQueueId = 'file-0001';
    try {
      const first = await enqueueMediaUpload(
        {
          productId: product.ids.productId,
          clientQueueId,
          originalFilename: 'weave-macro.jpg',
          bytes: 2048,
          idempotencyKey: newId(),
        },
        requestFor(rawToken),
      );
      // A DIFFERENT idempotencyKey, so the kernel does not dedupe — the action's OWN read-first must.
      const second = await enqueueMediaUpload(
        {
          productId: product.ids.productId,
          clientQueueId,
          originalFilename: 'weave-macro.jpg',
          bytes: 2048,
          idempotencyKey: newId(),
        },
        requestFor(rawToken),
      );

      expect(first.ok).toBe(true);
      expect(second.ok).toBe(true);
      expect(await countStaging(product.ids.productId, clientQueueId)).toBe(1);
    } finally {
      await deleteMediaData(product.ids.productId);
      await product.cleanup();
    }
  });

  it('given an oversize file, when enqueue runs, then it is a Zod failure and no staging row exists', async () => {
    const product = await makeProductFixture();
    const { rawToken } = await fullyAuthedSession(adminUserId);
    const clientQueueId = 'file-huge';
    try {
      const result = await enqueueMediaUpload(
        {
          productId: product.ids.productId,
          clientQueueId,
          originalFilename: 'enormous.jpg',
          bytes: 999_999_999,
          idempotencyKey: newId(),
        },
        requestFor(rawToken),
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe('INVALID_INPUT');
      expect(await countStaging(product.ids.productId, clientQueueId)).toBe(0);
    } finally {
      await deleteMediaData(product.ids.productId);
      await product.cleanup();
    }
  });
});

describe('mediaUpload.markUploaded / .markFailed — ownership by the FULL key (criterion 6)', () => {
  it('given a valid clientQueueId under ANOTHER Product’s id, when markUploaded / markFailed run, then they are denied and nothing changes', async () => {
    const productA = await makeProductFixture();
    const productB = await makeProductFixture();
    const { rawToken } = await fullyAuthedSession(adminUserId);
    const clientQueueId = 'shared-q';
    try {
      // The row belongs to productA.
      await enqueueMediaUpload(
        {
          productId: productA.ids.productId,
          clientQueueId,
          originalFilename: 'a.jpg',
          bytes: 1024,
          idempotencyKey: newId(),
        },
        requestFor(rawToken),
      );

      // markUploaded under productB with the SAME clientQueueId — no (productB, shared-q) row exists.
      const uploaded = await markMediaUploadUploadedAction(
        {
          productId: productB.ids.productId,
          clientQueueId,
          cloudinaryPublicId: `products/${productB.ids.productId}/x`,
          width: 3000,
          height: 2000,
          idempotencyKey: newId(),
        },
        requestFor(rawToken),
      );
      expect(uploaded.ok).toBe(false);

      const failed = await markMediaUploadFailedAction(
        {
          productId: productB.ids.productId,
          clientQueueId,
          errorMessage: 'network dropped',
          idempotencyKey: newId(),
        },
        requestFor(rawToken),
      );
      expect(failed.ok).toBe(false);

      // productA's row is untouched — still PENDING, no publicId, no error.
      const rowA = await readStaging(productA.ids.productId, clientQueueId);
      expect(rowA?.status).toBe('PENDING');
      expect(rowA?.cloudinaryPublicId).toBeNull();
      expect(rowA?.errorMessage).toBeNull();
      // productB has no such row at all.
      expect(await countStaging(productB.ids.productId, clientQueueId)).toBe(0);
    } finally {
      await deleteMediaData(productA.ids.productId);
      await deleteMediaData(productB.ids.productId);
      await productA.cleanup();
      await productB.cleanup();
    }
  });

  it('given the owning Product, when markUploaded then markFailed run, then the row moves UPLOADED then FAILED (retryable, never cleared)', async () => {
    const product = await makeProductFixture();
    const { rawToken } = await fullyAuthedSession(adminUserId);
    const clientQueueId = 'file-flow';
    try {
      await enqueueMediaUpload(
        {
          productId: product.ids.productId,
          clientQueueId,
          originalFilename: 'flow.jpg',
          bytes: 1024,
          idempotencyKey: newId(),
        },
        requestFor(rawToken),
      );

      const uploaded = await markMediaUploadUploadedAction(
        {
          productId: product.ids.productId,
          clientQueueId,
          cloudinaryPublicId: `products/${product.ids.productId}/flow`,
          width: 3000,
          height: 2000,
          dominantHex: '#112233',
          idempotencyKey: newId(),
        },
        requestFor(rawToken),
      );
      expect(uploaded.ok).toBe(true);
      expect((await readStaging(product.ids.productId, clientQueueId))?.status).toBe('UPLOADED');

      const failed = await markMediaUploadFailedAction(
        {
          productId: product.ids.productId,
          clientQueueId,
          errorMessage: 'derivation failed downstream',
          idempotencyKey: newId(),
        },
        requestFor(rawToken),
      );
      expect(failed.ok).toBe(true);
      const row = await readStaging(product.ids.productId, clientQueueId);
      expect(row?.status).toBe('FAILED');
      // A failure NEVER clears the row.
      expect(await countStaging(product.ids.productId, clientQueueId)).toBe(1);
    } finally {
      await deleteMediaData(product.ids.productId);
      await product.cleanup();
    }
  });
});

describe('the publish gate sees the staging table (criterion 7)', () => {
  it('given a Product with a FAILED MediaUpload row, when the gate is evaluated, then condition 12 fails', async () => {
    const product = await makeProductFixture();
    const { rawToken } = await fullyAuthedSession(adminUserId);
    const clientQueueId = 'file-broken';
    try {
      await enqueueMediaUpload(
        {
          productId: product.ids.productId,
          clientQueueId,
          originalFilename: 'broken.jpg',
          bytes: 1024,
          idempotencyKey: newId(),
        },
        requestFor(rawToken),
      );
      await markMediaUploadFailedAction(
        {
          productId: product.ids.productId,
          clientQueueId,
          errorMessage: 'upload failed',
          idempotencyKey: newId(),
        },
        requestFor(rawToken),
      );

      const facts = await loadPublishGateInput(consoleDatabase.dbUnpooled, product.ids.productId);
      expect(facts).not.toBeNull();
      const failures = evaluatePublishGate(facts!.gateInput);
      // The staging half and the gate half are wired to the SAME table.
      expect(failures.map((f) => f.code)).toContain('MEDIA_UPLOAD_INCOMPLETE');
    } finally {
      await deleteMediaData(product.ids.productId);
      await product.cleanup();
    }
  });
});
