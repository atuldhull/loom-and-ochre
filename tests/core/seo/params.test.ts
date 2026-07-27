import { describe, expect, it } from 'vitest';

import {
  canonicalQueryOf,
  normaliseFacetValue,
  normalisePathname,
  normaliseUrl,
  PARAM_REGISTER,
  PARAM_SCOPE,
  treatmentOf,
} from '@repo/core';

/**
 * Phase 15a §2.1 / §2.1.1 — the parameter register and the ONE 301 (PRD §17.1 SEO-02,
 * §17.2.1, §17.2.2 CN-3, §17.8 PG-8).
 *
 * The defence of this phase is the FIXED-POINT assertion: every `location` the function emits
 * is fed back into it (with its own host and protocol parsed out) and must return
 * `{ kind: 'OK' }`. A redirect that redirects again is the multi-hop failure SEO-02 exists to
 * prevent, and it is a one-line bug no other assertion catches.
 */

const SITE = 'https://www.example-brand.com';
type Result = ReturnType<typeof normaliseUrl>;

/** Normalise, then PROVE the destination is settled — every call in this file goes through it. */
function run(url: string, origin?: { host: string; protocol: 'http' | 'https' }): Result {
  const parsed = new URL(url, 'https://www.example-brand.com');
  const result = normaliseUrl(
    parsed.pathname,
    parsed.searchParams,
    origin === undefined ? undefined : { ...origin, siteUrl: SITE },
  );
  if (result.kind === 'REDIRECT_301') {
    const next = new URL(result.location, 'https://www.example-brand.com');
    const again = normaliseUrl(
      next.pathname,
      next.searchParams,
      origin === undefined
        ? undefined
        : {
            host: next.host,
            protocol: next.protocol === 'https:' ? 'https' : 'http',
            siteUrl: SITE,
          },
    );
    expect(again, `${url} → ${result.location} redirects AGAIN`).toEqual({ kind: 'OK' });
  }
  return result;
}

function location(url: string, origin?: { host: string; protocol: 'http' | 'https' }): string {
  const result = run(url, origin);
  if (result.kind !== 'REDIRECT_301') throw new Error(`${url} did not redirect`);
  return result.location;
}

describe('PARAM_REGISTER — §17.2.1 as data, not as ifs', () => {
  it('given every §17.2.1 row, then the register carries its treatment', () => {
    expect(PARAM_REGISTER['material']).toBe('FACET');
    expect(PARAM_REGISTER['colour-family']).toBe('FACET');
    expect(PARAM_REGISTER['price-band']).toBe('FACET');
    expect(PARAM_REGISTER['sort']).toBe('SORT');
    expect(PARAM_REGISTER['page']).toBe('PAGE');
    expect(PARAM_REGISTER['q']).toBe('QUERY');
    expect(PARAM_REGISTER['variant']).toBe('VARIANT');
    expect(PARAM_REGISTER['ref']).toBe('REF');
    expect(PARAM_REGISTER['currency']).toBe('CURRENCY');
    expect(PARAM_REGISTER['gclid']).toBe('TRACKING');
    expect(PARAM_REGISTER['igshid']).toBe('TRACKING');
  });

  it('given any utm_* name, then it is TRACKING without being enumerated', () => {
    expect(treatmentOf('utm_source')).toBe('TRACKING');
    expect(treatmentOf('utm_whatever_agency_invented')).toBe('TRACKING');
    expect(treatmentOf('nonsense')).toBeUndefined();
  });

  it('given the scope table, then every treatment has one — CURRENCY is legal nowhere', () => {
    for (const treatment of Object.values(PARAM_REGISTER)) {
      expect(PARAM_SCOPE[treatment]).toBeDefined();
    }
    expect(PARAM_SCOPE.CURRENCY).toHaveLength(0);
  });
});

describe('the path rules — SEO-02', () => {
  it('given uppercase in the path, then one 301 to the lowercase path', () => {
    expect(location('/Shop/Paintings')).toBe('/shop/paintings');
  });

  it('given a trailing slash, then one 301 without it — except at the root', () => {
    expect(location('/shop/')).toBe('/shop');
    expect(run('/')).toEqual({ kind: 'OK' });
    expect(normalisePathname('/')).toBe('/');
  });

  it('given a clean path with no params, then OK', () => {
    expect(run('/shop/madhubani-mithila')).toEqual({ kind: 'OK' });
    expect(run('/products/indigo-fields-no-7')).toEqual({ kind: 'OK' });
  });
});

