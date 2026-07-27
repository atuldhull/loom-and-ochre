import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { stripComments } from '../../scripts/dead-link-gate';

/**
 * Phase 15a §6 — the standing SEO guards, as greps over the real tree (PRD §17.19.3 layer 1,
 * SEO-16, SEO-20, SEO-50, §17.17).
 *
 * THIS FILE MUST STAY GREEN THROUGH 15b, 15c AND 15d. Each guard exists because the failure it
 * prevents is silent, expensive and invisible in every visual QA pass.
 */

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

const SCANNED = ['apps', 'packages', 'adapters', 'db', 'scripts', 'sanity'];
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mjs', '.js', '.json'];

type SourceFile = { readonly file: string; readonly text: string };

function walk(dir: string, onFile: (absolute: string) => void): void {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.next' || entry === 'dist') continue;
    const absolute = path.join(dir, entry);
    if (statSync(absolute).isDirectory()) walk(absolute, onFile);
    else onFile(absolute);
  }
}

function sources(): readonly SourceFile[] {
  const files: SourceFile[] = [];
  for (const root of SCANNED) {
    const absoluteRoot = path.join(REPO_ROOT, root);
    walk(absoluteRoot, (absolute) => {
      if (!SOURCE_EXTENSIONS.some((extension) => absolute.endsWith(extension))) return;
      if (absolute.includes(`${path.sep}tests${path.sep}`)) return;
      files.push({
        file: path.relative(REPO_ROOT, absolute).split(path.sep).join('/'),
        // Comments are BLANKED (the dead-link gate's own helper, reused): a comment that
        // EXPLAINS why we never read VERCEL_URL must not read as reading it. Line numbers
        // survive, so an offender still points at the right line.
        text: stripComments(readFileSync(absolute, 'utf8')),
      });
    });
  }
  return files;
}

const ALL = sources();

function offenders(predicate: (file: SourceFile) => boolean): readonly string[] {
  return ALL.filter(predicate).map((file) => file.file);
}

describe('SEO-50 — `noindex` is a property of the ROUTE, never of the environment', () => {
  it('given the whole tree, then no `noindex` appears inside an env conditional', () => {
    // §17.19.3 layer 1: the single most common, most expensive and most humiliating launch
    // failure in this industry is shipping the staging `noindex` to production. It is prevented
    // at the root — there IS no environment-conditional noindex — not by remembering to remove
    // one. Preview safety comes from Vercel deployment protection.
    const bad = offenders(({ text }) =>
      text
        .split('\n')
        .some(
          (line) =>
            /noindex/i.test(line) && /(NODE_ENV|VERCEL_ENV|VERCEL_URL|process\.env)/.test(line),
        ),
    );
    expect(bad, `noindex inside an environment conditional: ${bad.join(', ')}`).toEqual([]);
  });

  it('given the whole tree, then no file mentions noindex within three lines of an env check', () => {
    const bad = offenders(({ text }) => {
      const lines = text.split('\n');
      return lines.some((line, index) => {
        if (!/(NODE_ENV|VERCEL_ENV)/.test(line)) return false;
        return lines.slice(index, index + 4).some((near) => /noindex/i.test(near));
      });
    });
    expect(bad, `noindex near an environment check: ${bad.join(', ')}`).toEqual([]);
  });
});

describe('SEO-16 — no Google "instant indexing"', () => {
  it('given the whole tree, then indexing.googleapis.com appears nowhere', () => {
    const bad = offenders(({ text }) => text.includes('indexing.googleapis.com'));
    expect(bad).toEqual([]);
  });
});

describe('SEO-20 / OQ-02 — zero hreflang, zero locale trees at v1', () => {
  it('given the whole tree, then no rel=alternate hreflang is emitted', () => {
    const bad = offenders(({ text }) => /hreflang/i.test(text));
    expect(bad, `hreflang found in: ${bad.join(', ')}`).toEqual([]);
  });

  it('given the metadata surface, then `alternates` carries a canonical and nothing else', () => {
    const bad = offenders(
      ({ file, text }) => file.startsWith('apps/') && /alternates:\s*\{[^}]*languages/.test(text),
    );
    expect(bad).toEqual([]);
  });
});

describe('§17.17 — no llms.txt', () => {
  it('given the whole tree, then nothing builds or serves an llms.txt', () => {
    const bad = offenders(({ text }) => text.includes('llms.txt'));
    expect(bad).toEqual([]);
  });
});

describe('CN-1 — a canonical is never built from a preview host', () => {
  it('given the whole tree, then VERCEL_URL is never read', () => {
    // A staging host in a canonical is the fastest way to de-index a site, and it BLOCKS
    // LAUNCH (§17.19.1 item 4). The canonical comes from NEXT_PUBLIC_SITE_URL, always.
    const bad = offenders(({ text }) => text.includes('VERCEL_URL'));
    expect(bad).toEqual([]);
  });
});

