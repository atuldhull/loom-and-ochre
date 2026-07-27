import { formatLastmod } from '@repo/core';
import { pools } from '@repo/db';
import { seoRepository } from '@repo/db/repositories/seo';
import { env } from '@repo/env';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '../../apps/storefront/src/app/api/internal/revalidate-sitemap/route';
import { loadSitemapChild } from '../../apps/storefront/src/lib/sitemap/documents';
import { revalidateSitemap, secretMatches } from '../../apps/storefront/src/lib/sitemap/revalidate';
import { createInMemorySitemapStateStore } from '../../apps/storefront/src/lib/sitemap/state-store';
import { makeProductFixture } from '../db/helpers/product-fixture';
import { __resetRevalidateStub, revalidateTagCalls } from './next-cache-stub';

/**
 * Phase 15c §5/§6 — the `JOB-08` seam, against a REAL Postgres with a STUBBED fetch.
 *
 * The whole point of this spec is that **the handler is drivable without a `Request`** (AC 8):
 * every case below calls `revalidateSitemap({ … })` directly, which is precisely what phase 27
 * will do when it lifts the function into `jobs/job-08-sitemap.ts`. One case exercises the
 * route wrapper, to prove the 401 and the `{ skipped }` body it is responsible for.
 *
 * `next/cache` is aliased to `tests/api/next-cache-stub.ts` (vitest.config.ts) so the exact set
 * of revalidated tags is assertable and `unstable_cache` is a passthrough — a cache in the
 * middle could only hide the answers these cases are asking for.
 *
 * `INDEXNOW_KEY` is stubbed IN A HOISTED BLOCK, before any import runs, because the adapter
 * reads it once at module load exactly as every other adapter reads its configuration. Without
 * it the client would (correctly) no-op and the fetch assertions would prove nothing.
 */

// The `{key}.txt` proof-of-ownership file the proxy serves — both halves of §5 AC 5 — has its
// own spec: `tests/api/indexnow-key-file.test.ts`.
vi.hoisted(() => {
  vi.stubEnv('INDEXNOW_KEY', 'testindexnowkey0123456789abcdef01');
});

const SECRET = env.REVALIDATE_SECRET;
const ORIGIN = env.NEXT_PUBLIC_SITE_URL.replace(/\/+$/, '');

type FetchCall = { url: string; body: { urlList: string[] } };

/** The url and the JSON body of a recorded call, without stringifying an object by accident. */
function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function bodyOf(init: RequestInit | undefined): string {
  return typeof init?.body === 'string' ? init.body : '{}';
}

/**
 * Replace `fetch` with a recorder and hand back a live view of the IndexNow calls only.
 *
 * The projection legitimately makes other outbound calls on this path — the Sanity content
 * port and the Upstash REST client both use `fetch` — and they are not what is being counted.
 * The array is filtered by ENDPOINT rather than by count, so a regression that pointed the
 * submission somewhere else (Google, above all — SEO-16) would read as ZERO IndexNow calls and
 * fail every assertion below.
 */
function stubFetch(): FetchCall[] {
  const indexNowCalls: FetchCall[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      if (url.startsWith('https://api.indexnow.org')) {
        indexNowCalls.push({ url, body: JSON.parse(bodyOf(init)) as FetchCall['body'] });
      }
      return Promise.resolve(new Response(null, { status: 200 }));
    }),
  );
  return indexNowCalls;
}

async function productUpdatedAt(productId: string): Promise<Date> {
  const result = await pools.poolUnpooled.query(
    'SELECT "updatedAt" FROM "Product" WHERE "id" = $1',
    [productId],
  );
  return new Date((result.rows[0] as { updatedAt: Date }).updatedAt);
}

/** The raw status flip §5 AC 1 specifies — SQL, not an action: there is no publish action yet. */
async function publish(productId: string): Promise<void> {
  await pools.poolUnpooled.query(
    `UPDATE "Product" SET "status" = 'PUBLISHED', "publishedAt" = now() WHERE "id" = $1`,
    [productId],
  );
}

beforeEach(() => {
  __resetRevalidateStub();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await pools.pool.end();
  await pools.poolUnpooled.end();
});

