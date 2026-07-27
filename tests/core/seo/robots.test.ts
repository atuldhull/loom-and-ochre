import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  ADMIN_ROBOTS_TXT,
  AI_CRAWLERS,
  buildRobotsTxt,
  PUBLIC_ROBOTS,
  resolveIndexation,
} from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 15a §2.3 / AC 1 / AC 2 — robots.txt is generated from one config and byte-diffed
 * against a committed fixture (PRD §17.4.1, §17.4.2, SEO-04, SEO-08, SEO-09).
 */

const SITE = 'https://www.example-brand.com';
const FIXTURE = fileURLToPath(new URL('../../fixtures/seo/robots.txt', import.meta.url));

describe('buildRobotsTxt — SEO-08', () => {
  it('given the fixture site URL, then the output is byte-identical to the committed fixture', () => {
    expect(buildRobotsTxt({ siteUrl: SITE })).toBe(readFileSync(FIXTURE, 'utf8'));
  });

  it('given the Disallow list, then it is §17.4.1s seven paths and there is no eighth', () => {
    expect([...PUBLIC_ROBOTS]).toEqual([
      '/cart',
      '/checkout',
      '/account',
      '/orders/',
      '/wishlist',
      '/search',
      '/api/',
    ]);
    const disallows = disallowLines(buildRobotsTxt({ siteUrl: SITE }));
    // The seven, plus the two AI crawlers that are blocked wholesale.
    expect(disallows).toHaveLength(PUBLIC_ROBOTS.length + 2);
  });

  it('given SEO-08, then NOTHING blocks /_next/, CSS, JS or the image CDN', () => {
    for (const line of disallowLines(buildRobotsTxt({ siteUrl: SITE }))) {
      expect(line).not.toMatch(/_next|\.css|\.js|cloudinary|res\.cloudinary\.com/i);
    }
  });

  it('given SEO-04, then no Disallow line intersects an INDEXABLE route', () => {
    // The PRD's own wording is "the set of routes that emit noindex", but §17.4.1 deliberately
    // Disallows /search WHILE it is noindex — so the check that has teeth is the one the phase
    // file states: no Disallow may cover a route we want in the index. The facet parameter
    // space is the case this exists for: Google cannot see a `noindex` on a URL it may not
    // fetch, and blocking facets would strand them in the index forever.
    const indexable = [
      '/',
      '/shop',
      '/shop/madhubani-mithila',
      '/shop/madhubani-mithila?colour-family=ochre',
      '/products/indigo-fields-no-7',
      '/collections/new-arrivals',
      '/journal',
      '/journal/the-first-dye-lot',
      '/studio',
      '/pages/gpsr',
      '/pages/contact',
    ];
    for (const route of indexable) {
      const path = route.split('?')[0] ?? '';
      const blocked = PUBLIC_ROBOTS.some((rule) => path.startsWith(rule));
      expect(blocked, `${route} is Disallowed`).toBe(false);
    }
  });

  it('given the facet parameter space, then it is crawlable AND carries noindex — both halves', () => {
    const faceted = resolveIndexation({
      siteUrl: SITE,
      pathname: '/shop/madhubani-mithila',
      params: new URLSearchParams('colour-family=ochre'),
    });
    expect(faceted.robots.index).toBe(false);
    expect(PUBLIC_ROBOTS.some((rule) => '/shop/madhubani-mithila'.startsWith(rule))).toBe(false);
  });

  it('given §17.4.2, then CCBot and Bytespider are blocked and NO other agent is', () => {
    const blocked = AI_CRAWLERS.filter((crawler) => !crawler.allow).map((c) => c.userAgent);
    expect(blocked).toEqual(['CCBot', 'Bytespider']);
    // GPTBot, Google-Extended and meta-externalagent are [ASSUMPTION] Allow in the PRD and stay
    // allowed until someone changes the PRD. Blocking Google-Extended would not remove us from
    // AI Overviews; it would only cost grounding.
    for (const agent of ['GPTBot', 'Google-Extended', 'meta-externalagent', 'OAI-SearchBot']) {
      expect(AI_CRAWLERS.find((crawler) => crawler.userAgent === agent)?.allow).toBe(true);
    }
    const txt = buildRobotsTxt({ siteUrl: SITE });
    const groups = txt.match(/^User-agent: (.+)$/gm) ?? [];
    // One `*` group plus one group per BLOCKED agent — an allowed agent must never get its own
    // group, because a group of its own would exempt it from the seven Disallows above.
    expect(groups).toEqual(['User-agent: *', 'User-agent: CCBot', 'User-agent: Bytespider']);
  });

  it('given the file, then it ends with the Sitemap line on the production origin', () => {
    expect(
      buildRobotsTxt({ siteUrl: SITE }).trimEnd().endsWith(`Sitemap: ${SITE}/sitemap.xml`),
    ).toBe(true);
    // A trailing path or slash on the configured site URL never leaks into the Sitemap line.
    expect(buildRobotsTxt({ siteUrl: `${SITE}/` })).toContain(`Sitemap: ${SITE}/sitemap.xml`);
  });

  it('given SEO-08 / launch gate item 2, then the file never contains a bare Disallow: /', () => {
    const starGroup = buildRobotsTxt({ siteUrl: SITE }).split('\n\n')[0] ?? '';
    expect(starGroup).not.toContain('Disallow: /\n');
    expect(starGroup.split('\n').includes('Disallow: /')).toBe(false);
  });
});

describe('ADMIN_ROBOTS_TXT — SEO-09, data only (BO-2)', () => {
  it('given the admin origin, then its robots.txt is exactly the two locked lines', () => {
    // The ROUTE and the `X-Robots-Tag: noindex, nofollow` header are phase 30's — app/(admin)/
    // does not exist yet, and 15a creates none of it. SEO-09 BLOCKS LAUNCH; the 15a report
    // hands it to phase 30 in writing.
    expect(ADMIN_ROBOTS_TXT).toBe('User-agent: *\nDisallow: /');
  });
});

function disallowLines(txt: string): readonly string[] {
  return txt.split('\n').filter((line) => line.startsWith('Disallow:'));
}
