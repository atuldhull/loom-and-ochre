import { expect, test } from '@playwright/test';

/**
 * Phase 7D AC 11 — a crawler cannot 500 the PLP. Every forged query yields 200 or 301 —
 * never 4xx, never 5xx — and a 301 lands on a 200 in ONE hop (parseFacets is total and its
 * canonical form is a fixed point).
 */

const FORGED: readonly string[] = [
  '?material=%00&page=-1&colour-family=',
  '?page[]=1',
  '?page=%00',
  `?utm_source=${'x'.repeat(5_000)}`,
  `?material=${'y'.repeat(5_000)}`,
  `?${Array.from({ length: 200 }, () => 'material=silk').join('&')}`,
  `?${Array.from({ length: 200 }, (_, index) => `p${String(index)}=v`).join('&')}`,
  `?material='%3B DROP TABLE "Product"%3B--`,
  `?colour-family=1' OR '1'='1`,
  '?%00=%00',
  '?sort[]=price-asc&sort=&page=%20',
  `?${'a'.repeat(2_000)}=1`,
  '?colour-family=ochre&colour-family=indigo&colour-family=ochre',
  '?price-min=999999999999&price-max=-5',
  '?price-min=100&price-max=50',
  '?material=silk,,,canvas,&technique=,',
  '?availability=sold-archived&availability=sold-archived&page=2&page=3',
  '?currency=USD&material=canvas',
];

/**
 * PHASE 15a §2.2.1 (PG-9 / SEO-24): a forged query still yields only 200 or 301 on the FIRST
 * hop — AC 11 is untouched. But one fixture carries a WELL-FORMED `?page=3` on a filter with a
 * single page of results, and a well-formed page past the end is now a 404 by design (an empty
 * 200 is a soft-404). The destination of THAT hop may therefore be 200 or 404, and it is
 * enumerated here rather than blanket-allowed, so a 404 anywhere else still fails this gate.
 */
const OUT_OF_RANGE_PAGE: ReadonlySet<string> = new Set([
  '?availability=sold-archived&availability=sold-archived&page=2&page=3',
]);

for (const [index, query] of FORGED.entries()) {
  test(`forged query #${String(index + 1)} yields only 200 or 301, one hop`, async ({ page }) => {
    const first = await page.request.get(`/shop/madhubani-mithila${query}`, { maxRedirects: 0 });
    expect([200, 301], query).toContain(first.status());

    if (first.status() === 301) {
      // Follow the Location with the browser, byte-faithfully (APIRequestContext re-encodes
      // literal commas, minting a different URL): ONE hop lands on a settled page, never a
      // chain.
      const location = first.headers()['location'] ?? '';
      const second = await page.goto(location);
      const allowed = OUT_OF_RANGE_PAGE.has(query) ? [200, 404] : [200];
      expect(allowed, `${query} → ${location}`).toContain(second?.status());
      expect(second?.request().redirectedFrom(), `${query} → ${location}`).toBeNull();
    }
  });
}

test('the forged set never breaks /shop either', async ({ page }) => {
  for (const query of FORGED.slice(0, 6)) {
    const response = await page.request.get(`/shop${query}`, { maxRedirects: 0 });
    expect([200, 301], query).toContain(response.status());
  }
});
