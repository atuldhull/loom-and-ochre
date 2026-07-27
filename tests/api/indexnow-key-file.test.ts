import { afterEach, describe, expect, it, vi } from 'vitest';

import type { proxy as Proxy } from '../../apps/storefront/src/proxy';

/**
 * Phase 15c §5 AC 5 — the IndexNow proof-of-ownership file, at the proxy.
 *
 * AC 5 has two halves and until now neither was covered by an automated test: with the key SET,
 * `GET /{INDEXNOW_KEY}.txt` must be **200, `text/plain`, body === the key**; with it UNSET the
 * request must **fall through to a 404** and the app must behave exactly as a fresh clone does.
 * The verification for both halves was manual, which means it would have stopped being true the
 * first time somebody edited the matcher. It is a test now.
 *
 * `proxy.ts` reads `env.INDEXNOW_KEY`, and `@repo/env` parses `process.env` ONCE at module load
 * (canon §8), so each case stubs the variable and re-imports the module graph. That is the same
 * pattern `tests/adapters/indexnow.test.ts` uses on the client for the same reason.
 */

const KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

async function loadProxy(key: string | undefined) {
  vi.stubEnv('INDEXNOW_KEY', key);
  vi.resetModules();
  const module = await import('../../apps/storefront/src/proxy');
  return module.proxy;
}

/**
 * A GET, shaped like the `NextRequest` the proxy reads. `next/server` is a dependency of
 * `apps/storefront`, not of the repo root where this spec lives, so the request is built from a
 * `URL` instead of imported — the proxy only ever touches `method` and `nextUrl`, and a real
 * `NextRequest`'s `nextUrl` IS a URL with these fields.
 */
function get(pathname: string): Parameters<typeof Proxy>[0] {
  const url = new URL(pathname, 'https://www.example-studio.com');
  return { method: 'GET', nextUrl: url } as unknown as Parameters<typeof Proxy>[0];
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('AC 5 — with INDEXNOW_KEY set, the key file is served as text/plain', () => {
  it('given the exact key path, then 200, text/plain and the key itself as the body', async () => {
    const proxy = await loadProxy(KEY);

    const response = await proxy(get(`/${KEY}.txt`));

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    // The body IS the key — `api.indexnow.org` fetches this file and compares it byte for byte.
    expect(await response.text()).toBe(KEY);
  });

  it('given some OTHER .txt path, then it falls through and the proxy does not answer it', async () => {
    const proxy = await loadProxy(KEY);

    // A near miss must not serve the key: the match is exact, never a prefix or a suffix.
    const response = await proxy(get('/deadbeefdeadbeef.txt'));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('');
    expect(response.headers.get('content-type')).not.toBe('text/plain; charset=utf-8');
  });

  it('given /robots.txt, then 15a`s own route still owns it, untouched', async () => {
    const proxy = await loadProxy(KEY);

    const response = await proxy(get('/robots.txt'));

    expect(await response.text()).toBe('');
    expect(response.headers.get('location')).toBeNull();
  });
});

describe('AC 5 / §2.2 — with INDEXNOW_KEY unset, the key file simply does not exist', () => {
  it('given the key path a configured site would serve, then the proxy answers nothing', async () => {
    // The supported default, and the state CI runs in: no key is provisioned, so there is no
    // ownership file to serve and the request falls through to the app's 404.
    const proxy = await loadProxy(undefined);

    const response = await proxy(get(`/${KEY}.txt`));

    expect(await response.text()).toBe('');
    expect(response.headers.get('content-type')).not.toBe('text/plain; charset=utf-8');
    expect(response.headers.get('location')).toBeNull();
  });
});
