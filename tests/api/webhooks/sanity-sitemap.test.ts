import { createHmac, randomUUID } from 'node:crypto';

import { pools } from '@repo/db';
import { env } from '@repo/env';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { POST } from '../../../apps/storefront/src/app/api/webhooks/sanity/route';
import { SITEMAP_CACHE_TAG } from '../../../apps/storefront/src/lib/sitemap/documents';
import { __resetRevalidateStub, revalidateTagCalls } from '../next-cache-stub';

/**
 * Phase 15c §5 AC 7 / AC 7a — the one line 15c added to the Sanity webhook, and the gate that
 * line sits behind.
 *
 * The change is `sitemap` joining the always-revalidated tag list in `revalidation.ts`. It is
 * one string, and it is the single most dangerous line in this sub-phase: **if a forged
 * payload could reach it, we would have converted a doorbell into an unauthenticated
 * cache-purge endpoint** — one an attacker could hold in a loop to keep every sitemap document
 * permanently cold. So this spec proves the two halves separately: a CORRECTLY SIGNED delivery
 * revalidates `sitemap` alongside its phase-12 tags, and every rejection mode phase 12c defined
 * still revalidates NOTHING AT ALL.
 *
 * Phase 12c's own webhook spec (`tests/api/webhooks/sanity.test.ts`) still passes with its
 * signature-gate assertions untouched; only its exact-set tag expectations gained `sitemap`.
 */

const SECRET = env.SANITY_WEBHOOK_SECRET;

function sign(rawBody: string, tSeconds = Math.floor(Date.now() / 1000)): string {
  const v1 = createHmac('sha256', SECRET).update(`${tSeconds}.${rawBody}`).digest('base64url');
  return `t=${tSeconds},v1=${v1}`;
}

function post(
  payload: Record<string, unknown>,
  opts: { signature?: string | null; tSeconds?: number } = {},
): Request {
  const rawBody = JSON.stringify(payload);
  const headers = new Headers({ 'content-type': 'application/json' });
  const signature = 'signature' in opts ? opts.signature : sign(rawBody, opts.tSeconds);
  if (signature !== null && signature !== undefined) {
    headers.set('sanity-webhook-signature', signature);
  }
  return new Request('http://localhost/api/webhooks/sanity', {
    method: 'POST',
    body: rawBody,
    headers,
  });
}

function newDoc(type: string, extra: Record<string, unknown> = {}) {
  // A prefix of this file's OWN, so the cleanup below cannot delete rows phase 12c's spec is
  // still using — the two files run in parallel workers against one database.
  return {
    _id: `test-sitemap-${randomUUID()}`,
    _rev: `rev-${randomUUID()}`,
    _type: type,
    ...extra,
  };
}

beforeEach(() => {
  __resetRevalidateStub();
});

afterAll(async () => {
  await pools.poolUnpooled.query(
    `DELETE FROM "WebhookEvent" WHERE "externalEventId" LIKE 'test-sitemap-%'`,
  );
  await pools.pool.end();
  await pools.poolUnpooled.end();
});

describe('AC 7 — a correctly signed delivery revalidates `sitemap` AND its phase-12 tags', () => {
  it('given a signed PAGE, then page:{slug}, content:{id} and sitemap are all revalidated', async () => {
    const doc = newDoc('PAGE', { slug: 'shipping' });

    const response = await POST(post(doc));

    expect(response.status).toBe(200);
    // A `/pages/{slug}` carries a Sanity `_updatedAt` as its sitemap `<lastmod>` (15b), so the
    // sitemap really is stale after this delivery — this is not a defensive extra.
    expect(new Set(revalidateTagCalls)).toEqual(
      new Set([`content:${doc._id}`, SITEMAP_CACHE_TAG, 'page:shipping']),
    );
  });

  it('given a signed JOURNAL_POST, then the phase-12 journal tags survive alongside sitemap', async () => {
    const doc = newDoc('JOURNAL_POST', { slug: 'the-first-firing' });

    const response = await POST(post(doc));

    expect(response.status).toBe(200);
    expect(new Set(revalidateTagCalls)).toEqual(
      new Set([`content:${doc._id}`, SITEMAP_CACHE_TAG, 'journal', `journal:${doc._id}`]),
    );
  });

  it('given the tag string, then it is the SAME one the six sitemap routes cache under', () => {
    // Not a second tag scheme (§2.3). The webhook, the revalidate seam and the six routes all
    // read this one constant from `lib/sitemap/documents.ts`.
    expect(SITEMAP_CACHE_TAG).toBe('sitemap');
    expect(revalidateTagCalls).toHaveLength(0);
  });
});

describe('AC 7a — the signature gate is intact: a forged payload revalidates NOTHING', () => {
  const rejections: Array<{ name: string; request: () => Request }> = [
    {
      name: 'unsigned',
      request: () => post(newDoc('PAGE', { slug: 'about' }), { signature: null }),
    },
    {
      name: 'wrongly signed (a valid HMAC over a different body)',
      request: () => {
        const doc = newDoc('PAGE', { slug: 'about' });
        return post(doc, { signature: sign(JSON.stringify({ ...doc, _rev: 'tampered' })) });
      },
    },
    {
      name: 'a v1 of the wrong byte length',
      request: () => {
        const t = Math.floor(Date.now() / 1000);
        // 16 bytes where a real HMAC-SHA256 is 32: `timingSafeEqual` would RangeError on it.
        const shortV1 = Buffer.alloc(16, 7).toString('base64url');
        return post(newDoc('PAGE', { slug: 'about' }), { signature: `t=${t},v1=${shortV1}` });
      },
    },
    {
      name: 'a 6-minute-stale timestamp',
      request: () =>
        post(newDoc('PAGE', { slug: 'about' }), {
          tSeconds: Math.floor(Date.now() / 1000) - 6 * 60,
        }),
    },
  ];

  for (const rejection of rejections) {
    it(`given a ${rejection.name} delivery, then 401, empty body, and zero tags — sitemap included`, async () => {
      const response = await POST(rejection.request());

      expect(response.status).toBe(401);
      expect(await response.text()).toBe('');
      expect(revalidateTagCalls).toHaveLength(0);
      expect(revalidateTagCalls).not.toContain(SITEMAP_CACHE_TAG);
    });
  }
});
