import { db } from '@repo/db';
import type { Page } from '@playwright/test';
import { sql } from 'drizzle-orm';

/**
 * Phase 35h e2e helpers. Cloudinary is UNCONFIGURED in this environment, so the browser → Cloudinary
 * upload leg is STUBBED with Playwright route interception (the signing route still produces a real
 * signature under the test Cloudinary env in playwright.config.ts). We never hit a real account.
 */

/** A tiny opaque "image" — the uploader reads its size and slices it; it need not decode. */
export function fakeImageFiles(
  count: number,
  prefix = 'photo',
): { name: string; mimeType: string; buffer: Buffer }[] {
  return Array.from({ length: count }, (_, index) => ({
    name: `${prefix}-${String(index + 1).padStart(2, '0')}.jpg`,
    mimeType: 'image/jpeg',
    // A few KB of bytes so there is real progress to report; content is irrelevant to the stub.
    buffer: Buffer.alloc(4096, index + 1),
  }));
}

/**
 * Intercept every POST to Cloudinary's REST endpoint. During the first pass, the first `failFirst`
 * DISTINCT files (by `X-Unique-Upload-Id` = clientQueueId) FAIL every attempt; the rest succeed.
 * Call `allowAll()` to make a subsequent retry of the failed files succeed — proving a retry reuses
 * the same `clientQueueId` and creates no second row.
 */
export async function stubCloudinaryUploads(
  page: Page,
  options: { failFirst: number; counter?: { hits: number } },
): Promise<{ allowAll: () => void; hits: () => number }> {
  const chosenToFail = new Set<string>();
  const counter = options.counter ?? { hits: 0 };
  let allowAll = false;

  // The upload is a cross-origin XHR with custom headers (X-Unique-Upload-Id, Content-Range), so the
  // browser sends a CORS PREFLIGHT and needs CORS headers on the response — exactly as the real
  // Cloudinary endpoint returns. Without this the browser blocks every upload and nothing resolves.
  const corsHeaders: Record<string, string> = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type, x-unique-upload-id, content-range',
  };

  await page.route('https://api.cloudinary.com/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: corsHeaders, body: '' });
      return;
    }
    counter.hits += 1;
    const uid = request.headers()['x-unique-upload-id'] ?? `anon-${String(Math.random())}`;
    if (!allowAll) {
      if (chosenToFail.size < options.failFirst && !chosenToFail.has(uid)) chosenToFail.add(uid);
      if (chosenToFail.has(uid)) {
        await route.abort('failed');
        return;
      }
    }
    await route.fulfill({
      status: 200,
      headers: { ...corsHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ public_id: `products/stub/${uid}`, width: 3000, height: 2000 }),
    });
  });

  return {
    allowAll: () => {
      allowAll = true;
    },
    hits: () => counter.hits,
  };
}

/** How many MediaUpload rows this Product has (the no-duplicate-on-retry proof). */
export async function countMediaUploads(productId: string): Promise<number> {
  const result = await db.execute(
    sql`SELECT count(*)::int AS "n" FROM "MediaUpload" WHERE "productId" = ${productId}`,
  );
  return (result.rows[0] as { n: number }).n;
}

/** How many live Media rows this Product has. */
export async function countMedia(productId: string): Promise<number> {
  const result = await db.execute(
    sql`SELECT count(*)::int AS "n" FROM "Media"
        WHERE "ownerType" = 'PRODUCT' AND "ownerId" = ${productId} AND "deletedAt" IS NULL`,
  );
  return (result.rows[0] as { n: number }).n;
}

/** The Product's current status (to prove it went PUBLISHED, or stayed DRAFT on a refusal). */
export async function readProductStatus(productId: string): Promise<string> {
  const result = await db.execute(
    sql`SELECT "status" FROM "Product" WHERE "id" = ${productId}`,
  );
  return (result.rows[0] as { status: string }).status;
}

const FORTY_WORDS =
  'This piece was made by hand over several unhurried days in a small studio, dyed and worked in ' +
  'natural light until the colour sat exactly right, then finished slowly, checked twice, and set ' +
  'aside to rest before it was ever photographed for sale here today now.';

/**
 * Make everything BUT the photographs publishable, by direct SQL — copy (≥40 words each) and the
 * four required tag types from the seeded vocabulary. The fixture already sets category, customs,
 * variant weight/dimensions, INR price and the Piece. After this, the ONLY gate failures are the
 * media conditions, so the FLOW-21 e2e can drive a real Publish → PUBLISHED once photos are added,
 * WITHOUT a price step-up (price is phase 33's guarded path, e2e-proven by the passkey harness).
 */
export async function seedPublishableExceptMedia(productId: string): Promise<void> {
  await db.execute(sql`
    UPDATE "Product"
    SET "descriptionHtml" = ${`<p>${FORTY_WORDS}</p>`},
        "storyHtml" = ${`<p>${FORTY_WORDS}</p>`}
    WHERE "id" = ${productId}
  `);
  for (const type of ['material', 'technique', 'colour-family', 'size-class']) {
    await db.execute(sql`
      INSERT INTO "ProductTag" ("productId", "tagId")
      SELECT ${productId}, "id" FROM "Tag"
      WHERE "type" = ${type} AND "deletedAt" IS NULL AND "isDerived" = false
      ORDER BY "slug" ASC
      LIMIT 1
      ON CONFLICT DO NOTHING
    `);
  }
}
