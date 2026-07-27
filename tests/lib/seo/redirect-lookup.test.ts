import { describe, expect, it, vi } from 'vitest';

import {
  createRedirectResolver,
  PDP_PATH_PATTERN,
  REDIRECT_CACHE_MAX_ENTRIES,
  REDIRECT_CACHE_TTL_MS,
  type RedirectHop,
} from '../../../apps/storefront/src/lib/seo/redirect-lookup';
import { config } from '../../../apps/storefront/src/proxy';

/**
 * Phase 15d §5 AC 9, AC 10 and AC 11 — the proxy's read path, without a browser.
 *
 * The database is a `Map` here ON PURPOSE: what is under test is the CACHE POLICY (how many
 * queries a hostile client can provoke, how long a change takes to appear, how big the map can
 * get) and the HOP POLICY, and a real Postgres would only make the query COUNT harder to assert.
 * The write path's transactional guarantees are proven against a real database in
 * `tests/db/redirects.test.ts`, where they belong.
 */

type World = {
  readonly rows: Map<string, RedirectHop>;
  readonly queries: string[];
};

function world(pairs: Readonly<Record<string, string>> = {}): World {
  const rows = new Map<string, RedirectHop>();
  for (const [fromPath, toPath] of Object.entries(pairs))
    rows.set(fromPath, { toPath, statusCode: 301 });
  return { rows, queries: [] };
}

function resolverFor(w: World, options: { now?: () => number; maxEntries?: number } = {}) {
  return createRedirectResolver({
    loadRedirect: (fromPath) => {
      w.queries.push(fromPath);
      return Promise.resolve(w.rows.get(fromPath) ?? null);
    },
    loadPdpRouteState: () => Promise.resolve(null),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.maxEntries === undefined ? {} : { maxEntries: options.maxEntries }),
  });
}

describe('AC 9 — the matcher keeps the database out of the static asset path', () => {
  it('given the shipped matcher, then /_next/*, /api/* and every extensioned path are excluded', () => {
    // The proxy now runs a DB query. WITHOUT this matcher there is a database query in front of
    // every image on the site — which is why the assertion is over the SHIPPED config object and
    // not over a copy of the regex.
    const matchers = config.matcher.map((source) => new RegExp(`^${source}$`));
    const matched = (pathname: string) => matchers.some((pattern) => pattern.test(pathname));

    expect(matched('/_next/static/chunks/main.js')).toBe(false);
    expect(matched('/_next/image')).toBe(false);
    expect(matched('/api/internal/revalidate-sitemap')).toBe(false);
    expect(matched('/favicon.ico')).toBe(false);
    expect(matched('/opengraph-image.png')).toBe(false);
    expect(matched('/sitemap.xml')).toBe(false);

    // …and everything crawlable still IS matched, or 15a's canonicalisation is gone too.
    expect(matched('/products/indigo-fields-no-7')).toBe(true);
    expect(matched('/shop/paintings')).toBe(true);
    expect(matched('/')).toBe(true);
    // The one deliberate exception (15c): a root-level .txt, for the IndexNow key file.
    expect(matched('/robots.txt')).toBe(true);
  });
});

describe('AC 9 — a path the matcher excludes never reaches the lookup', () => {
  it('given /_next/static/x.js, then the proxy is never invoked and no query is issued', async () => {
    const w = world({ '/_next/static/x.js': '/anything' });
    const resolver = resolverFor(w);

    // The matcher is the gate, so the proof is that the gate is shut: the request never gets as
    // far as `resolve`, and the resolver's query log is empty.
    const matchers = config.matcher.map((source) => new RegExp(`^${source}$`));
    const wouldRun = matchers.some((pattern) => pattern.test('/_next/static/x.js'));
    if (wouldRun) await resolver.resolve('/_next/static/x.js');

    expect(wouldRun).toBe(false);
    expect(w.queries).toStrictEqual([]);
  });
});

