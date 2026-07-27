import { describe, expect, it } from 'vitest';

import { pageHref } from '../../../apps/storefront/src/app/(storefront)/shop/_lib/page-href';

/**
 * Phase 7D §2.1 — `utm_*`, `gclid`, `fbclid`, `mc_cid`, `igshid` and `ref` appear in NO
 * internal link, ever. 07c's pageHref preserved them (the canonical query carries them for
 * the 301's sake); 7D strips them from every href we emit. The page-1/ordering behaviour
 * from 07c is re-pinned so the extension cannot have broken it.
 */
describe('pageHref — internal links carry no pass-through params', () => {
  it('given a canonical query with trailing utm params, when an href is built, then they are gone', () => {
    expect(pageHref('/shop', 'colour-family=ochre&utm_source=news', 2)).toBe(
      '/shop?colour-family=ochre&page=2',
    );
    expect(pageHref('/shop', 'gclid=abc&fbclid=x&mc_cid=1&igshid=2&ref=slug', 1)).toBe('/shop');
  });

  it('given only pass-throughs and page 1, then the bare basePath', () => {
    expect(pageHref('/shop/gond', 'utm_campaign=diwali', 1)).toBe('/shop/gond');
  });

  it('given facets, then ordering stays canonical and ?page=1 is never emitted (07c behaviour intact)', () => {
    expect(pageHref('/shop', 'material=canvas,silk&sort=newest', 3)).toBe(
      '/shop?material=canvas,silk&page=3&sort=newest',
    );
    expect(pageHref('/shop', 'page=2&sort=newest', 1)).toBe('/shop?sort=newest');
  });
});
