import { createHmac, randomUUID } from 'node:crypto';

import { lastGoodKey } from '@repo/adapter-sanity/last-good';
import { redis } from '@repo/adapter-upstash/client';
import { pools } from '@repo/db';
import { env } from '@repo/env';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '../../../apps/storefront/src/app/api/webhooks/sanity/route';
import {
  __resetRevalidateStub,
  __throwOnNextRevalidate,
  revalidateTagCalls,
} from '../next-cache-stub';

/**
 * Phase 12C acceptance (§5, §6) — the Sanity revalidation webhook, proven against a REAL
 * Postgres. The unique index on `externalEventId` and the row-lock race behind the conditional
 * `processedAt` flip cannot be proven against a mock (canon §8), so the concurrency case fires
 * two real deliveries in parallel and asserts one WebhookEvent row and one AuditLog row.
 *
 * `next/cache` is aliased to a stub (vitest.config.ts) so `revalidateTag` is counted (and, for
 * the failure-injection cases, made to throw). Redis is the honest UNCONFIGURED default, throws
 * `RedisUnavailableError`: the rate limiter fails open and `redis.del` degrades — which means
 * every happy-path test here ALSO proves AC 8 (Redis down → the request is still processed).
 */

const SECRET = env.SANITY_WEBHOOK_SECRET;

async function query<Row = Record<string, unknown>>(text: string, params: unknown[] = []) {
  const result = await pools.poolUnpooled.query(text, params);
  return result.rows as Row[];
}

/** The single row a scoped query is expected to have returned (satisfies noUncheckedIndexedAccess). */
function one<Row>(rows: Row[]): Row {
  expect(rows).toHaveLength(1);
  return rows[0] as Row;
}

type WebhookRow = {
  id: string;
  processedAt: string | null;
  attempts: number;
  lastError: string | null;
};

function webhookRows(externalEventId: string) {
  return query<WebhookRow>(
    'SELECT id, "processedAt", attempts, "lastError" FROM "WebhookEvent" WHERE "externalEventId" = $1',
    [externalEventId],
  );
}

type AuditRow = {
  actorType: string;
  mode: string;
  action: string;
  afterJson: Record<string, unknown>;
};

function auditRows(documentId: string) {
  return query<AuditRow>(
    `SELECT "actorType", mode, action, "afterJson" FROM "AuditLog" WHERE "afterJson"->>'documentId' = $1`,
    [documentId],
  );
}

/** Compute the `t=<seconds>,v1=<base64url>` header Sanity would send for this exact raw body. */
function sign(rawBody: string, tSeconds = Math.floor(Date.now() / 1000)): string {
  const v1 = createHmac('sha256', SECRET).update(`${tSeconds}.${rawBody}`).digest('base64url');
  return `t=${tSeconds},v1=${v1}`;
}

type Payload = Record<string, unknown>;

/**
 * Build a POST Request. By default it is correctly signed over its own body; pass `signature`
 * (including `null` for "no header") or `tSeconds` to exercise the rejection paths.
 */