describe('AC 10 — misses are cached, and the cache is bounded', () => {
  it('given 100 distinct unknown paths, then at most 100 queries are issued', async () => {
    const w = world();
    const resolver = resolverFor(w);

    for (let index = 0; index < 100; index += 1) await resolver.resolve(`/junk-${index}`);

    expect(w.queries).toHaveLength(100);
  });

  it('given the SAME unknown path twice inside the window, then the second issues ZERO queries', async () => {
    // A cache that only stored HITS would turn `GET /random-string-{n}` into an unbounded stream
    // of database queries from an unauthenticated client — a free denial of service.
    const w = world();
    const resolver = resolverFor(w);

    await resolver.resolve('/junk');
    const afterFirst = w.queries.length;
    await resolver.resolve('/junk');
    await resolver.resolve('/junk');

    expect(afterFirst).toBe(1);
    expect(w.queries).toHaveLength(1);
  });

  it('given 10,000 distinct unknown paths, then the map never exceeds its bound', async () => {
    const w = world();
    const resolver = resolverFor(w);

    for (let index = 0; index < 10_000; index += 1) await resolver.resolve(`/junk-${index}`);

    expect(resolver.sizes().redirects).toBe(REDIRECT_CACHE_MAX_ENTRIES);
    expect(REDIRECT_CACHE_MAX_ENTRIES).toBe(1_000);
  });

  it('given eviction pressure, then the LEAST RECENTLY USED key goes first', async () => {
    const w = world();
    const resolver = resolverFor(w, { maxEntries: 3 });

    await resolver.resolve('/a');
    await resolver.resolve('/b');
    await resolver.resolve('/c');
    await resolver.resolve('/a'); // touch: /a is now the most recently used, /b the oldest
    await resolver.resolve('/d'); // evicts /b

    const before = w.queries.length;
    await resolver.resolve('/a');
    expect(w.queries).toHaveLength(before); // still cached
    await resolver.resolve('/b');
    expect(w.queries).toHaveLength(before + 1); // evicted, re-queried
  });

  it('given the TTL has passed, then the row is read again — a change is live within 60 s', async () => {
    let clock = 0;
    const w = world({ '/old': '/new' });
    const resolver = resolverFor(w, { now: () => clock });

    // A HIT costs two reads, not one: the row itself, then one probe of the target to prove the
    // chain ends there (RD-2 says it must). Both are cached, so a hot legacy URL still costs
    // nothing after the first request.
    await resolver.resolve('/old');
    expect(w.queries).toStrictEqual(['/old', '/new']);

    clock = REDIRECT_CACHE_TTL_MS - 1;
    await resolver.resolve('/old');
    expect(w.queries).toHaveLength(2);

    clock = REDIRECT_CACHE_TTL_MS + 1;
    await resolver.resolve('/old');
    expect(w.queries).toHaveLength(4);
    expect(REDIRECT_CACHE_TTL_MS).toBe(60_000);
  });

  it('given `isCached`, then it reports a LIVE entry only — never an expired one', async () => {
    // This is what tells `not-found.tsx` whether the proxy's "no redirect here" was read from
    // Postgres on this request (nothing left to check) or from a map that may be 60 seconds
    // stale (the backstop's whole reason to exist). Getting it wrong in one direction spends a
    // query on every 404; in the other it loses a redirect the owner just wrote.
    let clock = 0;
    const w = world();
    const resolver = resolverFor(w, { now: () => clock });

    expect(resolver.isCached('/junk')).toBe(false);
    await resolver.resolve('/junk');
    expect(resolver.isCached('/junk')).toBe(true);

    clock = REDIRECT_CACHE_TTL_MS + 1;
    expect(resolver.isCached('/junk')).toBe(false);
  });

  it('given two concurrent requests for the same cold path, then ONE query is issued', async () => {
    const w = world();
    const resolver = resolverFor(w);

    await Promise.all([resolver.resolve('/junk'), resolver.resolve('/junk')]);

    expect(w.queries).toHaveLength(1);
  });
});