describe('the canonicalisation module is not duplicated (phase 15a constraint 4)', () => {
  it('given the whole tree, then nothing imports the deleted lib/seo/canonical', () => {
    const bad = offenders(({ text }) => text.includes('lib/seo/canonical'));
    expect(bad, `stale import of the moved module: ${bad.join(', ')}`).toEqual([]);
  });
});

describe('SM-5 — the zoom asset is a UX asset, never an indexing target (phase 15b)', () => {
  it('given the sitemap surfaces, then `zoomAssetPublicId` appears in none of them', () => {
    // Putting the 2,000–4,000 px zoom derivative in the image sitemap hands Google a
    // multi-megabyte crawl target per Piece and undoes phase 8c's work to keep it out of the
    // DOM until a buyer asks for it. The image sitemap carries the HERO and the seven other
    // ROLE SHOTS — the delivery URLs the page actually renders — and nothing else.
    const bad = offenders(
      ({ file, text }) =>
        (file.startsWith('packages/core/src/seo/') ||
          file === 'db/repositories/seo.ts' ||
          file.startsWith('apps/storefront/src/lib/sitemap/')) &&
        text.includes('zoomAssetPublicId'),
    );
    expect(bad, `zoom asset reachable from a sitemap surface: ${bad.join(', ')}`).toEqual([]);
  });
});

