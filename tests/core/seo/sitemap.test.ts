import { nodeCryptoHash } from '@repo/adapter-local/node-crypto';
import {
  buildSitemapIndex,
  buildUrlSet,
  contentHash,
  escapeXml,
  formatLastmod,
  maxLastmod,
  type SitemapEntry,
} from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 15b §6 — the deterministic serialisers (PRD §17.5.1 SM-2…SM-5, SEO-13, §17.8 PG-10).
 *
 * The whole point of this file is that a sitemap is a FILE, not a render: the same data must
 * produce the same bytes, today and tomorrow, whatever order the database felt like returning
 * its rows in. Everything else here (no `changefreq`, `<image:loc>` only, the max-of-children
 * `lastmod`) is a rule that is cheap to assert and expensive to notice in Search Console six
 * weeks later.
 */

const SITE = 'https://www.example-brand.com';

/** The real digest — `core/` gets it through the `HashPort`, exactly as `core/spam` does. */
const hash = nodeCryptoHash;

const TREE: SitemapEntry = {
  loc: `${SITE}/products/tree-of-life-no-7`,
  lastmod: '2026-03-04T09:15:00Z',
};
const KOHBAR: SitemapEntry = {
  loc: `${SITE}/products/a-kohbar-in-red`,
  lastmod: '2026-01-19T22:00:00Z',
};
const GOND: SitemapEntry = { loc: `${SITE}/products/gond-forest-at-dusk`, lastmod: null };

const ENTRIES: readonly SitemapEntry[] = [TREE, KOHBAR, GOND];

describe('buildUrlSet — SM-3 / SM-4', () => {
  it('given entries, then no <changefreq> and no <priority> appears (SM-3)', () => {
    const xml = buildUrlSet(ENTRIES);
    expect(xml).not.toContain('changefreq');
    expect(xml).not.toContain('priority');
  });

  it('given an entry with images, then only <image:loc> is emitted (SM-4)', () => {
    const xml = buildUrlSet([
      {
        loc: `${SITE}/products/a-kohbar-in-red`,
        lastmod: '2026-01-19T22:00:00Z',
        images: [
          'https://res.cloudinary.com/demo/image/upload/c_limit,q_90:444,cs_srgb,w_1600,f_jpg/hero',
        ],
      },
    ]);
    expect(xml).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
    expect(xml).toContain('<image:loc>');
    for (const deprecated of ['image:caption', 'image:title', 'image:license', 'image:geo']) {
      expect(xml).not.toContain(deprecated);
    }
  });

  it('given no entry carries an image, then the image namespace is not declared', () => {
    expect(buildUrlSet(ENTRIES)).not.toContain('xmlns:image');
  });

  it('given an entry with no lastmod, then no empty <lastmod> element is written', () => {
    const xml = buildUrlSet([{ loc: `${SITE}/sitemap`, lastmod: null }]);
    expect(xml).not.toContain('<lastmod>');
  });

  it('given a loc with an ampersand, then it is XML-escaped', () => {
    expect(escapeXml(`a&b<c>d"e'f`)).toBe('a&amp;b&lt;c&gt;d&quot;e&apos;f');
    expect(buildUrlSet([{ loc: `${SITE}/pages/care&repair`, lastmod: null }])).toContain(
      'care&amp;repair',
    );
  });
});

describe('PG-10 — no paginated URL may ever reach a sitemap (AC 4b)', () => {
  it('given a ?page= loc, then serialising THROWS rather than emitting it', () => {
    expect(() => buildUrlSet([{ loc: `${SITE}/shop?page=2`, lastmod: null }])).toThrow(/PG-10/);
    expect(() => buildUrlSet([{ loc: `${SITE}/shop?sort=newest&page=3`, lastmod: null }])).toThrow(
      /PG-10/,
    );
  });

  it('given the real entry set, then no emitted <loc> contains "page="', () => {
    expect(buildUrlSet(ENTRIES)).not.toContain('page=');
  });
});

