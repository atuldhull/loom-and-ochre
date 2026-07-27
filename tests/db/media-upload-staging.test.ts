import { newId } from '@repo/core';
import { pools } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';

import { makeProductFixture } from './helpers/product-fixture';

/**
 * Phase 35a acceptance (§5, criterion 7): "MediaUpload" — the resumable-upload staging table.
 * The unique index and the status CHECK are proven against the REAL database (DM-07). Each
 * refusal asserts the POSTGRES constraint NAME.
 *
 * Parallel-safe: each test mints its own Product (uuid-suffixed) and its own MediaUpload rows,
 * and cleans up. No TRUNCATE.
 */

async function query<Row>(text: string, params: unknown[] = []): Promise<Row[]> {
  const result = await pools.poolUnpooled.query(text, params);
  return result.rows as Row[];
}

async function expectRefusedBy(constraintName: string, text: string, params: unknown[] = []) {
  let caught: { constraint?: string; message?: string } | undefined;
  try {
    await pools.poolUnpooled.query(text, params);
  } catch (error) {
    caught = error as { constraint?: string; message?: string };
  }
  expect(caught, `expected Postgres to refuse via ${constraintName}`).toBeDefined();
  expect(caught?.constraint, caught?.message).toBe(constraintName);
}

const INSERT_UPLOAD = `
  INSERT INTO "MediaUpload" (
    "id", "productId", "clientQueueId", "originalFilename", "bytes", "width", "height", "status"
  ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`;

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('MediaUpload staging table (criterion 7 — §2.2)', () => {
  it('given a staged upload, when a reload replays the queue with the SAME (productId, clientQueueId), then uq_media_upload_product_id_client_queue_id refuses the second row', async () => {
    const fixture = await makeProductFixture();
    const { productId } = fixture.ids;
    const firstId = newId();
    try {
      await query(INSERT_UPLOAD, [
        firstId,
        productId,
        'queue-item-1',
        'red-bear-rattle.jpg',
        204_800,
        2400,
        3600,
        'PENDING',
      ]);
      // A reload must not enqueue a second row for the same file.
      await expectRefusedBy('uq_media_upload_product_id_client_queue_id', INSERT_UPLOAD, [
        newId(),
        productId,
        'queue-item-1',
        'red-bear-rattle-again.jpg',
        204_800,
        2400,
        3600,
        'PENDING',
      ]);
      // A DIFFERENT clientQueueId under the same Product is fine.
      const secondId = newId();
      await query(INSERT_UPLOAD, [
        secondId,
        productId,
        'queue-item-2',
        'texture-macro.jpg',
        102_400,
        2000,
        2000,
        'UPLOADING',
      ]);
      const rows = await query<{ count: string }>(
        `SELECT count(*) AS count FROM "MediaUpload" WHERE "productId" = $1`,
        [productId],
      );
      expect(rows[0]?.count).toBe('2');
    } finally {
      await query(`DELETE FROM "MediaUpload" WHERE "productId" = $1`, [productId]);
      await fixture.cleanup();
    }
  });

  it('given a staged upload, when its status is outside the four allowed values, then chk_media_upload_status refuses it — and each of the four is accepted', async () => {
    const fixture = await makeProductFixture();
    const { productId } = fixture.ids;
    try {
      await expectRefusedBy('chk_media_upload_status', INSERT_UPLOAD, [
        newId(),
        productId,
        'bad-status',
        'file.jpg',
        1024,
        10,
        10,
        'DONE', // not one of PENDING | UPLOADING | UPLOADED | FAILED
      ]);
      const statuses = ['PENDING', 'UPLOADING', 'UPLOADED', 'FAILED'] as const;
      for (const [index, status] of statuses.entries()) {
        await query(INSERT_UPLOAD, [
          newId(),
          productId,
          `status-${status}-${String(index)}`,
          'file.jpg',
          1024,
          10,
          10,
          status,
        ]);
      }
      const rows = await query<{ count: string }>(
        `SELECT count(*) AS count FROM "MediaUpload" WHERE "productId" = $1`,
        [productId],
      );
      expect(rows[0]?.count).toBe('4');
    } finally {
      await query(`DELETE FROM "MediaUpload" WHERE "productId" = $1`, [productId]);
      await fixture.cleanup();
    }
  });
});
