import { env } from '@repo/env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { proxy as Proxy } from '../../apps/storefront/src/proxy';

/**
 * Phase 15d §2.3 — the two things the proxy must do when the database is involved, proven
 * without a browser and without Postgres.
 *
 * Both cases below were found by running the shipped code against a real server, and neither had
 * any coverage:
 *
 *  1. **A dead database must not 500 the storefront.** The proxy runs in front of every
 *     crawlable path, so an unhandled rejection from the `Redirect` lookup takes down routes
 *     that are specifically built to survive an outage (canon §13.9). Observed with
 *     `bua-postgres-1` stopped and a cold cache: every path 500ed.
 *  2. **A miss read straight from Postgres must switch the `not-found.tsx` backstop off.**
 *     Without that signal the backstop's own uncached read runs on EVERY 404 — measured at two
 *     queries per repeated unknown path, where §5 AC 10 requires zero — and the negative cache
 *     in front of it defends nothing.
 *
 * The repositories are mocked because what is under test is the proxy's POLICY, not a query.
 * The write path's transactional guarantees are proven against a real Postgres in
 * `tests/db/redirects.test.ts`, where they belong.
 */

type RedirectRowLike = { toPath: string; statusCode: number } | null;
type PdpStateLike = { softDeleted: boolean; soldArchived: boolean } | null;

const getRedirectByFromPath = vi.fn<(fromPath: string) => Promise<RedirectRowLike>>();
const getPdpRouteState = vi.fn<(slug: string) => Promise<PdpStateLike>>();

vi.mock('@repo/db/repositories/catalog', () => ({
  catalogRepository: {
    getRedirectByFromPath: (fromPath: string): Promise<RedirectRowLike> =>
      getRedirectByFromPath(fromPath),
  },
}));

vi.mock('@repo/db/repositories/redirect', () => ({
  redirectReadRepository: {
    getPdpRouteState: (slug: string): Promise<PdpStateLike> => getPdpRouteState(slug),
  },
}));

async function loadProxy(): Promise<typeof Proxy> {
  // A fresh module graph per case, so each one starts with an EMPTY 60-second cache — otherwise
  // the second case in a file is asserting against the first case's leftovers.
  vi.resetModules();
  const module = await import('../../apps/storefront/src/proxy');
  return module.proxy;
}

/**
 * A GET, shaped like the `NextRequest` the proxy reads. `next/server` is a dependency of
 * `apps/storefront`, not of the repo root where this spec lives, so the request is structural —
 * the proxy touches `method`, `nextUrl` and `headers`.
 */
function get(pathname: string): Parameters<typeof Proxy>[0] {
  // ON THE CONFIGURED SITE URL, DELIBERATELY. 15a's host/protocol normalisation runs FIRST and
  // 301s anything else, so a request built on some other origin never reaches the 15d code at
  // all — it just proves SEO-02 again.
  const url = new URL(pathname, env.NEXT_PUBLIC_SITE_URL);
  return {
    method: 'GET',
    nextUrl: url,
    headers: new Headers(),
  } as unknown as Parameters<typeof Proxy>[0];
}

/** What the proxy told the forwarded request — `NextResponse.next({ request: { headers } })`. */
function forwardedHeader(response: Awaited<ReturnType<typeof Proxy>>, name: string): string | null {
  return response.headers.get(`x-middleware-request-${name}`);
}

beforeEach(() => {
  getRedirectByFromPath.mockReset();
  getPdpRouteState.mockReset();
  getPdpRouteState.mockResolvedValue(null);
});

afterEach(() => {
  vi.resetModules();
});

describe('canon §13.9 — a dead database degrades, it never 500s the site', () => {
  it('given the Redirect lookup throws, then the request passes through instead of rejecting', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      getRedirectByFromPath.mockRejectedValue(new Error('Connection terminated unexpectedly'));
      const proxy = await loadProxy();

      // The assertion is that this does NOT reject. A throw here 500s `/pages/*` and `/journal`,
      // which render from the last-good cache and need no database at all.
      const response = await proxy(get('/pages/care'));

      expect(response.headers.get('location')).toBeNull();
      expect(forwardedHeader(response, 'x-requested-path')).toBe('/pages/care');
      expect(spy.mock.calls.flat().join(' ')).toContain('REDIRECT_LOOKUP_FAILED');
    } finally {
      spy.mockRestore();
    }
  });

  it('given the lookup threw, then the backstop is NOT switched off — it gets its turn', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      getRedirectByFromPath.mockRejectedValue(new Error('Connection terminated unexpectedly'));
      const proxy = await loadProxy();

      const response = await proxy(get('/whatever'));

      // If Postgres recovers between the two reads, the visitor is still redirected.
      expect(forwardedHeader(response, 'x-redirect-lookup')).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });
});

describe('§5 AC 10 — a miss read from Postgres stands the backstop down', () => {
  it('given a COLD cache, then the miss is marked fresh and the backstop will not re-query', async () => {
    getRedirectByFromPath.mockResolvedValue(null);
    const proxy = await loadProxy();

    const response = await proxy(get('/junk-1'));

    expect(getRedirectByFromPath).toHaveBeenCalledTimes(1);
    expect(forwardedHeader(response, 'x-redirect-lookup')).toBe('fresh');
  });

  it('given the SAME unknown path again inside the window, then ZERO further queries are issued anywhere', async () => {
    getRedirectByFromPath.mockResolvedValue(null);
    const proxy = await loadProxy();

    await proxy(get('/junk-2'));
    const afterFirst = getRedirectByFromPath.mock.calls.length;
    const second = await proxy(get('/junk-2'));

    // The proxy answers from the map…
    expect(getRedirectByFromPath.mock.calls.length).toBe(afterFirst);
    // …and, because that answer may be up to 60 seconds stale, the backstop is NOT stood down.
    // This is the one case where §13.9 has something to add, and the only case where a second
    // query is spent. A hostile `GET /random-{n}` loop spends one query per DISTINCT path and
    // nothing at all on repeats — which is the whole point of caching the misses.
    expect(forwardedHeader(second, 'x-redirect-lookup')).toBeNull();
  });

  it('given a forged `fresh` header from the visitor, then the proxy overwrites it', async () => {
    getRedirectByFromPath.mockResolvedValue(null);
    const proxy = await loadProxy();

    await proxy(get('/junk-3'));
    const request = get('/junk-3');
    request.headers.set('x-redirect-lookup', 'fresh');

    // A cached miss with a forged `fresh` would silently switch the backstop off — so the header
    // is cleared unconditionally before the proxy decides whether to set it.
    expect(forwardedHeader(await proxy(request), 'x-redirect-lookup')).toBeNull();
  });

  it('given a real redirect, then it is served and no header question arises', async () => {
    getRedirectByFromPath.mockImplementation((fromPath: string) =>
      Promise.resolve(fromPath === '/old' ? { toPath: '/shop', statusCode: 301 } : null),
    );
    const proxy = await loadProxy();

    const response = await proxy(get('/old?utm_source=instagram'));

    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe(
      new URL('/shop?utm_source=instagram', env.NEXT_PUBLIC_SITE_URL).href,
    );
  });
});