describe('the parameter rules — §17.2.1, CN-3, PG-8', () => {
  it('given unsorted facet params, then ONE 301 to the alphabetised URL (CN-3)', () => {
    expect(location('/shop/paintings?size-class=large&colour-family=indigo')).toBe(
      '/shop/paintings?colour-family=indigo&size-class=large',
    );
  });

  it('given unsorted or duplicated multi-values, then they are sorted and deduplicated (CN-3)', () => {
    expect(normaliseFacetValue('merino-wool,cotton,cotton')).toBe('cotton,merino-wool');
    expect(location('/shop?material=silk,canvas')).toBe('/shop?material=canvas,silk');
    expect(location('/shop?material=silk,silk')).toBe('/shop?material=silk');
    // An empty value list is no filter at all — the param goes entirely.
    expect(location('/shop?material=')).toBe('/shop');
  });

  it('given ?page=1, then ONE 301 to the bare URL (PG-8)', () => {
    expect(location('/shop?page=1')).toBe('/shop');
    expect(run('/shop?page=2')).toEqual({ kind: 'OK' });
  });

  it('given ?currency=, then it is stripped by a 301 and NOTHING else happens', () => {
    // PRD §17.9.6 also says "the preference is set in the cookie". The currency switcher does
    // not exist until phase 26: the param is stripped, no cookie is set, and the deferral is
    // recorded in the 15a report. Do not build a cookie with no reader.
    expect(location('/shop?currency=USD')).toBe('/shop');
    expect(location('/products/indigo-fields-no-7?currency=GBP')).toBe(
      '/products/indigo-fields-no-7',
    );
  });

  it('given ?sort= on a PLP, then the default is stripped and a real sort key stays 200', () => {
    expect(location('/shop?sort=featured')).toBe('/shop');
    expect(run('/shop?sort=price-desc')).toEqual({ kind: 'OK' });
  });

  it('given ?variant= on a PDP, then 200 — it canonicalises away, it never redirects (CN-5)', () => {
    expect(run('/products/indigo-fields-no-7?variant=framed')).toEqual({ kind: 'OK' });
  });

  it('given an out-of-scope param, then it is dropped by the 301 — a PDP is never forkable', () => {
    // Without the scope table `/products/x?colour-family=indigo` becomes an infinitely
    // forkable, noindex-able PDP (phase 15a §2.1 rule 2).
    expect(location('/products/indigo-fields-no-7?colour-family=indigo')).toBe(
      '/products/indigo-fields-no-7',
    );
    expect(location('/journal?q=indigo')).toBe('/journal');
    expect(location('/journal?variant=framed')).toBe('/journal');
    expect(run('/search?q=indigo')).toEqual({ kind: 'OK' });
  });

  it('given ?ref= where the tree emits it, then it survives; elsewhere it is dropped', () => {
    // 14f / FLOW-12.4: `/pages/contact?ref={product-slug}` is a live link on every PDP.
    expect(run('/pages/contact?ref=indigo-fields-no-7')).toEqual({ kind: 'OK' });
    expect(location('/journal?ref=indigo-fields-no-7')).toBe('/journal');
  });

  it('given an unknown param OFF the facet surfaces, then it is dropped by the 301', () => {
    expect(location('/products/indigo-fields-no-7?junk=1')).toBe('/products/indigo-fields-no-7');
    expect(location('/pages/about?junk=1')).toBe('/pages/about');
  });

  it('given a dropped param beside an unsorted one, then NO 301 — the notice keeps its evidence', () => {
    // Phase 7E AC 2 exactly: `?nonsense=1&material=unobtanium&colour-family=ochre` must render
    // and say "We ignored 2 filters we don't recognise." A 301 to the alphabetised URL would
    // carry `nonsense` away and the page would report ONE ignored filter instead of two. The
    // ordering fix is cosmetic; the next click makes it, because every internal link is
    // built canonically.
    expect(run('/shop?nonsense=1&material=unobtanium&colour-family=ochre')).toEqual({
      kind: 'OK',
    });
    // A MANDATORY violation still wins: `?page=1` must 301, and the junk goes with it.
    expect(location('/shop?page=1&nonsense=1&colour-family=ochre')).toBe(
      '/shop?colour-family=ochre',
    );
  });

  it('given an unknown param ON a facet surface, then 200 — FLOW-02 A4/A5 keeps its evidence', () => {
    // CANON CONFLICT, RESOLVED: phase 15a §2.1 asks for a 301 on any unknown name; PRD
    // FLOW-02 A4/A5 (shipped and acceptance-tested in phase 7E) requires this URL to RENDER
    // and say "We ignored one filter we don't recognise." A 301 would erase the notice and
    // its evidence. The PRD outranks the phase prompt. Recorded in the 15a report.
    expect(run('/shop?nonsense=1')).toEqual({ kind: 'OK' });
    expect(run('/shop/madhubani-mithila?material=unobtanium')).toEqual({ kind: 'OK' });
    expect(run('/collections/new-arrivals?nonsense=1')).toEqual({ kind: 'OK' });
  });
});