describe('phase 15c constraint 4 — the two new secrets are server-only', () => {
  it('given the whole tree, then neither secret is ever NEXT_PUBLIC_*', () => {
    // `NEXT_PUBLIC_*` is inlined into the client bundle at build time. A revalidate secret that
    // reached the browser would let any visitor purge every sitemap document in a loop; an
    // IndexNow key is public by design but still has no business being baked into a bundle.
    const bad = offenders(({ text }) => /NEXT_PUBLIC_(INDEXNOW|REVALIDATE)/.test(text));
    expect(bad, `a client-exposed secret name in: ${bad.join(', ')}`).toEqual([]);
  });

  it('given every client component, then neither secret name appears in one', () => {
    const bad = offenders(
      ({ text }) =>
        /^\s*['"]use client['"]/m.test(text) && /(INDEXNOW_KEY|REVALIDATE_SECRET)/.test(text),
    );
    expect(bad, `a server secret referenced from a client component: ${bad.join(', ')}`).toEqual(
      [],
    );
  });

  it('given the whole tree, then IndexNow is named ONLY under adapters/ (canon §3)', () => {
    // The vendor's name appears in adapters/ and nowhere else. `core/seo` stays framework-free
    // and network-free; the storefront imports the adapter, it does not re-implement it.
    const bad = offenders(
      ({ file, text }) => text.includes('api.indexnow.org') && !file.startsWith('adapters/'),
    );
    expect(bad, `the IndexNow endpoint outside adapters/: ${bad.join(', ')}`).toEqual([]);
  });
});

describe('§20.7 / phase 15c §2.3 — the nightly JOB-08 cron is registered', () => {
  it('given vercel.json, then a 03:00 IST cron hits the revalidate seam', () => {
    const vercelJson = JSON.parse(readFileSync(path.join(REPO_ROOT, 'vercel.json'), 'utf8')) as {
      crons?: { path: string; schedule: string }[];
    };
    const crons = vercelJson.crons ?? [];
    // Vercel schedules are UTC; 03:00 IST (UTC+5:30) is 21:30 UTC the previous day.
    expect(crons).toContainEqual({
      path: '/api/internal/revalidate-sitemap',
      schedule: '30 21 * * *',
    });
  });
});

describe('AC 8 — every sitemap route carries the `sitemap` cache tag and a nightly backstop', () => {
  it('given the six routes, then each reads its document through the tagged cache', () => {
    const routes = ALL.filter(
      ({ file }) =>
        file.startsWith('apps/storefront/src/app/(storefront)/sitemap') &&
        file.endsWith('route.ts'),
    );
    expect(routes).toHaveLength(6);
    for (const route of routes) {
      expect(route.text, route.file).toMatch(/loadSitemap(Child|Index)/);
    }
    const documents = ALL.find(
      ({ file }) => file === 'apps/storefront/src/lib/sitemap/documents.ts',
    );
    expect(documents).toBeDefined();
    expect(documents?.text).toContain('tags: [SITEMAP_CACHE_TAG]');
    expect(documents?.text).toContain("SITEMAP_CACHE_TAG = 'sitemap'");
    expect(documents?.text).toContain('SITEMAP_REVALIDATE_SECONDS = 86_400');
  });
});

describe('phase 15d §1.3 / AC 13 — there is NO Redirect server action, and no capability widening', () => {
  /**
   * THE MOST IMPORTANT GUARD IN THIS FILE.
   *
   * The only `mutation()` wrapper in the repo is phase 14C/14e's, whose capability type is the
   * literal `'public'`: there is no capability matrix, no admin session, no actor and no
   * step-up until phases 30–32. A server action is a PUBLIC HTTP ENDPOINT (_context §6 rule 3).
   * So a `redirect.create` action written against today's wrapper is either a compile error or
   * — the outcome a model under deadline actually reaches — a widened capability union that
   * authorises nobody: an unauthenticated endpoint that lets a stranger 301
   * `/products/{anything}` to a site of their choosing. That is the whole storefront,
   * redirected, by a `curl`.
   *
   * `createRedirect` is therefore a server-side function with NO HTTP surface. Phase 32 wraps
   * it. This test is what stops phase 32 arriving early by accident.
   */
  const REDIRECT_SURFACE = [
    'db/repositories/redirect.ts',
    'packages/core/src/seo/redirects.ts',
    'apps/storefront/src/lib/seo/redirect-lookup.ts',
    'apps/storefront/src/lib/seo/redirect-contract.ts',
    'apps/storefront/src/lib/seo/bounded-ttl-cache.ts',
    'apps/storefront/src/proxy.ts',
  ];

  it('given the redirect surface, then every file exists and none carries a `use server` directive', () => {
    for (const file of REDIRECT_SURFACE) {
      const source = ALL.find((candidate) => candidate.file === file);
      expect(
        source,
        `${file} is missing — the guard would pass vacuously without it`,
      ).toBeDefined();
      // The directive must be the first statement to be one, so an unanchored match is the
      // strictest reading: even a stray occurrence fails.
      expect(source?.text, file).not.toMatch(/['"]use server['"]/);
    }
  });

  it('given the whole tree, then `use server` appears only in the phase-14f enquiry action', () => {
    const bad = offenders(({ text }) => /^\s*['"]use server['"]/m.test(text)).filter(
      (file) => file !== 'apps/storefront/src/actions/enquiry.ts',
    );
    expect(bad, `an unexpected server action: ${bad.join(', ')}`).toEqual([]);
  });

  it('given actions/_mutation.ts, then the capability type is still the literal `public`', () => {
    const wrapper = ALL.find(({ file }) => file === 'apps/storefront/src/actions/_mutation.ts');
    expect(wrapper).toBeDefined();
    expect(wrapper?.text).toContain("export type MutationCapability = 'public';");
    // A union is exactly how the hole gets opened: `'public' | 'redirect.create'` compiles,
    // reads as progress, and authorises nobody.
    expect(wrapper?.text).not.toMatch(/MutationCapability\s*=\s*'public'\s*\|/);
    expect(wrapper?.text).not.toContain('redirect.create');
  });

  it('given the whole tree, then nothing but the one repository writes a Redirect row', () => {
    // §4 constraint 1: the chain collapse (RD-2), the loop refusal (RD-3), the sold-Piece
    // refusal (RD-5) and the audit row exist in exactly one place, so a second writer is a
    // silent bypass of all four.
    const bad = offenders(
      ({ file, text }) =>
        file !== 'db/repositories/redirect.ts' &&
        !file.startsWith('db/migrations/') &&
        /\.insert\(\s*redirect\s*\)/.test(text),
    );
    expect(bad, `a second Redirect write path: ${bad.join(', ')}`).toEqual([]);
  });
});

describe('phase 15d constraint 6 — a redirect Location is absolute and on the configured site URL', () => {
  it('given the proxy, then the redirect target is built from NEXT_PUBLIC_SITE_URL', () => {
    const proxy = ALL.find(({ file }) => file === 'apps/storefront/src/proxy.ts');
    expect(proxy).toBeDefined();
    expect(proxy?.text).toContain('new URL(hit.toPath, env.NEXT_PUBLIC_SITE_URL)');
    // Never the request's own Host: a `Host: evil.example` header would otherwise pick the
    // destination of a 301 we serve with our own name on it.
    expect(proxy?.text).not.toMatch(/headers\.get\(['"]host['"]\)/i);
  });
});

describe('phase 15d §2.3 — the proxy matcher keeps the database out of the asset path', () => {
  it('given the matcher, then /_next/*, /api/* and every extensioned path are still excluded', () => {
    // 15d put a DB query behind this matcher. Without it there is a database query in front of
    // every image on the site — a free denial of service from an unauthenticated client.
    const proxy = ALL.find(({ file }) => file === 'apps/storefront/src/proxy.ts');
    expect(proxy?.text).toContain(String.raw`'/((?!_next/|api/|.*\\.[^/]+$).*)'`);
  });
});