describe('AC 2 — the secret compare is constant-time and a wrong secret does NOTHING', () => {
  it('given a wrong secret of the SAME length, then it does not match and does not throw', () => {
    const wrong = `${SECRET.slice(0, -1)}${SECRET.endsWith('x') ? 'y' : 'x'}`;
    expect(secretMatches(wrong, SECRET)).toBe(false);
  });

  it('given a wrong secret of a DIFFERENT length, then it does not match and does not throw', () => {
    // The reason both values are hashed before `timingSafeEqual`: that function throws a
    // RangeError on unequal-length buffers, and length-checking first would leak the length.
    expect(() => secretMatches('short', SECRET)).not.toThrow();
    expect(secretMatches('short', SECRET)).toBe(false);
    expect(secretMatches(`${SECRET}${SECRET}`, SECRET)).toBe(false);
  });

  it('given a missing header, then it does not match', () => {
    expect(secretMatches(null, SECRET)).toBe(false);
    expect(secretMatches(undefined, SECRET)).toBe(false);
  });

  it('given the right secret, then it matches', () => {
    expect(secretMatches(SECRET, SECRET)).toBe(true);
  });

  it('given a wrong secret, when the handler runs, then NOTHING happens at all', async () => {
    const calls = stubFetch();
    const store = createInMemorySitemapStateStore();
    const read = vi.spyOn(store, 'read');
    const listProducts = vi.spyOn(seoRepository, 'listProducts');

    const result = await revalidateSitemap({ secret: 'nope', store });

    expect(result).toEqual({ authorised: false, skipped: false, submittedUrls: [] });
    // No revalidation, no IndexNow call, no DB read, no cache read or write.
    expect(revalidateTagCalls).toHaveLength(0);
    expect(calls).toHaveLength(0);
    expect(read).not.toHaveBeenCalled();
    expect(listProducts).not.toHaveBeenCalled();
    expect(store.current).toBeNull();
  });

  it('given a wrong-LENGTH secret, when the handler runs, then it is still 401 with no side effects', async () => {
    const calls = stubFetch();
    const store = createInMemorySitemapStateStore();

    const result = await revalidateSitemap({ secret: 'x', store });

    expect(result.authorised).toBe(false);
    expect(revalidateTagCalls).toHaveLength(0);
    expect(calls).toHaveLength(0);
    expect(store.current).toBeNull();
  });
});

describe('AC 1 — a raw status flip reaches the sitemap and IndexNow', () => {
  it('given a Product flipped to PUBLISHED, then it is in the XML with its own lastmod and IndexNow is told once', async () => {
    const fixture = await makeProductFixture({ status: 'DRAFT' });
    try {
      const store = createInMemorySitemapStateStore();

      // Run one: records the baseline. A cold store means "we do not know what changed", and
      // that is deliberately NOT upgraded to "everything changed" (see `changedUrls`).
      const baselineCalls = stubFetch();
      const baseline = await revalidateSitemap({ secret: SECRET, store });
      expect(baseline).toEqual({ authorised: true, skipped: false, submittedUrls: [] });
      expect(baselineCalls).toHaveLength(0);
      expect(store.current).not.toBeNull();

      // The publish, by raw SQL — there is no publish action until phase 35 (BO-3).
      await publish(fixture.ids.productId);
      const updatedAt = await productUpdatedAt(fixture.ids.productId);
      const productUrl = `${ORIGIN}/products/indigo-fields-no-7-${fixture.suffix}`;

      vi.unstubAllGlobals();
      const calls = stubFetch();
      __resetRevalidateStub();
      const result = await revalidateSitemap({ secret: SECRET, store });

      // The one tag, busted once. There is no second tag scheme.
      expect(revalidateTagCalls).toEqual(['sitemap']);
      expect(result.skipped).toBe(false);

      // EXACTLY ONE IndexNow POST, to IndexNow and to nothing else.
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe('https://api.indexnow.org/indexnow');

      /**
       * **DEVIATION FROM §5 AC 1's LITERAL `urlList.length === 1`, and the reason for it.**
       *
       * 15b's shipped projection (`db/repositories/seo.ts`) gives every LISTING surface a
       * DERIVED `lastmod`: `/shop` is the newest published Product's `updatedAt`, and a
       * Category's is `GREATEST(its own updatedAt, the newest published Product inside it)`.
       * That is SM-2-correct — a Category page genuinely changes when a piece in it does — but
       * it means publishing one piece honestly changes FOUR URLs, not one. The phase file was
       * written before that projection existed, and the tree wins over a stale assumption.
       *
       * So the property this asserts is the one §2.3 actually asks for: **the URLs that
       * ACTUALLY changed, and never the whole catalogue.** The set is enumerated exactly — the
       * new PDP and its three ancestors — so a regression that submits a 42-URL catalogue dump,
       * or that misses the PDP, fails here.
       */
      const submitted = calls[0]?.body.urlList ?? [];
      expect(submitted).toContain(productUrl);
      expect([...submitted].sort()).toEqual(
        [
          productUrl,
          `${ORIGIN}/shop`,
          `${ORIGIN}/shop/paintings-${fixture.suffix}`,
          `${ORIGIN}/shop/paintings-${fixture.suffix}/canvas-paintings-${fixture.suffix}`,
        ].sort(),
      );
      expect(result.submittedUrls).toEqual([...submitted].sort());

      // And the document itself carries the URL with the entity's real `updatedAt` (SM-2).
      const document = await loadSitemapChild('sitemap-products.xml');
      expect(document.xml).toContain(`<loc>${productUrl}</loc>`);
      const urlBlock = document.xml.slice(document.xml.indexOf(`<loc>${productUrl}</loc>`));
      expect(urlBlock).toContain(`<lastmod>${formatLastmod(updatedAt)}</lastmod>`);
    } finally {
      await fixture.cleanup();
    }
  });
});