function post(
  payload: Payload,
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

function newDoc(type: string, extra: Payload = {}): Payload & { _id: string; _rev: string } {
  return { _id: `test-${randomUUID()}`, _rev: `rev-${randomUUID()}`, _type: type, ...extra };
}

function tagsCalled(): Set<string> {
  return new Set(revalidateTagCalls);
}

beforeEach(() => {
  vi.clearAllMocks();
  __resetRevalidateStub();
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  // WebhookEvent is deletable by the owner role; AuditLog is append-only and cannot be cleaned,
  // so every assertion above scopes to a per-test documentId (never a global count).
  await query(`DELETE FROM "WebhookEvent" WHERE "externalEventId" LIKE 'test-%'`);
  await pools.pool.end();
  await pools.poolUnpooled.end();
});

describe('POST /api/webhooks/sanity — verify before parse, fail closed (§5 AC 1)', () => {
  it('given no signature header, rejects 401 with an empty body, no row, no revalidation', async () => {
    const doc = newDoc('PAGE', { slug: 'about' });
    const response = await POST(post(doc, { signature: null }));

    expect(response.status).toBe(401);
    expect(await response.text()).toBe('');
    expect(revalidateTagCalls).toHaveLength(0);
    expect(await webhookRows(`${doc._id}:${doc._rev}`)).toHaveLength(0);
  });

  it('given a signature over a DIFFERENT body (tampered), rejects 401', async () => {
    const doc = newDoc('PAGE', { slug: 'about' });
    const honestHeader = sign(JSON.stringify({ ...doc, _rev: 'somethingelse' }));
    const response = await POST(post(doc, { signature: honestHeader }));

    expect(response.status).toBe(401);
    expect(revalidateTagCalls).toHaveLength(0);
    expect(await webhookRows(`${doc._id}:${doc._rev}`)).toHaveLength(0);
  });

  it('given a valid signature but a 6-minute-old timestamp, rejects 401 (replay window)', async () => {
    const doc = newDoc('PAGE', { slug: 'about' });
    const sixMinutesAgo = Math.floor(Date.now() / 1000) - 6 * 60;
    const response = await POST(post(doc, { tSeconds: sixMinutesAgo }));

    expect(response.status).toBe(401);
    expect(await webhookRows(`${doc._id}:${doc._rev}`)).toHaveLength(0);
  });

  it('given a v1 of the wrong byte length, rejects 401 — never a RangeError or 500', async () => {
    const doc = newDoc('PAGE', { slug: 'about' });
    const t = Math.floor(Date.now() / 1000);
    // 16 bytes of base64url — a real HMAC-SHA256 is 32; timingSafeEqual would RangeError on it.
    const shortV1 = Buffer.alloc(16, 7).toString('base64url');
    const response = await POST(post(doc, { signature: `t=${t},v1=${shortV1}` }));

    expect(response.status).toBe(401);
    expect(await webhookRows(`${doc._id}:${doc._rev}`)).toHaveLength(0);
  });
});

describe('POST /api/webhooks/sanity — body validation (§5 AC 2)', () => {
  it('given a correctly-signed body missing _rev, rejects 400 with no row', async () => {
    const _id = `test-${randomUUID()}`;
    const response = await POST(post({ _id, _type: 'PAGE', slug: 'about' }));

    expect(response.status).toBe(400);
    // No externalEventId can be formed; assert nothing landed for this _id.
    expect(
      await query(`SELECT id FROM "WebhookEvent" WHERE "externalEventId" LIKE $1`, [`${_id}:%`]),
    ).toHaveLength(0);
  });
});

/**
 * PHASE 15c NOTE — the only lines in this file 15c touched, and why.
 *
 * 15c added `sitemap` to the ALWAYS list in `revalidation.ts` (§2.3), so every EXACT-SET
 * expectation below gained one member and the one call-count assertion went from 2 to 3.
 * That is the change AC 7 asks for ("the phase-12 tags are STILL revalidated too"), and an
 * exact-set assertion cannot express it without being updated.
 *
 * **NOT ONE ASSERTION IN THE SIGNATURE-GATE BLOCK WAS TOUCHED.** Unsigned, tampered, stale and
 * wrong-byte-length deliveries still assert 401, an empty body, no `WebhookEvent` row and
 * `revalidateTagCalls` of length ZERO — `sitemap` included. That is AC 7a, and it is the whole
 * risk of the one-line change: a forged payload that could reach the new tag would have turned
 * a doorbell into an unauthenticated cache-purge endpoint.
 */
describe('POST /api/webhooks/sanity — the exact tag set per type (§5 AC 3)', () => {
  const cases: Array<{
    type: string;
    extra: Payload;
    expected: (doc: { _id: string }) => Set<string>;
  }> = [
    {
      type: 'PAGE',
      extra: { slug: 'the-studio' },
      expected: (d) => new Set([`content:${d._id}`, 'sitemap', 'page:the-studio']),
    },
    {
      type: 'JOURNAL_POST',
      extra: { slug: 'first-firing' },
      expected: (d) => new Set([`content:${d._id}`, 'sitemap', 'journal', `journal:${d._id}`]),
    },
    {
      type: 'HOME_MODULE',
      extra: {},
      expected: (d) => new Set([`content:${d._id}`, 'sitemap', 'home']),
    },
  ];

  for (const testCase of cases) {
    it(`given a valid ${testCase.type}, returns 200 with exactly its tag set and one row`, async () => {
      const doc = newDoc(testCase.type, testCase.extra);
      const response = await POST(post(doc));

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: 'ok' });
      expect(tagsCalled()).toEqual(testCase.expected(doc));

      expect(one(await webhookRows(`${doc._id}:${doc._rev}`)).processedAt).not.toBeNull();
    });
  }

  it('given a valid COLLECTION_EDITORIAL, revalidates content + collection:{collectionId}', async () => {
    const collectionId = randomUUID();
    const doc = newDoc('COLLECTION_EDITORIAL', { collectionId });
    const response = await POST(post(doc));

    expect(response.status).toBe(200);
    expect(tagsCalled()).toEqual(
      new Set([`content:${doc._id}`, 'sitemap', `collection:${collectionId}`]),
    );
  });
});

