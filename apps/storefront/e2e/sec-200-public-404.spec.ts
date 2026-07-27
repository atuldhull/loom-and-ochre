import { expect, test } from '@playwright/test';

import { ADMIN_SHAPED_PATHS, RANDOM_PATH, renderedDocument, sha256 } from './_public-origin';

/**
 * `SEC-200` / phase 30c AC 1 — THE PUBLIC ORIGIN SAYS NOTHING.
 *
 * Thirty admin-shaped paths and one nonsense path get the same status and the same page. There
 * is no `/admin` route, no rewrite, no redirect and no middleware branch for any of them — the
 * correct implementation of "there is no admin here" is that nothing exists, and a handler that
 * 404s deliberately would itself be the oracle (§4.1).
 *
 * WHAT IS COMPARED, AND WHY IT IS NOT THE RAW BODY: see `renderedDocument` in
 * `_public-origin.ts`. Next 16 streams the flight payload with row ids that swap between two
 * IDENTICAL requests to the SAME path, so a raw body hash does not even equal itself; and the
 * payload echoes the URL the client just asked for, which tells a prober only what they typed.
 * The DOCUMENT — every byte a prober can read — is asserted byte-identical, and the third test
 * below pins the echo down by name so nothing hides in it.
 */

test.describe('SEC-200 — every admin-shaped path is the same 404 as a random one', () => {
  test('given the 30 admin-shaped paths, when each is requested, then the status is 404 and the document hash equals the random path (AC 1)', async ({
    request,
  }) => {
    // The list is enumerated in _public-origin.ts, not generated — 30 exactly.
    expect(ADMIN_SHAPED_PATHS).toHaveLength(30);

    const oracle = await request.get(RANDOM_PATH);
    expect(oracle.status()).toBe(404);
    const oracleHash = sha256(renderedDocument(await oracle.text()));

    for (const path of ADMIN_SHAPED_PATHS) {
      const response = await request.get(path);
      expect(response.status(), `${path} must 404`).toBe(404);
      expect(
        sha256(renderedDocument(await response.text())),
        `${path} must render the same document as ${RANDOM_PATH}`,
      ).toBe(oracleHash);
    }
  });

  test('given the same path twice, when the 404 renders, then the document is byte-identical — no timestamp, no nonce, no request id (AC 9)', async ({
    request,
  }) => {
    const first = renderedDocument(await (await request.get('/admin')).text());
    const second = renderedDocument(await (await request.get('/admin')).text());
    expect(sha256(second)).toBe(sha256(first));

    // AC 9 names three things by name. Assert their absence directly rather than inferring it.
    expect(first).not.toMatch(/\bnonce=/);
    expect(first).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/); // an ISO timestamp
    expect(first).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/); // a request id
  });

  test('given an admin-shaped path, when the 404 renders, then the document never repeats the path back and the flight payload echoes only what the client sent', async ({
    request,
  }) => {
    const response = await request.get('/wp-admin/setup-config.php');
    const body = await response.text();

    // The visible document is path-free: it cannot leak "did /wp-admin exist?" because it does
    // not mention wp-admin at all.
    expect(renderedDocument(body)).not.toContain('wp-admin');

    // The one path-dependent region in the whole response is Next's canonical-segments field in
    // the flight payload. Name it, so that "the rest is identical" is a claim with an address.
    const canonicalSegments = /\\"c\\":\[([^\]]*)\]/.exec(body)?.[1] ?? '';
    expect(canonicalSegments).toContain('wp-admin');
    expect(canonicalSegments).toContain('setup-config.php');
  });

  test('given an uppercase or trailing-slash admin path, when it 301s first, then a nonsense path of the same shape 301s identically — the canonicalisation is not an oracle', async ({
    request,
  }) => {
    // Six of the thirty (`/admin/`, `/Admin`, `/ADMIN`, `/wp-admin/`, `/console/`, `/login/`)
    // do not answer 404 on the first hop: the proxy's CN-3 canonicalisation 301s them to the
    // lowercase, slash-free form, and the request above follows that redirect to the 404. That
    // is only honest if the 301 is a pure function of the URL's SHAPE and knows nothing about
    // whether the target exists — so assert it on a path that certainly does not.
    const shapes: [string, string][] = [
      ['/Admin', '/admin'],
      ['/admin/', '/admin'],
      ['/QQQQ1234', '/qqqq1234'],
      ['/qqqq1234/', '/qqqq1234'],
    ];
    for (const [from, to] of shapes) {
      const response = await request.get(from, { maxRedirects: 0 });
      expect(response.status(), `${from} must canonicalise like every other path`).toBe(301);
      expect(new URL(response.headers().location ?? '', 'http://localhost').pathname).toBe(to);
    }
  });

  test("given the storefront, then it serves the maker's /studio page — it is PAGE-050, not an admin surface", async ({
    request,
  }) => {
    // Phase 30c §2.1 lists `/studio` among the admin-shaped paths. On THIS storefront it is the
    // maker's own page (phase 14d, PAGE-050) and 404-ing it would delete a shipped page. The
    // CMS-shaped variants a prober would try are in ADMIN_SHAPED_PATHS instead.
    const response = await request.get('/studio');
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain('main');
  });
});
