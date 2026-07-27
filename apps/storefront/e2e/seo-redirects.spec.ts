import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';

/**
 * Phase 15d §6 — the `Redirect` read path, the 410 and the sold PDP, over the wire.
 *
 * A status code can only be proven by a server, so this is the half of 15d that Playwright owns
 * (the same split 15a and 15b made). The write path's transactional guarantees — the chain
 * collapse, the audit row, the rollback — are `tests/db/redirects.test.ts`, against a real
 * Postgres.
 *
 * EVERY REDIRECT HERE IS WRITTEN THROUGH `scripts/create-redirect.ts`, which calls
 * `createRedirect`. A raw `INSERT INTO "Redirect"` would skip the chain collapse, the loop
 * refusal, the sold-Piece refusal and the audit row — i.e. it would test a table, not a system
 * (§4 constraint 1). Raw SQL appears exactly twice below, and both times the point is that a row
 * FORCED past the write path is still handled safely.
 *
 * THE PROXY CACHES FOR 60 SECONDS, INCLUDING MISSES. Rather than sleeping a minute per
 * assertion, every spec mints a path nobody has requested yet, so its cache entry is cold —
 * except the backstop spec, which deliberately POISONS the negative cache first, because a cold
 * cache is exactly the condition canon §13.9's backstop exists for.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const SOLD_SLUG = 'hanuman-carries-the-mountain'; // a seeded SOLD_ARCHIVED piece (06b/06c)
const LIVE_SLUG = 'kohbar-for-a-wedding-morning';
const SOFT_DELETED_SLUG = 'verify-15d-soft-deleted-published';
const SOFT_DELETED_IDS = {
  gone: 'e2e00000-15dd-4000-8000-000000000001',
  moved: 'e2e00000-15dd-4000-8000-000000000002',
} as const;

function psql(sql: string): string {
  return execFileSync(
    'docker',
    [
      'exec',
      'bua-postgres-1',
      'psql',
      '-p',
      '55432',
      '-U',
      'bua',
      '-d',
      'bua',
      '-v',
      'ON_ERROR_STOP=1',
      '-Atc',
      sql,
    ],
    { encoding: 'utf8' },
  ).trim();
}

/** The one sanctioned write path, exercised as a human would (§7 step 1). */
function createRedirect(fromPath: string, toPath: string, reason: string): string {
  return execFileSync('npx', ['tsx', 'scripts/create-redirect.ts', fromPath, toPath, reason], {
    encoding: 'utf8',
    cwd: REPO_ROOT,
    shell: process.platform === 'win32',
  }).trim();
}

function dropRedirects(prefix: string): void {
  psql(`DELETE FROM "Redirect" WHERE "fromPath" LIKE '${prefix}%' OR "toPath" LIKE '${prefix}%'`);
}

/**
 * THE `Location` HEADER, AND WHY IT IS NOT ASSERTED AS A LITERAL ABSOLUTE URL.
 *
 * The proxy builds every target as `new URL(toPath, env.NEXT_PUBLIC_SITE_URL)` — absolute, on
 * the configured site, never from `VERCEL_URL` and never from the request's own `Host` (§4
 * constraint 6, asserted statically in `tests/ci/seo-guards.test.ts`). Next's PRODUCTION server
 * then serialises a SAME-ORIGIN absolute `Location` back to an origin-relative one
 * (`shared/lib/router/utils/relativize-url.ts`: "the URL is relative if the origin is the same
 * as the base URL"), while `next dev` leaves it absolute. A cross-origin target — which is what
 * a `Host`-header attack would have to produce — stays absolute in both.
 *
 * So the wire assertion is on what the header RESOLVES to, which is the same claim without a
 * dependency on which server the suite happens to be running against.
 */
function expectLocation(location: string | undefined, expected: string): void {
  expect(location).toBeDefined();
  expect(new URL(location ?? '', 'http://localhost:3000').href).toBe(
    new URL(expected, 'http://localhost:3000').href,
  );
}