describe('AC 11 — a chain or a cycle that escaped the write guard', () => {
  it('given a->b->c forced in by raw SQL, then the terminus is served in one hop and reported', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const resolver = resolverFor(world({ '/a': '/b', '/b': '/c' }));

      const hit = await resolver.resolve('/a');

      expect(hit).toStrictEqual({ toPath: '/c', statusCode: 301, hops: 2 });
      // SEO-18 makes a chain a build failure, so finding one at runtime is a DEFECT that must be
      // visible — not something the read path silently absorbs.
      expect(spy.mock.calls.flat().join(' ')).toContain('REDIRECT_CHAIN_ESCAPED');
    } finally {
      spy.mockRestore();
    }
  });

  it('given a chain LONGER than the ceiling, then it stops at 3 hops rather than walking forever', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const resolver = resolverFor(
        world({ '/a': '/b', '/b': '/c', '/c': '/d', '/d': '/e', '/e': '/f' }),
      );

      const hit = await resolver.resolve('/a');

      expect(hit?.hops).toBe(3);
      expect(hit?.toPath).toBe('/d');
    } finally {
      spy.mockRestore();
    }
  });

  it('given a CYCLE forced in by raw SQL, then the first target is served once and reported — no infinite loop', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const resolver = resolverFor(world({ '/a': '/b', '/b': '/a' }));

      const hit = await resolver.resolve('/a');

      expect(hit).toStrictEqual({ toPath: '/b', statusCode: 301, hops: 1 });
      expect(spy.mock.calls.flat().join(' ')).toContain('REDIRECT_CYCLE');
    } finally {
      spy.mockRestore();
    }
  });

  it('given a THREE-node cycle, then it still terminates and still serves the first target', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const resolver = resolverFor(world({ '/a': '/b', '/b': '/c', '/c': '/a' }));

      const hit = await resolver.resolve('/a');

      expect(hit?.toPath).toBe('/b');
      expect(spy.mock.calls.flat().join(' ')).toContain('REDIRECT_CYCLE');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('the open-redirect guard on the READ path', () => {
  it('given a row whose target is protocol-relative, then NOTHING is served and it is reported', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // `createRedirect`'s Zod boundary refuses this shape, so such a row can only arrive by raw
      // SQL or a migration — and an open redirect on the studio's own domain is worth more to an
      // attacker than every other bug in this file put together.
      const resolver = resolverFor(world({ '/a': '//evil.example' }));

      expect(await resolver.resolve('/a')).toBeNull();
      expect(spy.mock.calls.flat().join(' ')).toContain('REDIRECT_TARGET_UNSAFE');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('the PDP path pattern (RD-5 / RD-6)', () => {
  it('given a PDP path, then the slug is extracted; given anything else, then nothing is', () => {
    expect(PDP_PATH_PATTERN.exec('/products/indigo-fields-no-7')?.[1]).toBe('indigo-fields-no-7');
    expect(PDP_PATH_PATTERN.exec('/products')).toBeNull();
    expect(PDP_PATH_PATTERN.exec('/products/a/b')).toBeNull();
    expect(PDP_PATH_PATTERN.exec('/shop/paintings')).toBeNull();
  });
});

/**
 * Phase 35d — after `product.updateSlug` renames a published piece, its OLD address must 301 in
 * ONE hop through THIS resolver (the proxy's real read path — 35d AC 2). And after a second rename,
 * A→B→C, requesting the ORIGINAL address must still be ONE hop straight to the newest (AC 3): the
 * table `createRedirect` leaves is `A→C`, `B→C` (collapsed, never a chain), so the resolver never
 * walks two hops. This asserts the read half over the REAL resolver; the write half (the row and
 * the chain collapse) is proven against real Postgres in `tests/actions/product-update-slug.test.ts`
 * and `tests/db/redirects.test.ts` — no second harness is started here.
 */
describe('phase 35d — a renamed slug 301s in one hop through the proxy read path', () => {
  it('given the collapsed table a rename leaves, then the old address resolves in exactly one hop', async () => {
    // The state after A→B then B→C through `createRedirect`: both old addresses point at C.
    const resolver = resolverFor(
      world({ '/products/a': '/products/c', '/products/b': '/products/c' }),
    );

    expect(await resolver.resolve('/products/a')).toStrictEqual({
      toPath: '/products/c',
      statusCode: 301,
      hops: 1,
    });
    expect(await resolver.resolve('/products/b')).toStrictEqual({
      toPath: '/products/c',
      statusCode: 301,
      hops: 1,
    });
  });
});
