import {
  FACET_VALUE_CAP,
  FACET_VALUE_REGISTER,
  priceBandsFor,
  isPassThroughParam,
  parseFacets,
  priceMajorToMinor,
} from '@repo/core';
import type { DropReason } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 7A §2.2 / AC 4–7 — the closed param register and the URL canonicaliser
 * (PRD §6.4.8, §17.2.2 CN-3, FLOW-02 A4/A5).
 */

const codes = (dropped: readonly DropReason[]): string[] => dropped.map((d) => d.code);

describe('parseFacets — canonicalisation is exact (AC 4)', () => {
  it('given params and values out of order, when parsed, then both are sorted alphabetically', () => {
    const { canonicalQuery } = parseFacets(
      '?size-class=small&colour-family=indigo,ivory&material=silk,canvas',
    );
    expect(canonicalQuery).toBe('colour-family=indigo,ivory&material=canvas,silk&size-class=small');
  });

  it('given an unknown param and an unknown value, when parsed, then both are dropped and named', () => {
    const result = parseFacets('?nonsense=1&material=unobtanium&colour-family=ochre');
    expect(result.canonicalQuery).toBe('colour-family=ochre');
    expect(result.dropped).toContainEqual({ param: 'nonsense', value: '1', code: 'UNKNOWN_PARAM' });
    expect(result.dropped).toContainEqual({
      param: 'material',
      value: 'unobtanium',
      code: 'UNKNOWN_VALUE',
    });
  });

  it('given a value repeated within a param (comma and repeat-param forms), when parsed, then it is deduplicated', () => {
    const result = parseFacets('?material=silk,silk&material=silk');
    expect(result.canonicalQuery).toBe('material=silk');
    expect(result.facets.values.material).toEqual(['silk']);
  });

  it('given ?page=1 and ?sort=featured, when parsed, then neither is emitted', () => {
    const result = parseFacets('?material=silk&page=1&sort=featured');
    expect(result.canonicalQuery).toBe('material=silk');
    expect(result.page).toBe(1);
    expect(result.sort).toBe('featured');
  });

  it('given ?page=2 and ?sort=newest, when parsed, then both survive at their alphabetical slots', () => {
    const result = parseFacets('?sort=newest&material=silk&page=2');
    expect(result.canonicalQuery).toBe('material=silk&page=2&sort=newest');
    expect(result.page).toBe(2);
    expect(result.sort).toBe('newest');
  });

  it('given ?currency=, when parsed, then it is always stripped (§17.2.1 — never a URL)', () => {
    const result = parseFacets('?currency=USD&material=silk');
    expect(result.canonicalQuery).toBe('material=silk');
    expect(result.dropped).toContainEqual({
      param: 'currency',
      value: 'USD',
      code: 'UNKNOWN_PARAM',
    });
  });

  it('given pass-throughs, when parsed, then they trail the sorted params, unchanged, outside the cap and dropped', () => {
    const result = parseFacets(
      '?utm_source=news&material=silk&gclid=abc123&colour-family=ochre&ref=insta',
    );
    expect(result.canonicalQuery).toBe(
      'colour-family=ochre&material=silk&utm_source=news&gclid=abc123&ref=insta',
    );
    expect(result.dropped).toEqual([]);
  });

  it('given the §7.5 hand-typed URL, when parsed, then the junk is gone and utm_source trails', () => {
    const result = parseFacets(
      '?size-class=large&colour-family=ochre&nonsense=1&material=unobtanium&utm_source=news',
    );
    expect(result.canonicalQuery).toBe('colour-family=ochre&size-class=large&utm_source=news');
    expect(codes(result.dropped).sort()).toEqual(['UNKNOWN_PARAM', 'UNKNOWN_VALUE']);
  });

  it('given the same URL twice, when parsed, then the output is identical — a pure function', () => {
    const url = '?room=study&material=silk,ink&utm_campaign=x&price-min=100';
    expect(parseFacets(url)).toEqual(parseFacets(url));
  });

  it('given an App-Router searchParams record, when parsed, then arrays and strings both work', () => {
    const result = parseFacets({ material: ['silk', 'canvas'], 'size-class': 'small' });
    expect(result.canonicalQuery).toBe('material=canvas,silk&size-class=small');
  });
});

