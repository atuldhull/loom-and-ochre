import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Phase 15c §6 — `adapters/indexnow/client.ts`.
 *
 * The module reads `INDEXNOW_KEY` once, at load, exactly as every other adapter reads its
 * configuration, so each case here re-imports it under a stubbed environment
 * (`vi.stubEnv` + `vi.resetModules()`). That is the only way to prove the property this phase
 * cares most about: **an unset key is a first-class, pleasant state**, not a crash and not a
 * silent failure.
 *
 * The endpoint is asserted by name in every fetching case, because SEO-16 is the `[MUST]` in
 * §17.6: this client talks to `api.indexnow.org` and to nothing else, and it NEVER pings
 * Google (whose Indexing API is `JobPosting`/`BroadcastEvent` only — a policy violation for a
 * product URL, and grep-guarded in `tests/ci/seo-guards.test.ts`).
 */

const KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const SITE_URL = 'https://www.example-studio.com';

type FetchCall = { url: string; body: Record<string, unknown> };

/** The url and the JSON body of a recorded call, without stringifying an object by accident. */
function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function bodyOf(init: RequestInit | undefined): string {
  return typeof init?.body === 'string' ? init.body : '{}';
}

/** Load the client under a stubbed env, with `fetch` replaced by a recorder. */
async function loadClient(options: { key?: string | undefined; fetchImpl?: typeof fetch } = {}) {
  const calls: FetchCall[] = [];
  const recorder = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: urlOf(input), body: JSON.parse(bodyOf(init)) as FetchCall['body'] });
    return Promise.resolve(new Response(null, { status: 200 }));
  });
  vi.stubGlobal('fetch', options.fetchImpl ?? recorder);
  vi.stubEnv('INDEXNOW_KEY', options.key);
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', SITE_URL);
  vi.resetModules();
  const client = await import('@repo/adapter-indexnow/client');
  return { client, calls, recorder };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('§2.2 — an unset INDEXNOW_KEY is the supported default', () => {
  it('given no key, when urls are submitted, then nothing is fetched and one breadcrumb is left', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { client, recorder } = await loadClient({ key: undefined });

    expect(client.isConfigured).toBe(false);
    await expect(client.submitUrls([`${SITE_URL}/products/one`])).resolves.toBeUndefined();

    expect(recorder).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledTimes(1);
    expect(info.mock.calls[0]?.[0]).toContain('INDEXNOW_SKIPPED');
  });

  it('given no key, when the url list is empty, then there is not even a breadcrumb', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { client, recorder } = await loadClient({ key: undefined });

    await client.submitUrls([]);

    expect(recorder).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
  });
});

describe('§2.1 — the submission itself', () => {
  it('given a key and one url, then exactly one POST goes to api.indexnow.org', async () => {
    const { client, calls } = await loadClient({ key: KEY });

    await client.submitUrls([`${SITE_URL}/products/the-tree-of-life`]);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://api.indexnow.org/indexnow');
    expect(calls[0]?.body).toEqual({
      host: 'www.example-studio.com',
      key: KEY,
      keyLocation: `${SITE_URL}/${KEY}.txt`,
      urlList: [`${SITE_URL}/products/the-tree-of-life`],
    });
  });

  it('given an empty list, then no request is made at all (an idempotent re-run sends nothing)', async () => {
    const { client, calls } = await loadClient({ key: KEY });
    await client.submitUrls([]);
    expect(calls).toHaveLength(0);
  });

  it('given more than 10,000 urls, then they are batched at the documented ceiling', async () => {
    const { client, calls } = await loadClient({ key: KEY });
    const urls = Array.from({ length: 10_001 }, (_, index) => `${SITE_URL}/products/p-${index}`);

    await client.submitUrls(urls);

    expect(calls).toHaveLength(2);
    expect((calls[0]?.body.urlList as string[]).length).toBe(client.MAX_URLS_PER_SUBMISSION);
    expect((calls[1]?.body.urlList as string[]).length).toBe(1);
    expect((calls[1]?.body.urlList as string[])[0]).toBe(`${SITE_URL}/products/p-10000`);
  });
});

describe('SEO-15 is a [SHOULD] — a failure alerts nobody and blocks nothing', () => {
  it('given fetch throws, then submitUrls resolves and the failure is reported once', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const throwing = vi.fn(() => Promise.reject(new Error('ECONNRESET')));
    const { client } = await loadClient({
      key: KEY,
      fetchImpl: throwing as unknown as typeof fetch,
    });

    await expect(client.submitUrls([`${SITE_URL}/products/one`])).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]?.[0]).toContain('INDEXNOW_FAILED');
    expect(error.mock.calls[0]?.[0]).toContain('ECONNRESET');
  });

  it('given the endpoint answers 500, then submitUrls resolves and reports the status', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failing = vi.fn(() => Promise.resolve(new Response(null, { status: 500 })));
    const { client } = await loadClient({
      key: KEY,
      fetchImpl: failing as unknown as typeof fetch,
    });

    await expect(client.submitUrls([`${SITE_URL}/products/one`])).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]?.[0]).toContain('HTTP 500');
  });
});