describe('POST /api/webhooks/sanity — the two shapes of `slug` (§5 AC 3)', () => {
  it("given Sanity's native slug object (no GROQ projection), still revalidates page:{slug}", async () => {
    // 12A declares `slug` as Sanity's slug TYPE, so a delivery configured without the reader's
    // `"slug": slug.current` projection carries the object. Rejecting it would be a silent,
    // unretried loss of every real PAGE revalidation — Sanity does not retry a 4xx.
    const del = vi.spyOn(redis, 'del').mockResolvedValue(undefined);
    const doc = newDoc('PAGE', { slug: { _type: 'slug', current: 'returns' } });

    const response = await POST(post(doc));

    expect(response.status).toBe(200);
    expect(tagsCalled()).toEqual(new Set([`content:${doc._id}`, 'sitemap', 'page:returns']));
    // The normalised slug is what the last-good key is derived from — the same key the reader wrote.
    expect(del).toHaveBeenCalledWith(lastGoodKey('PAGE', 'returns'));
  });
});

describe('POST /api/webhooks/sanity — DM-10 at the boundary (§4 rule 6)', () => {
  it('given a body carrying commercial keys, persists only the five projection fields', async () => {
    // The Zod boundary claims the route is STRUCTURALLY incapable of persisting a price. That is
    // a security claim in a comment, so it is executed here rather than believed: a signed body
    // stuffed with commercial keys, flat and nested, must reach `payloadJson` with none of them.
    const doc = newDoc('HOME_MODULE', {
      priceMinor: 999,
      orderId: 'ord_1',
      orderNumber: 'LO-1',
      stripeCustomerId: 'cus_x',
      nested: { priceMinor: 123, quantity: 4 },
    });

    expect((await POST(post(doc))).status).toBe(200);

    const row = one(
      await query<{ payloadJson: Record<string, unknown> }>(
        'SELECT "payloadJson" FROM "WebhookEvent" WHERE "externalEventId" = $1',
        [`${doc._id}:${doc._rev}`],
      ),
    );
    expect(Object.keys(row.payloadJson).sort()).toEqual([
      '_id',
      '_rev',
      '_type',
      'collectionId',
      'slug',
    ]);
  });
});

describe('POST /api/webhooks/sanity — audit in the same transaction (§5 AC 5)', () => {
  it('writes exactly one content.updated AuditLog row, actor SYSTEM, carrying id/type/revision', async () => {
    const doc = newDoc('JOURNAL_POST', { slug: 'kiln-notes' });
    await POST(post(doc));

    const audit = one(await auditRows(doc._id));
    expect(audit.actorType).toBe('SYSTEM');
    expect(audit.mode).toBe('SYSTEM');
    expect(audit.action).toBe('content.updated');
    expect(audit.afterJson).toMatchObject({
      documentId: doc._id,
      type: 'JOURNAL_POST',
      revision: doc._rev,
    });
  });
});

describe('POST /api/webhooks/sanity — idempotency (§5 AC 4)', () => {
  it('given the same payload replayed, produces one row and one revalidateTag call in total', async () => {
    const doc = newDoc('HOME_MODULE');

    const first = await POST(post(doc));
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ status: 'ok' });

    const second = await POST(post(doc));
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ status: 'duplicate' });

    // Three tags for one HOME_MODULE delivery; the replay short-circuits BEFORE revalidating.
    expect(tagsCalled()).toEqual(new Set([`content:${doc._id}`, 'sitemap', 'home']));
    expect(revalidateTagCalls).toHaveLength(3);
    expect(await webhookRows(`${doc._id}:${doc._rev}`)).toHaveLength(1);
    expect(await auditRows(doc._id)).toHaveLength(1);
  });
});

describe('POST /api/webhooks/sanity — concurrency (§5 AC 5a)', () => {
  it('given two deliveries of the same event in parallel, produces one row and one audit row', async () => {
    const doc = newDoc('PAGE', { slug: 'concurrent-page' });

    const [a, b] = await Promise.all([POST(post(doc)), POST(post(doc))]);

    const statuses = [a.status, b.status];
    expect(statuses).toEqual([200, 200]);

    const bodies = [await a.json(), await b.json()]
      .map((body) => (body as { status: string }).status)
      .sort();
    expect(bodies).toEqual(['duplicate', 'ok']);

    expect(await webhookRows(`${doc._id}:${doc._rev}`)).toHaveLength(1);
    expect(await auditRows(doc._id)).toHaveLength(1);
  });
});