describe('parseFacets — the 8-value cap picks a specific 8 (AC 5, FLOW-02 A5)', () => {
  it('given 20 values, when parsed, then exactly the first 8 in canonical order survive and the rest set dropped', () => {
    // Canonical (alphabetical) walk: colour-family's 10 values first, then material's.
    const result = parseFacets(
      '?material=silk,canvas,ink,handmade-paper,natural-pigment,poster-colour,cotton-cloth,acrylic-paint,archival-print-paper' +
        '&colour-family=ivory,ochre,terracotta,vermilion,indigo,forest-green,mustard,charcoal,monochrome,multicolour&room=study',
    );
    // colour-family sorted: charcoal, forest-green, indigo, ivory, monochrome, multicolour,
    // mustard, ochre, terracotta, vermilion — the first 8 ARE the whole cap.
    expect(result.facets.values['colour-family']).toEqual([
      'charcoal',
      'forest-green',
      'indigo',
      'ivory',
      'monochrome',
      'multicolour',
      'mustard',
      'ochre',
    ]);
    expect(result.facets.values.material).toBeUndefined();
    expect(result.facets.values.room).toBeUndefined();
    expect(result.canonicalQuery).toBe(
      'colour-family=charcoal,forest-green,indigo,ivory,monochrome,multicolour,mustard,ochre',
    );
    const capped = result.dropped.filter((d) => d.code === 'FACET_CAP_EXCEEDED');
    expect(capped).toHaveLength(2 + 9 + 1); // colour-family's last 2, material's 9, room's 1
    expect(FACET_VALUE_CAP).toBe(8);
  });
});

describe('parseFacets — the cap counts price bounds too (AC 5, FLOW-02 A5)', () => {
  it('given 8 facet values ahead of the range alphabetically, when parsed, then the price bounds fall to the cap and are dropped', () => {
    // Canonical walk: colour-family's 8 values fill the cap before `price-max`/`price-min`.
    const result = parseFacets(
      '?colour-family=ivory,ochre,terracotta,vermilion,indigo,forest-green,mustard,charcoal' +
        '&price-min=100&price-max=500',
    );
    expect(result.facets.priceMinMinor).toBeNull();
    expect(result.facets.priceMaxMinor).toBeNull();
    expect(result.canonicalQuery).toBe(
      'colour-family=charcoal,forest-green,indigo,ivory,mustard,ochre,terracotta,vermilion',
    );
    expect(result.dropped).toContainEqual({
      param: 'price-min',
      value: '100',
      code: 'FACET_CAP_EXCEEDED',
    });
    expect(result.dropped).toContainEqual({
      param: 'price-max',
      value: '500',
      code: 'FACET_CAP_EXCEEDED',
    });
  });
});

describe('parseFacets — malformed page values (AC 4/7)', () => {
  it('given ?page=0, ?page=abc and ?page=2.5, when parsed, then each is dropped and page stays 1', () => {
    for (const bad of ['0', 'abc', '2.5', '-3']) {
      const result = parseFacets(`?page=${bad}&material=silk`);
      expect(result.page).toBe(1);
      expect(result.canonicalQuery).toBe('material=silk');
      expect(result.dropped).toContainEqual({
        param: 'page',
        value: bad,
        code: 'MALFORMED_VALUE',
      });
    }
  });
});