/** A path nobody has requested this run, so the 60-second cache has no opinion about it yet. */
function uniquePath(label: string): string {
  return `/legacy-15d-${label}-${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

test.describe('RD-1 / RD-2 — one hop, always', () => {
  test('given a redirect written through createRedirect, then the old address 301s to the target in ONE hop with an absolute Location', async ({
    request,
  }) => {
    const from = uniquePath('one-hop');
    createRedirect(from, '/shop', 'The old link-in-bio address.');
    try {
      const response = await request.get(from, { maxRedirects: 0 });

      expect(response.status()).toBe(301);
      const location = response.headers()['location'];
      expectLocation(location, '/shop');

      // ONE hop: the target itself must be a 200, not another redirect (SEO-18).
      const target = await request.get(location ?? '', { maxRedirects: 0 });
      expect(target.status()).toBe(200);
    } finally {
      dropRedirects(from);
    }
  });

  test('given the target is then renamed, the FIRST address 301s straight to the newest one — no chain, in the table or on the wire', async ({
    request,
  }) => {
    const a = uniquePath('a');
    const b = uniquePath('b');
    try {
      createRedirect(a, b, 'Renamed once.');
      createRedirect(b, '/shop', 'Renamed again.');

      // In the DB: a now reads a -> /shop, and no live row's target is another live row's source.
      const pairs = psql(
        `SELECT "fromPath" || '|' || "toPath" FROM "Redirect" WHERE "deletedAt" IS NULL AND "fromPath" LIKE '/legacy-15d-%'`,
      )
        .split('\n')
        .filter((line) => line !== '');
      expect(pairs).toContain(`${a}|/shop`);
      expect(pairs).toContain(`${b}|/shop`);

      const response = await request.get(a, { maxRedirects: 0 });
      expect(response.status()).toBe(301);
      expectLocation(response.headers()['location'], '/shop');
    } finally {
      dropRedirects(a);
      dropRedirects(b);
    }
  });

  test('given a query string on the old address, then it survives onto the target (AC 3)', async ({
    request,
  }) => {
    const from = uniquePath('utm');
    createRedirect(from, '/shop', 'Instagram sent people here for a year.');
    try {
      const response = await request.get(`${from}?utm_source=instagram`, { maxRedirects: 0 });

      expect(response.status()).toBe(301);
      expectLocation(response.headers()['location'], '/shop?utm_source=instagram');
    } finally {
      dropRedirects(from);
    }
  });
});

test.describe('AC 8 — a soft-deleted Redirect is a redirect the owner revoked', () => {
  test('given deletedAt is set, then the path 404s instead of redirecting', async ({ request }) => {
    const from = uniquePath('revoked');
    createRedirect(from, '/shop', 'Written, then thought better of.');
    // Revoked BEFORE the path has ever been requested, so no cached hit can mask the filter.
    psql(
      `UPDATE "Redirect" SET "deletedAt" = now(), "deleteReason" = 'e2e' WHERE "fromPath" = '${from}'`,
    );
    try {
      const response = await request.get(from, { maxRedirects: 0 });
      expect(response.status()).toBe(404);
    } finally {
      dropRedirects(from);
    }
  });
});

test.describe('RD-5 — a sold Piece is NEVER redirected', () => {
  test('given a Redirect row FORCED at a SOLD_ARCHIVED PDP by raw SQL, then it is still 200, indexed and self-canonical', async ({
    request,
  }) => {
    // RD-5 says "forbidden in writing", so this row cannot be written through createRedirect —
    // it refuses with REDIRECT_SOLD_PIECE. Raw SQL is the only way to create the condition, and
    // proving the READ path ignores it is the entire point of the test.
    //
    // Cleared first: `fromPath` is UNIQUE, so a row left behind by an interrupted run (or by a
    // hand-run §7 verification) would fail this spec on the INSERT and report a defect that is
    // really a dirty database.
    psql(`DELETE FROM "Redirect" WHERE "fromPath" = '/products/${SOLD_SLUG}'`);
    psql(
      `INSERT INTO "Redirect" ("id","fromPath","toPath","statusCode","reason")
       VALUES (gen_random_uuid(), '/products/${SOLD_SLUG}', '/shop', 301, 'phase-15d e2e: forced past the write guard')`,
    );
    try {
      const response = await request.get(`/products/${SOLD_SLUG}`, { maxRedirects: 0 });
      expect(response.status()).toBe(200);

      const html = await response.text();
      // A sold PDP is the provenance record of a real object somebody owns: index, follow,
      // self-canonical, identical to a live PDP (core/seo/indexation.ts).
      expect(html).not.toMatch(/<meta[^>]+name="robots"[^>]+noindex/i);
      expect(html).toContain(
        `<link rel="canonical" href="http://localhost:3000/products/${SOLD_SLUG}"`,
      );
    } finally {
      psql(`DELETE FROM "Redirect" WHERE "fromPath" = '/products/${SOLD_SLUG}'`);
    }
  });

  test('given the sitemap, then the sold PDP is still in it', async ({ request }) => {
    const response = await request.get('/sitemap-products.xml');
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain(`/products/${SOLD_SLUG}</loc>`);
  });
});

test.describe('RD-6 — a soft-deleted Product is GONE, not missing', () => {
  /**
   * EACH SPEC GETS ITS OWN SLUG, AND THAT IS NOT TIDINESS. The proxy caches the "no Redirect
   * for this path" answer for 60 seconds, so a second spec reusing the first spec's slug would
   * be asserting against a cached miss — it would fail, correctly, and for a reason that has
   * nothing to do with RD-6. A unique slug per spec is what keeps each one honest.
   */
  function softDeletedFixture(label: 'gone' | 'moved'): {
    slug: string;
    id: string;
    drop: () => void;
  } {
    const slug = `${SOFT_DELETED_SLUG}-${label}`;
    const id = SOFT_DELETED_IDS[label];
    psql(
      `INSERT INTO "Product"
         SELECT (jsonb_populate_record(
           null::"Product",
           to_jsonb(p) || jsonb_build_object(
             'id', '${id}',
             'slug', '${slug}',
             'deletedAt', now()::text,
             'deleteReason', 'phase-15d e2e fixture'
           )
         )).*
         FROM "Product" p WHERE p."slug" = '${LIVE_SLUG}'`,
    );
    return {
      slug,
      id,
      drop: () => {
        psql(`DELETE FROM "Redirect" WHERE "fromPath" = '/products/${slug}'`);
        psql(`DELETE FROM "Product" WHERE "id" = '${id}'`);
      },
    };
  }

  test('given no successor, then 410 with a REAL, human body — never an empty one (SEO-24)', async ({
    request,
  }) => {
    const fixture = softDeletedFixture('gone');
    try {
      const response = await request.get(`/products/${fixture.slug}`, { maxRedirects: 0 });

      expect(response.status()).toBe(410);
      const html = await response.text();
      expect(html).toContain('That piece is no longer listed.');
      // A real page: the studio shell, real navigation, and a `noindex` so the withdrawn address
      // is not indexed while the status still says Gone.
      expect(html).toContain('href="/shop"');
      expect(html).toMatch(/<meta[^>]+name="robots"[^>]+noindex/i);
      expect(html.length).toBeGreaterThan(1_000);
    } finally {
      fixture.drop();
    }
  });

  test('given a successor Redirect, then 301 to it instead of the 410', async ({ request }) => {
    const fixture = softDeletedFixture('moved');
    try {
      createRedirect(`/products/${fixture.slug}`, `/products/${LIVE_SLUG}`, 'Superseded.');

      const response = await request.get(`/products/${fixture.slug}`, { maxRedirects: 0 });

      expect(response.status()).toBe(301);
      expectLocation(response.headers()['location'], `/products/${LIVE_SLUG}`);
    } finally {
      fixture.drop();
    }
  });
});

test.describe('no soft-404 anywhere (SEO-24)', () => {
  test('given /gone requested directly, then it is a 410 too — it never answers 200', async ({
    request,
  }) => {
    const response = await request.get('/gone', { maxRedirects: 0 });
    expect(response.status()).toBe(410);
  });

  test('given an out-of-range ?page=, then 404 — 15a`s rule, asserted and not rebuilt (PG-9)', async ({
    request,
  }) => {
    const response = await request.get('/shop?page=9999', { maxRedirects: 0 });
    expect(response.status()).toBe(404);
  });

  test('given a DRAFT slug and a slug that never existed, then both are still plain 404s', async ({
    request,
  }) => {
    // Canon §13.1, untouched by 15d: DRAFT and nonexistent stay indistinguishable.
    expect(
      (await request.get('/products/kohbar-study-in-red-ochre', { maxRedirects: 0 })).status(),
    ).toBe(404);
    expect(
      (await request.get('/products/this-was-never-listed', { maxRedirects: 0 })).status(),
    ).toBe(404);
  });
});