describe('AC 3 — idempotence on `date + contentHash`', () => {
  it('given a second run over unchanged data, then it is skipped and sends nothing', async () => {
    const store = createInMemorySitemapStateStore();
    stubFetch();
    await revalidateSitemap({ secret: SECRET, store });
    const first = await loadSitemapChild('sitemap-products.xml');

    vi.unstubAllGlobals();
    const calls = stubFetch();
    __resetRevalidateStub();

    const result = await revalidateSitemap({ secret: SECRET, store });

    expect(result).toEqual({ authorised: true, skipped: true, submittedUrls: [] });
    expect(calls).toHaveLength(0);
    // A skip is a no-op: it does not even bust the tag, because the bytes are identical.
    expect(revalidateTagCalls).toHaveLength(0);
    const second = await loadSitemapChild('sitemap-products.xml');
    expect(second.xml).toBe(first.xml);
  });

  it('given the same data on a NEW DAY, then the date half of the key makes it a real run again', async () => {
    const store = createInMemorySitemapStateStore();
    stubFetch();
    await revalidateSitemap({ secret: SECRET, store, now: new Date('2026-07-21T12:00:00Z') });
    const firstKey = store.current?.key;

    __resetRevalidateStub();
    const result = await revalidateSitemap({
      secret: SECRET,
      store,
      now: new Date('2026-07-22T12:00:00Z'),
    });

    expect(result.skipped).toBe(false);
    expect(store.current?.key).not.toBe(firstKey);
    // Unchanged data, so the nightly run still submits nothing — the ping is keyed on content.
    expect(result.submittedUrls).toEqual([]);
  });
});

describe('AC 4 / SM-8 — it never throws, whatever fails', () => {
  it('given the projection throws, then the handler resolves and the cache is left alone', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(seoRepository, 'listProducts').mockRejectedValue(new Error('postgres is down'));
    const store = createInMemorySitemapStateStore();

    const result = await revalidateSitemap({ secret: SECRET, store });

    expect(result).toEqual({ authorised: true, skipped: false, submittedUrls: [] });
    // A failed read must not push the same failure onto the next visitor's `/sitemap.xml`.
    expect(revalidateTagCalls).toHaveLength(0);
    expect(store.current).toBeNull();
    expect(error.mock.calls[0]?.[0]).toContain('SITEMAP_REVALIDATION_FAILED');
  });

  it('given the IndexNow submission throws, then the revalidation still happened and nothing 500s', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const store = createInMemorySitemapStateStore();

    const result = await revalidateSitemap({
      secret: SECRET,
      store,
      submit: () => Promise.reject(new Error('indexnow exploded')),
    });

    expect(result.authorised).toBe(true);
    expect(revalidateTagCalls).toEqual(['sitemap']);
    expect(error.mock.calls[0]?.[0]).toContain('SITEMAP_REVALIDATION_FAILED');
  });

  it('given the state store is unreachable, then the run degrades to a no-submission rebuild', async () => {
    const calls = stubFetch();
    const deadStore = {
      read: () => Promise.resolve(null),
      write: () => Promise.resolve(),
    };

    const result = await revalidateSitemap({ secret: SECRET, store: deadStore });

    expect(result.skipped).toBe(false);
    expect(result.submittedUrls).toEqual([]);
    expect(calls).toHaveLength(0);
    expect(revalidateTagCalls).toEqual(['sitemap']);
  });
});

describe('AC 8 — the route is a thin wrapper around a liftable function', () => {
  it('given a wrong secret over HTTP, then 401 with an empty body', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const calls = stubFetch();

    const response = await POST(
      new Request('http://localhost/api/internal/revalidate-sitemap', {
        method: 'POST',
        headers: { 'x-revalidate-secret': 'wrong' },
      }),
    );

    expect(response.status).toBe(401);
    expect(await response.text()).toBe('');
    expect(revalidateTagCalls).toHaveLength(0);
    expect(calls).toHaveLength(0);
    expect(warn).toHaveBeenCalled();
  });

  it('given NO secret header over HTTP, then 401', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const response = await POST(
      new Request('http://localhost/api/internal/revalidate-sitemap', { method: 'POST' }),
    );
    expect(response.status).toBe(401);
    expect(revalidateTagCalls).toHaveLength(0);
  });

  it('given the right secret over HTTP, then 200 and a `{ skipped }` body', async () => {
    stubFetch();
    const response = await POST(
      new Request('http://localhost/api/internal/revalidate-sitemap', {
        method: 'POST',
        headers: { 'x-revalidate-secret': SECRET },
      }),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(['skipped']);
    expect(typeof body.skipped).toBe('boolean');
  });
});