describe('tracking parameters — never the cause, always carried through', () => {
  it('given ?utm_source= alone, then 200 — redirecting would break a paid click', () => {
    expect(run('/shop/paintings?utm_source=ig')).toEqual({ kind: 'OK' });
    expect(run('/shop?gclid=abc')).toEqual({ kind: 'OK' });
    expect(run('/shop?fbclid=abc&mc_cid=1&igshid=2')).toEqual({ kind: 'OK' });
  });

  it('given a 301 caused by something ELSE, then the utm_* params are carried through', () => {
    expect(location('/shop?page=1&utm_source=ig')).toBe('/shop?utm_source=ig');
    expect(location('/Shop/?utm_source=ig&utm_medium=email')).toBe(
      '/shop?utm_source=ig&utm_medium=email',
    );
  });

  it('given tracking beside facets, then the facets sort and the tracking trails in order', () => {
    expect(
      canonicalQueryOf([
        { name: 'utm_source', value: 'ig' },
        { name: 'size-class', value: 'large' },
        { name: 'colour-family', value: 'indigo' },
      ]),
    ).toBe('colour-family=indigo&size-class=large&utm_source=ig');
  });
});

describe('SEO-02 — host and protocol fold into the SAME single hop (§2.1.1)', () => {
  it('given the apex host, then ONE 301 to the www origin', () => {
    expect(location('/shop', { host: 'example-brand.com', protocol: 'https' })).toBe(
      `${SITE}/shop`,
    );
  });

  it('given http, then ONE 301 to https on the same absolute origin', () => {
    expect(location('/shop', { host: 'www.example-brand.com', protocol: 'http' })).toBe(
      `${SITE}/shop`,
    );
  });

  it('given host + protocol + case + slash + ?page=1 + junk at once, then EXACTLY ONE location', () => {
    const result = normaliseUrl(
      '/Shop/Paintings/',
      new URLSearchParams('page=1&size-class=large&colour-family=indigo&junk=1'),
      { host: 'example-brand.com', protocol: 'http', siteUrl: SITE },
    );
    expect(result).toEqual({
      kind: 'REDIRECT_301',
      location: `${SITE}/shop/paintings?colour-family=indigo&size-class=large`,
    });
    // …and that location is already settled: one hop, never four.
    const next = new URL(result.kind === 'REDIRECT_301' ? result.location : '');
    expect(
      normaliseUrl(next.pathname, next.searchParams, {
        host: next.host,
        protocol: 'https',
        siteUrl: SITE,
      }),
    ).toEqual({ kind: 'OK' });
  });

  it('given localhost or a preview host, then the host is NOT normalised — dev stays usable', () => {
    expect(
      normaliseUrl('/shop', new URLSearchParams(), {
        host: 'localhost:3000',
        protocol: 'http',
        siteUrl: SITE,
      }),
    ).toEqual({ kind: 'OK' });
    expect(
      normaliseUrl('/shop', new URLSearchParams(), {
        host: 'bua-git-branch.vercel.app',
        protocol: 'https',
        siteUrl: SITE,
      }),
    ).toEqual({ kind: 'OK' });
  });

  it('given a path fix on a dev host, then the location is RELATIVE — never an open redirect', () => {
    // A forged `Host:` header must never be able to pick the destination of a 301.
    expect(location('/Shop/', { host: 'evil.vercel.app', protocol: 'https' })).toBe('/shop');
  });

  it('given the omitted origin, then the function behaves exactly as before', () => {
    expect(normaliseUrl('/shop', new URLSearchParams('page=1'))).toEqual({
      kind: 'REDIRECT_301',
      location: '/shop',
    });
  });
});

describe('the fixed point — every emitted location is already OK (SEO-02, one hop)', () => {
  const CASES: readonly string[] = [
    '/Shop/Paintings/?page=1&size-class=large&colour-family=indigo&junk=1',
    '/shop?material=silk,canvas,silk&colour-family=ochre&page=1',
    '/SHOP/?currency=USD&utm_source=ig',
    '/products/Indigo-Fields-No-7/?variant=framed&colour-family=indigo',
    '/pages/Contact/?ref=indigo-fields-no-7&currency=INR',
    '/journal/?page=1&utm_campaign=diwali',
    '/collections/The-Sold-Archive/?sort=featured',
    '/shop?sort=featured&page=1',
    '/shop?page=2&material=canvas',
    '/search/?q=indigo&junk=1',
  ];

  for (const url of CASES) {
    it(`given ${url}, then at most one hop and the destination is settled`, () => {
      run(url, { host: 'example-brand.com', protocol: 'http' });
      run(url);
    });
  }
});