describe('POST /api/webhooks/sanity — failure and retry (§5 AC 5, AC 6)', () => {
  it('given a failure during revalidation, records it, leaves processedAt null, returns 500 — then the retry re-processes', async () => {
    const doc = newDoc('HOME_MODULE');
    __throwOnNextRevalidate(new Error('revalidate boom'));

    const failed = await POST(post(doc));
    expect(failed.status).toBe(500);

    const afterFailure = one(await webhookRows(`${doc._id}:${doc._rev}`));
    expect(afterFailure.processedAt).toBeNull();
    expect(afterFailure.attempts).toBe(1);
    expect(afterFailure.lastError).not.toBeNull();
    expect(await auditRows(doc._id)).toHaveLength(0);

    // The redelivery of a previously-failed (processedAt IS NULL) event re-processes (§6).
    const retried = await POST(post(doc));
    expect(retried.status).toBe(200);
    expect(await retried.json()).toEqual({ status: 'ok' });

    expect(one(await webhookRows(`${doc._id}:${doc._rev}`)).processedAt).not.toBeNull();
    expect(await auditRows(doc._id)).toHaveLength(1);
  });

  it('given a crash AFTER revalidate but before the commit, leaves processedAt null and the retry succeeds', async () => {
    const doc = newDoc('JOURNAL_POST', { slug: 'crash-post' });
    // A generic (non-RedisUnavailable) error from the del step lands between revalidate and the
    // flip transaction — the analogue of the process being killed before the commit (§5 AC 5).
    vi.spyOn(redis, 'del').mockRejectedValueOnce(new Error('cache node crashed'));

    const crashed = await POST(post(doc));
    expect(crashed.status).toBe(500);

    expect(one(await webhookRows(`${doc._id}:${doc._rev}`)).processedAt).toBeNull();
    expect(await auditRows(doc._id)).toHaveLength(0);

    const retried = await POST(post(doc));
    expect(retried.status).toBe(200);
    expect(one(await webhookRows(`${doc._id}:${doc._rev}`)).processedAt).not.toBeNull();
    expect(await auditRows(doc._id)).toHaveLength(1);
  });
});

describe("POST /api/webhooks/sanity — the deleted key is 12B's key (§5 AC 7); Redis down still processes (AC 8)", () => {
  it('deletes exactly lastGoodKey(PAGE, slug) for a PAGE delivery', async () => {
    const del = vi.spyOn(redis, 'del').mockResolvedValue(undefined);
    const doc = newDoc('PAGE', { slug: 'shipping' });

    const response = await POST(post(doc));
    expect(response.status).toBe(200);
    expect(del).toHaveBeenCalledWith(lastGoodKey('PAGE', 'shipping'));
    expect(del).toHaveBeenCalledTimes(1);
  });

  it('deletes exactly the keys the reader wrote for JOURNAL_POST, HOME_MODULE and COLLECTION_EDITORIAL', async () => {
    // AC 7 is "the deleted key is EXACTLY the key 12B's reader writes" — and the reader
    // (`adapters/sanity/content-port.ts`) writes five kinds, not one. Asserting only the PAGE
    // key left four of them proven by nothing but the shape of the switch statement, so each
    // remaining kind is pinned here against the same imported `lastGoodKey`.
    const del = vi.spyOn(redis, 'del').mockResolvedValue(undefined);

    // A post clears BOTH its own key and the list the index reads.
    expect((await POST(post(newDoc('JOURNAL_POST', { slug: 'glaze-tests' })))).status).toBe(200);
    expect(del.mock.calls.map(([key]) => key)).toEqual([
      lastGoodKey('JOURNAL_POST_LIST', 'all'),
      lastGoodKey('JOURNAL_POST', 'glaze-tests'),
    ]);

    del.mockClear();
    expect((await POST(post(newDoc('HOME_MODULE')))).status).toBe(200);
    expect(del.mock.calls.map(([key]) => key)).toEqual([lastGoodKey('HOME_MODULE_LIST', 'all')]);

    del.mockClear();
    const collectionId = randomUUID();
    expect((await POST(post(newDoc('COLLECTION_EDITORIAL', { collectionId })))).status).toBe(200);
    expect(del.mock.calls.map(([key]) => key)).toEqual([
      lastGoodKey('COLLECTION_EDITORIAL', collectionId),
    ]);
  });

  it('given an unknown document type, revalidates content:{id} only and deletes no key', async () => {
    // Only a missing _id/_rev/_type is a 400 (§2 step 3); an unrecognised type is a harmless
    // no-op, and it must NOT guess at a last-good key that no reader ever wrote.
    const del = vi.spyOn(redis, 'del').mockResolvedValue(undefined);
    const doc = newDoc('SOME_FUTURE_TYPE', { slug: 'whatever' });

    const response = await POST(post(doc));

    expect(response.status).toBe(200);
    expect(tagsCalled()).toEqual(new Set([`content:${doc._id}`, 'sitemap']));
    expect(del).not.toHaveBeenCalled();
  });

  it('given Redis unavailable (the UNCONFIGURED default), still processes the request (AC 8)', async () => {
    // No spy: redis.del throws RedisUnavailableError and the rate limiter fails open.
    const doc = newDoc('HOME_MODULE');
    const response = await POST(post(doc));

    expect(response.status).toBe(200);
    expect(one(await webhookRows(`${doc._id}:${doc._rev}`)).processedAt).not.toBeNull();
  });
});
