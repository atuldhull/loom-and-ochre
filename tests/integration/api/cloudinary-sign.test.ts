import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { POST } from '../../../apps/console/src/app/api/cloudinary/sign/route';
import { env } from '../../../apps/console/src/env';
import { consoleDatabase } from '../../../apps/console/src/server/database';
import {
  deleteAdminFixtures,
  insertAdminUser,
} from '../../console/helpers/admin-session-fixtures';
import { makeProductFixture } from '../../db/helpers/product-fixture';
import {
  closeAllPools,
  fullyAuthedSession,
  signRouteRequest,
} from '../helpers/media-fixtures';

/**
 * Phase 35e §6 — the signing route (`POST /api/cloudinary/sign`) against a REAL Postgres, the
 * client stubbed hostile (criterion 2). Unauthenticated is denied; a caller whose mode lacks
 * `media.write` is denied; a body echoing `folder` / `public_id` / `upload_preset` /
 * `transformation` is REJECTED with no signature; a valid body returns a signature over
 * SERVER-CHOSEN params only.
 *
 * Cloudinary is "configured" for these tests by writing test credentials onto the console's env
 * object (the route reads `env.CLOUDINARY_*` live); one test flips it back to prove the DEGRADED
 * named refusal. No real Cloudinary call is ever made — the route only computes a signature.
 */

let adminUserId: string;
let product: Awaited<ReturnType<typeof makeProductFixture>>;

afterAll(async () => {
  await closeAllPools();
});

beforeEach(async () => {
  adminUserId = await insertAdminUser({ isActive: true });
  product = await makeProductFixture();
  env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
  env.CLOUDINARY_API_KEY = 'test-key';
  env.CLOUDINARY_API_SECRET = 'test-secret';
});

afterEach(async () => {
  await product.cleanup();
  await deleteAdminFixtures(adminUserId);
  env.CLOUDINARY_CLOUD_NAME = 'unconfigured';
  env.CLOUDINARY_API_KEY = 'unconfigured';
  env.CLOUDINARY_API_SECRET = 'unconfigured';
});

async function bodyText(response: Response): Promise<string> {
  return response.text();
}

describe('the signing route refuses everything hostile (criterion 2)', () => {
  it('given no session, when the route is called, then it is the generic 404 and there is NO signature', async () => {
    const response = await POST(
      signRouteRequest({
        rawToken: null,
        body: { productId: product.ids.productId, clientQueueId: 'abc' },
      }),
    );

    expect(response.status).toBe(404);
    expect(await bodyText(response)).not.toContain('signature');
  });

  it('given a fully-authed STAFF_FULFILMENT (a mode WITHOUT media.write), when the route is called, then it is denied with NO signature', async () => {
    // NOTE [flagged in the report]: 35e §6 wrote "STAFF_EDITOR denied", but the transcribed
    // §24.1.4 matrix (core/access/capabilities) GRANTS STAFF_EDITOR media.write — so the
    // canon-correct proof of "a non-owner-capability mode is denied" uses a staff role that truly
    // lacks media.write. STAFF_FULFILMENT holds orders.write and nothing media.
    await consoleDatabase.dbUnpooled.execute(
      sql`UPDATE "AdminUser" SET "role" = 'STAFF_FULFILMENT' WHERE "id" = ${adminUserId}`,
    );
    const { rawToken } = await fullyAuthedSession(adminUserId);

    const response = await POST(
      signRouteRequest({
        rawToken,
        body: { productId: product.ids.productId, clientQueueId: 'abc' },
      }),
    );

    expect(response.status).toBe(404);
    expect(await bodyText(response)).not.toContain('signature');
  });

  it.each([
    ['folder', { folder: '../../evil' }],
    ['public_id', { public_id: 'whatever' }],
    ['upload_preset', { upload_preset: 'unsigned' }],
    ['transformation', { transformation: 'f_auto' }],
    ['eager', { eager: 'w_4000' }],
    ['notification_url', { notification_url: 'https://evil.example/hook' }],
  ])('given a body echoing a client-supplied %s, when the route is called, then it is REJECTED with NO signature', async (_label, extra) => {
    const { rawToken } = await fullyAuthedSession(adminUserId);

    const response = await POST(
      signRouteRequest({
        rawToken,
        body: { productId: product.ids.productId, clientQueueId: 'abc', ...extra },
      }),
    );

    // Rejected — the strict schema fails, and the response is the generic 404, which has no signature.
    expect(response.status).toBe(404);
    expect(await bodyText(response)).not.toContain('signature');
  });
});

describe('the signing route on the happy path', () => {
  it('given a valid body from the owner, when the route is called, then a signature over SERVER-CHOSEN params comes back', async () => {
    const { rawToken } = await fullyAuthedSession(adminUserId);

    const response = await POST(
      signRouteRequest({
        rawToken,
        body: { productId: product.ids.productId, clientQueueId: 'file-abc' },
      }),
    );

    expect(response.status).toBe(200);
    const payload = JSON.parse(await bodyText(response)) as Record<string, unknown>;

    // A real signature (Cloudinary's SHA-1 is 40 hex chars).
    expect(typeof payload.signature).toBe('string');
    expect(payload.signature).toMatch(/^[0-9a-f]{40}$/);

    // The folder is derived from the SERVER-verified productId; the public_id from clientQueueId.
    // Nothing the client could have sent beyond those two shaped the signed request.
    expect(payload.folder).toBe(`products/${product.ids.productId}`);
    expect(payload.publicId).toBe('file-abc');
    // Pinned, server-chosen constants — never a client echo.
    expect(payload.format).toBe('jpg');
    expect(payload.transformation).toBe('f_jpg,q_90,cs_srgb,fl_strip_profile');

    // The API SECRET never leaves the server.
    const raw = JSON.stringify(payload);
    expect(raw).not.toContain('test-secret');
    expect(raw).not.toContain('../../evil');
  });
});

describe('DEGRADED{cloudinary} is a NAMED refusal, not a 500', () => {
  it('given Cloudinary is not configured, when the owner calls the route, then it is a named MEDIA_UPLOADS_UNAVAILABLE (503), not a 500', async () => {
    env.CLOUDINARY_CLOUD_NAME = 'unconfigured';
    env.CLOUDINARY_API_KEY = 'unconfigured';
    env.CLOUDINARY_API_SECRET = 'unconfigured';
    const { rawToken } = await fullyAuthedSession(adminUserId);

    const response = await POST(
      signRouteRequest({
        rawToken,
        body: { productId: product.ids.productId, clientQueueId: 'abc' },
      }),
    );

    expect(response.status).toBe(503);
    const payload = JSON.parse(await bodyText(response)) as { error: string };
    expect(payload.error).toBe('MEDIA_UPLOADS_UNAVAILABLE');
  });
});
