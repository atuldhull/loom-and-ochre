import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';

import {
  CATCH_ALL_SINK,
  MIDDLEWARE_BYPASS_HEADER,
  NONCE_HEADER,
  RENDERED_NOT_FOUND_PATH,
  proxy,
  stripDangerousRequestHeaders,
} from '../../apps/console/src/proxy';
import { adminSecurityHeaders } from '../../apps/console/src/server/security-headers';

/**
 * Phase 30a §2.1 / criterion 2 — the header set the admin origin puts on EVERY response.
 *
 * This runs the SHIPPED `proxy()` function over real `NextRequest`s rather than curling a
 * running server, because a spec that needs a server on port 3001 is a spec that silently stops
 * running. The wire is verified by hand with `curl -si` at the end of the phase; this is the
 * regression net that runs on every `pnpm test`.
 */

function requestFor(path: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost:3001${path}`, { headers });
}

function headerMap(response: { headers: Headers }): Record<string, string> {
  const entries: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    entries[name] = value;
  });
  return entries;
}

const EVERY_PATH = ['/', '/signin', '/setup', '/robots.txt', '/nope-1'];

describe('the admin origin header set', () => {
  it.each(EVERY_PATH)(
    'given %s, when the proxy decorates the response, then the whole SEC-223/SEC-265 set is present',
    (path) => {
      const headers = headerMap(proxy(requestFor(path)));

      expect(headers['cache-control']).toBe('private, no-store');
      expect(headers['x-robots-tag']).toBe('noindex, nofollow');
      expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(headers['content-security-policy']).toContain("default-src 'none'");
      expect(headers['cross-origin-opener-policy']).toBe('same-origin');
      expect(headers['cross-origin-resource-policy']).toBe('same-origin');
      expect(headers['cross-origin-embedder-policy']).toBe('credentialless');
      expect(headers['x-frame-options']).toBe('DENY');
      // Phase 49A §19.8.3: the full deny list, from the shared `@repo/core/security` builder.
      expect(headers['permissions-policy']).toBe(
        'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), usb=(), payment=(), interest-cohort=()',
      );
      expect(headers['reporting-endpoints']).toBe('csp="/api/csp-report"');
      expect(headers['strict-transport-security']).toBe(
        'max-age=31536000; includeSubDomains; preload',
      );
      expect(headers['x-content-type-options']).toBe('nosniff');
    },
  );

  it.each(EVERY_PATH)(
    'given %s, when the response is read, then Access-Control-Allow-Origin is absent',
    (path) => {
      // SEC-223: the admin origin sets it for nothing. Not `*`, not an origin, not `null`.
      expect(proxy(requestFor(path)).headers.has('access-control-allow-origin')).toBe(false);
    },
  );

  it.each(['/signin', '/setup'])(
    'given %s, when the response is decorated, then Referrer-Policy is no-referrer',
    (path) => {
      // Phase 31c: `/setup` is the second half of the SAME sign-in ceremony (`FLOW-ADM-01`), so
      // it carries `/signin`'s header shape rather than a third one of its own.
      expect(proxy(requestFor(path)).headers.get('referrer-policy')).toBe('no-referrer');
    },
  );

  it.each(['/', '/robots.txt', '/nope-1', '/signin/anything', '/setup/anything'])(
    'given %s, when the response is decorated, then Referrer-Policy is strict-origin-when-cross-origin',
    (path) => {
      expect(proxy(requestFor(path)).headers.get('referrer-policy')).toBe(
        'strict-origin-when-cross-origin',
      );
    },
  );
});

describe('the nonce rule — the ceremony pages and the Console shell hydrate; everything else is opaque', () => {
  // Phase 34a: `/` and the `(console)` shell are now a client-interactive React app, so they join
  // `/signin` and `/setup` in getting a FRESH nonce + `strict-dynamic` — `script-src 'none'` would
  // leave the shell dead. Genuinely UNKNOWN top-level paths stay nonce-free and byte-identical, so
  // the catch-all's frozen opaque 404 answers them and SEC-236 holds for the paths that matter.
  it.each(['/signin', '/setup', '/', '/orders', '/products', '/403'])(
    'given %s, when two responses are produced, then each carries a FRESH nonce',
    (path) => {
      const first = proxy(requestFor(path)).headers.get('content-security-policy') ?? '';
      const second = proxy(requestFor(path)).headers.get('content-security-policy') ?? '';

      expect(first).toMatch(/script-src 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
      expect(second).toMatch(/script-src 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
      expect(first).not.toBe(second);
    },
  );

  it.each([
    '/robots.txt',
    '/nope-1',
    '/nope-2',
    '/checkout',
    '/cart',
    '/signin/anything',
    '/setup/anything',
  ])(
    'given %s, when two responses are produced, then the CSP is nonce-free and byte-identical',
    (path) => {
      const first = proxy(requestFor(path)).headers.get('content-security-policy');
      const second = proxy(requestFor(path)).headers.get('content-security-policy');

      expect(first).toContain("script-src 'none'");
      expect(first).not.toContain('nonce-');
      expect(first).toBe(second);
    },
  );

  it('given every UNKNOWN / opaque path, when their header maps are compared, then they are identical', () => {
    // SEC-236: an unknown path, a shop-checkout path (SEC-207) and `POST /api/admin/oidc/start`
    // must be indistinguishable — including the CSP. `/` is NO LONGER in this set (phase 34a: it is
    // the Console shell now, and carries a nonce); the frozen opaque 404 still answers everything
    // here byte-identically.
    const maps = ['/nope-1', '/nope-2', '/api/admin/oidc/start', '/checkout', '/cart'].map((path) =>
      headerMap(proxy(requestFor(path))),
    );
    for (const map of maps) expect(map).toStrictEqual(maps[0]);
  });
});

describe('the rendered React 404 is not reachable', () => {
  it('given /_not-found, when the proxy runs, then it is rewritten onto the catch-all', () => {
    // Next turns `app/not-found.tsx` into a real, externally reachable route and serves the
    // RENDERED React 404 there — a second 404 shape on an origin whose whole point is that there
    // is only one (§2.2, SEC-204/SEC-236). Verified on the wire too: before this rewrite
    // `/_not-found` answered with a 4,598-byte document; after it, with the frozen 12-line body.
    const response = proxy(requestFor(RENDERED_NOT_FOUND_PATH));
    expect(response.headers.get('x-middleware-rewrite')).toContain(CATCH_ALL_SINK);
  });

  it('given /_not-found, when its headers are compared to an unknown path, then they are identical', () => {
    // `x-middleware-rewrite` and `x-middleware-next` are Next's own control channel between the
    // proxy and the router. Neither reaches the wire — the served responses are byte-identical,
    // md5 `9abe30fe…` on both. What must match is everything else: the whole security set.
    const internal = ['x-middleware-rewrite', 'x-middleware-next'];
    const strip = (map: Record<string, string>): Record<string, string> =>
      Object.fromEntries(Object.entries(map).filter(([name]) => !internal.includes(name)));

    expect(strip(headerMap(proxy(requestFor(RENDERED_NOT_FOUND_PATH))))).toStrictEqual(
      strip(headerMap(proxy(requestFor('/nope-1')))),
    );
  });
});

describe('CVE-2025-29927', () => {
  it('given a request carrying x-middleware-subrequest, when it is cleaned, then the header is gone', () => {
    const cleaned = stripDangerousRequestHeaders(
      new Headers({ [MIDDLEWARE_BYPASS_HEADER]: '1', 'user-agent': 'kept' }),
    );
    expect(cleaned.has(MIDDLEWARE_BYPASS_HEADER)).toBe(false);
    expect(cleaned.get('user-agent')).toBe('kept');
  });

  it('given the header on the wire, when the proxy runs, then the app never sees it', () => {
    const response = proxy(requestFor('/nope-1', { [MIDDLEWARE_BYPASS_HEADER]: '1' }));
    // Next forwards the middleware's rewritten request headers to the app through this
    // manifest. The bypass header is not in it, so the route handler cannot receive it.
    const forwarded = response.headers.get('x-middleware-override-headers') ?? '';
    expect(forwarded.split(',').map((name) => name.trim())).not.toContain(MIDDLEWARE_BYPASS_HEADER);
    expect(response.headers.has(`x-middleware-request-${MIDDLEWARE_BYPASS_HEADER}`)).toBe(false);
  });

  it('given the header on the wire, when the response is compared to one without it, then nothing changes', () => {
    const withHeader = headerMap(proxy(requestFor('/nope-1', { [MIDDLEWARE_BYPASS_HEADER]: '1' })));
    const without = headerMap(proxy(requestFor('/nope-1')));
    expect(withHeader).toStrictEqual(without);
  });
});

describe('the nonce handed to the render', () => {
  it('given /signin, when the proxy runs, then the nonce reaches the render on the request', () => {
    const response = proxy(requestFor('/signin'));
    const nonce = response.headers.get(`x-middleware-request-${NONCE_HEADER}`);
    expect(nonce).toBeTruthy();
    // The same nonce in the request header and in the response CSP, or the render's scripts
    // would be blocked by our own policy.
    expect(response.headers.get('content-security-policy')).toContain(`'nonce-${nonce ?? ''}'`);
  });

  it('given a non-/signin path, when the proxy runs, then no nonce is handed to anything', () => {
    expect(proxy(requestFor('/nope-1')).headers.has(`x-middleware-request-${NONCE_HEADER}`)).toBe(
      false,
    );
  });
});

describe('adminSecurityHeaders', () => {
  it('given no nonce, when the CSP is built, then script-src is none and nothing is unsafe', () => {
    const csp = adminSecurityHeaders({ pathname: '/nope', nonce: null })['content-security-policy'] ?? '';
    expect(csp).toContain("script-src 'none'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    // SEC-260 / SEC-262: the ONLY third-party origin reachable from this origin is Cloudinary's
    // signed-upload endpoint, and only in `connect-src` (a DATA upload — phase 35h §2.2, browser →
    // Cloudinary directly). No third-party SCRIPT, ever: `script-src` stays `'none'`, and no other
    // directive names an external host.
    const directives = csp.split(';').map((part) => part.trim());
    const externalDirectives = directives.filter((directive) => /https?:\/\//.test(directive));
    expect(externalDirectives).toStrictEqual(["connect-src 'self' https://api.cloudinary.com"]);
    expect(csp).not.toMatch(/script-src[^;]*https?:\/\//);
  });
});