describe('parseFacets — price params (AC 6)', () => {
  it('given valid major-unit integers, when parsed, then minor = major * 100n and the URL keeps major units', () => {
    const result = parseFacets('?price-min=1500&price-max=3000');
    expect(result.facets.priceMinMinor).toBe(150_000n);
    expect(result.facets.priceMaxMinor).toBe(300_000n);
    expect(result.canonicalQuery).toBe('price-max=3000&price-min=1500');
    expect(priceMajorToMinor(1500)).toBe(150_000n);
  });

  it('given a float, a negative, NaN and a 10-digit number, when parsed, then each is a dropped value, never a throw', () => {
    const result = parseFacets('?price-min=12.5&price-max=-3');
    expect(result.facets.priceMinMinor).toBeNull();
    expect(result.facets.priceMaxMinor).toBeNull();
    expect(codes(result.dropped)).toEqual(['MALFORMED_VALUE', 'MALFORMED_VALUE']);

    expect(codes(parseFacets('?price-min=abc').dropped)).toEqual(['MALFORMED_VALUE']);
    expect(codes(parseFacets('?price-max=1234567890').dropped)).toEqual(['MALFORMED_VALUE']);
  });

  it('given price-min > price-max, when parsed, then BOTH are dropped', () => {
    const result = parseFacets('?price-min=5000&price-max=100');
    expect(result.facets.priceMinMinor).toBeNull();
    expect(result.facets.priceMaxMinor).toBeNull();
    expect(codes(result.dropped)).toEqual(['PRICE_RANGE_INVERTED', 'PRICE_RANGE_INVERTED']);
    expect(result.canonicalQuery).toBe('');
  });

  it('given a valid price-min, when a price-band is also present, then the band is overridden and leaves the canonical query', () => {
    const result = parseFacets('?price-band=under-3000,3000-7500&price-min=2000');
    expect(result.facets.values['price-band']).toBeUndefined();
    expect(result.facets.priceMinMinor).toBe(200_000n);
    expect(result.canonicalQuery).toBe('price-min=2000');
    expect(result.dropped).toContainEqual({
      param: 'price-band',
      value: 'under-3000',
      code: 'PRICE_BAND_OVERRIDDEN',
    });
    expect(result.dropped).toContainEqual({
      param: 'price-band',
      value: '3000-7500',
      code: 'PRICE_BAND_OVERRIDDEN',
    });
  });

  it('given price-band alone (multi-select, resolution (g)), when parsed, then the values sort within the param', () => {
    const result = parseFacets('?price-band=under-3000,3000-7500');
    expect(result.canonicalQuery).toBe('price-band=3000-7500,under-3000');
  });

  it('given no minor units may appear in a URL, when any query is canonicalised, then only the major-unit integers are emitted', () => {
    const { canonicalQuery } = parseFacets('?price-min=84');
    expect(canonicalQuery).toBe('price-min=84');
    expect(canonicalQuery).not.toContain('8400');
  });
});

describe('parseFacets — sort values (resolution (d))', () => {
  it('given ?sort=relevance and ?sort=curated, when parsed, then both are dropped and fall back to featured', () => {
    for (const key of ['relevance', 'curated', 'best-selling']) {
      const result = parseFacets(`?sort=${key}&material=silk`);
      expect(result.sort).toBe('featured');
      expect(result.dropped).toContainEqual({ param: 'sort', value: key, code: 'UNKNOWN_VALUE' });
      expect(result.canonicalQuery).toBe('material=silk');
    }
  });

  it('given each of the five closed keys, when parsed, then it is accepted', () => {
    for (const key of ['featured', 'newest', 'price-asc', 'price-desc', 'availability']) {
      expect(parseFacets(`?sort=${key}`).sort).toBe(key);
    }
  });
});

describe('parseFacets is total (AC 7) — the forged-input fuzz table never throws', () => {
  const fuzz: { readonly name: string; readonly input: Parameters<typeof parseFacets>[0] }[] = [
    { name: 'array-shaped param name', input: '?page[]=1' },
    { name: '5 KB value', input: `?material=${'x'.repeat(5_120)}` },
    {
      name: '200 repeated params',
      input: Array.from({ length: 200 }, (_, i) => `p${i}=1`).join('&'),
    },
    { name: '200 repeats of one param', input: `?${'material=canvas&'.repeat(200)}` },
    { name: 'a %00 NUL escape', input: '?material=%00&%00=x' },
    { name: 'malformed percent-encoding', input: '?material=%zz%' },
    { name: 'a SQL fragment', input: '?material=\';DROP TABLE "Product";--' },
    { name: 'record with null value', input: { material: null } },
    { name: 'record with number value', input: { material: 42 } },
    { name: 'record with nested object', input: { material: { a: 1 } } },
    {
      name: 'record with non-string array elements',
      input: { material: [1, null, 'silk'] },
    },
    {
      name: 'a forged entries() that throws mid-iteration',
      input: {
        entries: () => {
          throw new Error('hostile');
        },
      },
    },
    { name: 'the empty string', input: '' },
    { name: 'a lone question mark', input: '?' },
    { name: 'keys with no values', input: '?material&room=&=x&&' },
  ];

  it.each(fuzz)(
    'given $name, when parsed, then it returns a result and never throws',
    ({ input }) => {
      const result = parseFacets(input);
      expect(result).toHaveProperty('canonicalQuery');
      expect(result).toHaveProperty('facets');
      expect(Array.isArray(result.dropped)).toBe(true);
    },
  );

  it('given the valid-with-junk mix, when parsed, then the valid values still apply (FLOW-02 A4)', () => {
    const result = parseFacets({ material: [1, null, 'silk'] });
    expect(result.facets.values.material).toEqual(['silk']);
  });
});

