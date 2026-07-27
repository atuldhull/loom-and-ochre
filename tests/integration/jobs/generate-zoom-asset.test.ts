import { ZOOM_ELIGIBLE_ROLES } from '@repo/core';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { generateZoomAsset } from '../../../apps/console/src/jobs/generate-zoom-asset';
import { makeProductFixture } from '../../db/helpers/product-fixture';
import {
  closeAllPools,
  deleteMediaData,
  insertMediaDirect,
  readMedia,
} from '../helpers/media-fixtures';

/**
 * Phase 35e §6 — `jobs/generate-zoom-asset` against a REAL Postgres (criterion 5). The three
 * zoom-eligible roles with a large-enough source get a `zoomAssetPublicId`; a source below 2,000 px
 * stays NULL and reports the NAMED "too small" state; a second run for the same `mediaId` is a
 * no-op. Cloudinary is stubbed at the ADAPTER boundary by NOT being needed here — the job records a
 * public id and never calls the vendor (the delivery URL builder does, at render time).
 */

let product: Awaited<ReturnType<typeof makeProductFixture>>;

afterAll(async () => {
  await closeAllPools();
});

beforeEach(async () => {
  product = await makeProductFixture();
});

afterEach(async () => {
  await deleteMediaData(product.ids.productId);
  await product.cleanup();
});

describe('the three zoom-eligible roles with a ≥2,000 px source', () => {
  it.each(ZOOM_ELIGIBLE_ROLES.map((role) => [role] as const))(
    'given a 3,000 px %s, when the job runs, then zoomAssetPublicId is populated',
    async (role) => {
      const mediaId = await insertMediaDirect({
        productId: product.ids.productId,
        role,
        width: 3000,
        height: 2400,
        cloudinaryPublicId: `products/${product.ids.productId}/${role.toLowerCase()}`,
      });

      const outcome = await generateZoomAsset(mediaId);

      expect(outcome.result).toBe('WRITTEN');
      const media = await readMedia(mediaId);
      expect(media?.zoomAssetPublicId).toBe(`products/${product.ids.productId}/${role.toLowerCase()}`);
    },
  );
});

describe('a non-eligible role and a too-small source', () => {
  it('given a 3,000 px PACKAGING shot (not a zoom role), when the job runs, then zoomAssetPublicId stays NULL', async () => {
    const mediaId = await insertMediaDirect({
      productId: product.ids.productId,
      role: 'PACKAGING',
      width: 3000,
      height: 2400,
    });

    const outcome = await generateZoomAsset(mediaId);

    expect(outcome.result).toBe('NOT_ELIGIBLE');
    expect((await readMedia(mediaId))?.zoomAssetPublicId).toBeNull();
  });

  it('given a 1,200 px HERO, when the job runs, then it stays NULL and reports the "too small" state', async () => {
    const mediaId = await insertMediaDirect({
      productId: product.ids.productId,
      role: 'HERO',
      width: 1200,
      height: 900,
    });

    const outcome = await generateZoomAsset(mediaId);

    expect(outcome.result).toBe('TOO_SMALL');
    if (outcome.result === 'TOO_SMALL') {
      expect(outcome.longEdgePx).toBe(1200);
      expect(outcome.message).toContain('too small to zoom');
    }
    expect((await readMedia(mediaId))?.zoomAssetPublicId).toBeNull();
  });
});

describe('idempotency — keyed by mediaId', () => {
  it('given a HERO whose zoom asset is already recorded, when the job runs again, then it writes nothing new', async () => {
    const mediaId = await insertMediaDirect({
      productId: product.ids.productId,
      role: 'HERO',
      width: 4000,
      height: 3000,
      cloudinaryPublicId: `products/${product.ids.productId}/hero`,
    });

    const first = await generateZoomAsset(mediaId);
    expect(first.result).toBe('WRITTEN');

    const second = await generateZoomAsset(mediaId);
    expect(second.result).toBe('ALREADY_SET');
    // The recorded value is unchanged.
    expect((await readMedia(mediaId))?.zoomAssetPublicId).toBe(
      `products/${product.ids.productId}/hero`,
    );
  });

  it('given a missing mediaId, when the job runs, then it is a no-op MISSING outcome', async () => {
    const outcome = await generateZoomAsset('00000000-0000-7000-8000-000000000000');
    expect(outcome.result).toBe('MISSING');
  });
});