test.describe('AC 11 — a chain forced past the write guard', () => {
  test('given a->b->c in the table, then the terminus is served in one hop and nothing loops', async ({
    request,
  }) => {
    const a = uniquePath('chain-a');
    const b = uniquePath('chain-b');
    psql(
      `INSERT INTO "Redirect" ("id","fromPath","toPath","statusCode","reason") VALUES
         (gen_random_uuid(), '${a}', '${b}', 301, 'phase-15d e2e: forced chain'),
         (gen_random_uuid(), '${b}', '/shop', 301, 'phase-15d e2e: forced chain')`,
    );
    try {
      const response = await request.get(a, { maxRedirects: 0 });
      expect(response.status()).toBe(301);
      expectLocation(response.headers()['location'], '/shop');
    } finally {
      dropRedirects(a);
      dropRedirects(b);
    }
  });

  test('given a CYCLE in the table, then one hop is served and the server does not hang', async ({
    request,
  }) => {
    const a = uniquePath('cycle-a');
    const b = uniquePath('cycle-b');
    psql(
      `INSERT INTO "Redirect" ("id","fromPath","toPath","statusCode","reason") VALUES
         (gen_random_uuid(), '${a}', '${b}', 301, 'phase-15d e2e: forced cycle'),
         (gen_random_uuid(), '${b}', '${a}', 301, 'phase-15d e2e: forced cycle')`,
    );
    try {
      const response = await request.get(a, { maxRedirects: 0 });
      expect(response.status()).toBe(301);
      expectLocation(response.headers()['location'], b);
    } finally {
      dropRedirects(a);
      dropRedirects(b);
    }
  });
});