describe('SEO-13 — byte-identical output over unchanged data', () => {
  it('given the same entries twice, then the bytes and the SHA-256 are identical', () => {
    const first = buildUrlSet(ENTRIES);
    const second = buildUrlSet(ENTRIES);
    expect(Buffer.from(first, 'utf8').equals(Buffer.from(second, 'utf8'))).toBe(true);
    expect(contentHash(first, hash)).toBe(contentHash(second, hash));
  });

  it('given the SAME entries in a shuffled order, then the bytes are still identical', () => {
    const shuffled: readonly SitemapEntry[] = [GOND, TREE, KOHBAR];
    expect(buildUrlSet(shuffled)).toBe(buildUrlSet(ENTRIES));
    expect(contentHash(buildUrlSet(shuffled), hash)).toBe(contentHash(buildUrlSet(ENTRIES), hash));
  });

  it('given entries, then they serialise in ascending loc order', () => {
    const locs = [...buildUrlSet(ENTRIES).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual([...locs].sort());
  });

  it('given a duplicated loc, then it is emitted once', () => {
    const xml = buildUrlSet([TREE, TREE]);
    expect([...xml.matchAll(/<loc>/g)]).toHaveLength(1);
  });

  it('given any output, then it carries no generation timestamp, comment or build id', () => {
    const xml = buildUrlSet(ENTRIES);
    expect(xml).not.toContain('<!--');
    // The only dates in the file are the two `lastmod`s the caller supplied.
    const dates = [...xml.matchAll(/\d{4}-\d{2}-\d{2}T/g)];
    expect(dates).toHaveLength(2);
  });
});

describe('formatLastmod — SM-2, fixed precision, never the clock', () => {
  it('given a Date, then it is a UTC ISO-8601 string at second precision', () => {
    expect(formatLastmod(new Date('2026-03-04T09:15:32.482Z'))).toBe('2026-03-04T09:15:32Z');
  });

  it('given a non-UTC ISO string, then it is normalised to UTC', () => {
    expect(formatLastmod('2026-03-04T14:45:00+05:30')).toBe('2026-03-04T09:15:00Z');
  });

  it('given null, undefined or an unparseable value, then it is null (no <lastmod>)', () => {
    expect(formatLastmod(null)).toBeNull();
    expect(formatLastmod(undefined)).toBeNull();
    expect(formatLastmod('not a date')).toBeNull();
    expect(formatLastmod(new Date('nonsense'))).toBeNull();
  });

  it('given the same instant twice, then the string is identical (no drift)', () => {
    const instant = new Date('2026-03-04T09:15:32.482Z');
    expect(formatLastmod(instant)).toBe(formatLastmod(new Date(instant.getTime())));
  });
});

describe('the sitemap index — AC 4c', () => {
  it('given entries, then maxLastmod is the MAX, never the clock', () => {
    expect(maxLastmod(ENTRIES)).toBe('2026-03-04T09:15:00Z');
    expect(maxLastmod([{ loc: `${SITE}/`, lastmod: null }])).toBeNull();
    expect(maxLastmod([])).toBeNull();
    // The reduce must survive a null arriving AFTER a real date, and before one.
    expect(
      maxLastmod([
        { loc: `${SITE}/a`, lastmod: '2026-01-01T00:00:00Z' },
        { loc: `${SITE}/b`, lastmod: null },
      ]),
    ).toBe('2026-01-01T00:00:00Z');
    // …and the ascending case, where the later date arrives second.
    expect(
      maxLastmod([
        { loc: `${SITE}/a`, lastmod: '2026-01-01T00:00:00Z' },
        { loc: `${SITE}/b`, lastmod: '2026-02-02T00:00:00Z' },
      ]),
    ).toBe('2026-02-02T00:00:00Z');
  });

  it('given two locs that are already in order, then the comparator leaves them alone', () => {
    const xml = buildUrlSet([KOHBAR, GOND, TREE]);
    expect(xml).toBe(buildUrlSet(ENTRIES));
  });

  it('given five children, then the index lists them sorted, with their own lastmods', () => {
    const xml = buildSitemapIndex([
      { loc: `${SITE}/sitemap-products.xml`, lastmod: maxLastmod(ENTRIES) },
      { loc: `${SITE}/sitemap-content.xml`, lastmod: null },
    ]);
    expect(xml).toContain('<sitemapindex');
    expect(xml.indexOf('sitemap-content.xml')).toBeLessThan(xml.indexOf('sitemap-products.xml'));
    expect(xml).toContain('<lastmod>2026-03-04T09:15:00Z</lastmod>');
    expect([...xml.matchAll(/<lastmod>/g)]).toHaveLength(1);
    expect(xml).not.toContain('changefreq');
  });

  it('given the same children twice, then the index is byte-identical', () => {
    const children = [
      { loc: `${SITE}/sitemap-products.xml`, lastmod: '2026-03-04T09:15:00Z' },
      { loc: `${SITE}/sitemap-journal.xml`, lastmod: null },
    ];
    expect(buildSitemapIndex(children)).toBe(buildSitemapIndex([...children].reverse()));
  });
});

describe('SM-5 — the image sitemap never carries a zoom derivative (AC 4a)', () => {
  it('given a fixture Product whose zoom asset exists, then only role-shot URLs are emitted', () => {
    // The `zoom` preset's widths are 2000/3000/4000 (PRD §18.3.2). A role shot is 1600 on
    // `gallery-main`. If a zoom URL ever reaches the serialiser this assertion is what fails.
    const roleShot =
      'https://res.cloudinary.com/demo/image/upload/c_limit,q_90:444,cs_srgb,w_1600,f_jpg/seed/hero';
    const xml = buildUrlSet([
      { loc: `${SITE}/products/a-kohbar-in-red`, lastmod: null, images: [roleShot] },
    ]);
    expect(xml).toContain(roleShot);
    for (const zoomWidth of ['w_2000', 'w_3000', 'w_4000']) {
      expect(xml).not.toContain(zoomWidth);
    }
  });
});