describe('the closed register itself', () => {
  it('given the register, when its params are listed, then they are exactly the twelve of phase 7A §2.2', () => {
    expect(Object.keys(FACET_VALUE_REGISTER).sort()).toEqual([
      'availability',
      'care',
      'colour-family',
      'gifting',
      'material',
      'occasion',
      'orientation',
      'price-band',
      'room',
      'size-class',
      'technique',
      'under-3',
    ]);
  });

  it('given AMENDMENT-02 §3, when the per-type counts are checked, then they match the ratified vocabulary', () => {
    expect(FACET_VALUE_REGISTER.material).toHaveLength(9);
    expect(FACET_VALUE_REGISTER.technique).toHaveLength(8);
    expect(FACET_VALUE_REGISTER['colour-family']).toHaveLength(10);
    expect(FACET_VALUE_REGISTER.room).toHaveLength(7);
    expect(FACET_VALUE_REGISTER.occasion).toHaveLength(7);
    expect(FACET_VALUE_REGISTER['size-class']).toHaveLength(5);
    expect(FACET_VALUE_REGISTER.care).toHaveLength(5);
    expect(FACET_VALUE_REGISTER['price-band']).toEqual([
      'under-3000',
      '3000-7500',
      '7500-15000',
      '15000-30000',
      '30000-60000',
      'above-60000',
      'usd-under-250',
      'usd-250-500',
      'usd-500-1000',
      'usd-1000-2500',
      'usd-above-2500',
    ]);
    // Each display currency lists only its own bands.
    expect(priceBandsFor('USD')).toEqual([
      'usd-under-250',
      'usd-250-500',
      'usd-500-1000',
      'usd-1000-2500',
      'usd-above-2500',
    ]);
    expect(priceBandsFor('INR')).toHaveLength(6);
    expect(FACET_VALUE_REGISTER.availability).toEqual([
      'one-of-a-kind',
      'limited-stock',
      'made-to-order',
      'pre-order',
      'sold-archived',
    ]);
    expect(FACET_VALUE_REGISTER.gifting).toEqual(['gift-ready']);
    expect(FACET_VALUE_REGISTER.orientation).toEqual(['landscape', 'portrait', 'square']);
    expect(FACET_VALUE_REGISTER['under-3']).toEqual(['true']);
  });

  it('given there is no category param (§6.4.8/§17.2.1 register no such row), when one arrives, then it is unknown', () => {
    expect(codes(parseFacets('?category=gond').dropped)).toEqual(['UNKNOWN_PARAM']);
    expect(codes(parseFacets('?subcategory=gond-narrative').dropped)).toEqual(['UNKNOWN_PARAM']);
  });
});

describe('isPassThroughParam + the canonical fixed point (phase 7D §2.2)', () => {
  it('given the §17.2.1 pass-through register, when asked, then exactly those names pass', () => {
    for (const name of [
      'utm_source',
      'utm_campaign',
      'gclid',
      'fbclid',
      'mc_cid',
      'igshid',
      'ref',
    ]) {
      expect(isPassThroughParam(name), name).toBe(true);
    }
    for (const name of ['material', 'sort', 'page', 'currency', 'utmsource', 'refx', 'nonsense']) {
      expect(isPassThroughParam(name), name).toBe(false);
    }
  });

  it('given ANY input, when its canonicalQuery is re-parsed, then it re-emits byte-for-byte — the 301 can never chain (SEO-02)', () => {
    const inputs = [
      '?size-class=large&colour-family=ochre',
      '?material=silk,canvas&utm_source=news&page=2&sort=price-desc',
      '?utm_source=a+b&gclid=x%20y&ref=a%3Db',
      '?colour-family=ochre&colour-family=indigo&price-min=100&price-max=200',
      '?room=study&occasion=diwali&material=ink,silk&technique=hand-painted&size-class=mini&care=dust-gently&price-min=1&price-max=999',
      '',
    ];
    for (const input of inputs) {
      const once = parseFacets(input).canonicalQuery;
      const twice = parseFacets(once).canonicalQuery;
      expect(twice, input).toBe(once);
      // And the canonical form of a fully-valid query never records a drop, so the
      // destination of a CN-3 301 always renders (no drops ⇒ no second redirect).
      expect(parseFacets(once).dropped, input).toEqual([]);
    }
  });
});