test.describe('AC 12 — the not-found backstop (canon §13.9)', () => {
  test('given the proxy cache has already cached the MISS, then not-found.tsx still lands the visitor on the target', async ({
    request,
  }) => {
    const from = uniquePath('backstop');

    // The proxy's negative cache lives 60 SECONDS, so the whole poison-then-assert sequence has
    // to fit inside that window or the test measures the clock instead of the backstop. The row
    // is therefore written FIRST (spawning `tsx` is the slow step, and it costs no wall clock
    // inside the window) and then hidden and revealed with two instant `UPDATE`s.
    createRedirect(from, '/shop', 'Written before the cache had an opinion.');
    try {
      psql(
        `UPDATE "Redirect" SET "deletedAt" = now(), "deleteReason" = 'e2e' WHERE "fromPath" = '${from}'`,
      );

      // 1. Poison the negative cache: for the next 60 seconds the proxy believes this path has
      //    no live Redirect. That is exactly the cold/stale-cache condition §13.9 exists for.
      expect((await request.get(from, { maxRedirects: 0 })).status()).toBe(404);

      // 2. The row is live again — but the proxy will not notice until its entry expires.
      psql(
        `UPDATE "Redirect" SET "deletedAt" = NULL, "deleteReason" = NULL WHERE "fromPath" = '${from}'`,
      );

      // 3. `not-found.tsx` reads Postgres directly and redirects anyway. A 308, because
      //    `permanentRedirect()` is the only redirect an RSC can throw — acceptable HERE and only
      //    here, because this is the backstop and not the primary path.
      const response = await request.get(from, { maxRedirects: 0 });
      expect(response.status()).toBe(308);
      expectLocation(response.headers()['location'], '/shop');
    } finally {
      dropRedirects(from);
    }
  });

  test('given the 404 page itself, then it keeps the noindex 15a gave it', async ({ request }) => {
    const response = await request.get('/definitely-not-a-page-15d', { maxRedirects: 0 });
    expect(response.status()).toBe(404);
    expect(await response.text()).toMatch(/<meta[^>]+name="robots"[^>]+noindex/i);
  });
});
