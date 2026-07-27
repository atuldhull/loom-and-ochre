import {
  ContentBoundaryViolationError,
  mapCollectionEditorial,
  mapHomeModule,
  mapJournalPost,
  mapPage,
} from '@repo/adapter-sanity/mapper';
import { describe, expect, it } from 'vitest';

/**
 * Phase 12B §2.2 / §6 — the Zod + DM-10 boundary.
 *
 * A valid document of each of the four types maps to its port type with `bodyPortableText`
 * intact; a document carrying a commercial key (`priceMinor` / `stock` / `availability`) at
 * any depth is rejected and NEVER mapped (DM-10, rule 12); an unknown Portable Text block
 * type passes through and does not throw (12D narrows by `_type`).
 */

// Fixtures mirror the GROQ projection: `slug` is already flattened to a plain string, and the
// document carries its Sanity system keys (`_id`, `_type`, `_rev`) which must pass untouched.
const validBody = [
  {
    _type: 'block',
    _key: 'a',
    style: 'normal',
    markDefs: [],
    children: [{ _type: 'span', _key: 's1', text: 'The studio began with one loom.', marks: [] }],
  },
  { _type: 'imageBlock', _key: 'b', mediaId: 'folk/hero', altText: 'A Madhubani fish in indigo.' },
  { _type: 'productBlock', _key: 'c', productId: '018f-uuid-1' },
];

const validPage = {
  _id: 'p1',
  _type: 'PAGE',
  _rev: 'rev1',
  slug: 'about',
  title: 'About the studio',
  dek: 'A short standfirst.',
  bodyPortableText: validBody,
  heroMediaId: 'folk/about',
  heroAltText: 'The artist at her desk, mixing pigment.',
  seoTitle: 'About',
  seoDescription: 'Who we are.',
  robots: 'index,follow',
  publishedAt: '2026-01-01T00:00:00Z',
  faqGroups: [
    {
      groupKey: 'shipping',
      questions: [{ questionId: 'q1', question: 'When does it ship?', answer: validBody }],
    },
  ],
  careSections: [{ anchor: 'dust-gently', heading: 'Care', body: 'Dust with a soft brush.' }],
};

const validJournalPost = {
  _id: 'j1',
  _type: 'JOURNAL_POST',
  slug: 'making-gond',
  title: 'Making a Gond painting',
  dek: null,
  bodyPortableText: validBody,
  heroMediaId: 'folk/gond',
  heroAltText: 'A Gond deer rendered in fine dots.',
  publishedAt: '2026-02-01T00:00:00Z',
  seoTitle: null,
  seoDescription: null,
  relatedProductIds: ['018f-uuid-1', '018f-uuid-2'],
};

const validCollectionEditorial = {
  _id: 'c1',
  _type: 'COLLECTION_EDITORIAL',
  collectionId: '018f-collection-1',
  title: 'Festival of colour',
  heroMediaId: 'folk/festival',
  heroAltText: 'A row of pichwai lotuses.',
  intro: 'A short curated intro.',
  moduleOrder: ['m1', 'm2'],
};

const validHomeModule = {
  _id: 'h1',
  _type: 'HOME_MODULE',
  moduleType: 'HERO',
  order: 0,
  isHidden: false,
  heading: 'Handmade folk art',
  bodyPortableText: validBody,
  heroMediaId: 'folk/home-hero',
  heroAltText: 'A large Madhubani tree of life.',
  relatedProductIds: [],
};

describe('the Sanity mapper — valid documents', () => {
  it('given a valid PAGE, when mapped, then bodyPortableText is intact and fields carry over', () => {
    const page = mapPage(validPage);
    expect(page.slug).toBe('about');
    expect(page.title).toBe('About the studio');
    expect(page.bodyPortableText).toHaveLength(3);
    expect(page.bodyPortableText[0]?._type).toBe('block');
    expect(page.faqGroups[0]?.questions[0]?.answer).toHaveLength(3);
    expect(page.careSections[0]?.anchor).toBe('dust-gently');
  });

  it('given a valid JOURNAL_POST, when mapped, then it carries our related product uuids', () => {
    const post = mapJournalPost(validJournalPost);
    expect(post.slug).toBe('making-gond');
    expect(post.bodyPortableText).toHaveLength(3);
    expect(post.relatedProductIds).toEqual(['018f-uuid-1', '018f-uuid-2']);
  });

  it('given a valid COLLECTION_EDITORIAL, when mapped, then it is keyed by our uuid', () => {
    const editorial = mapCollectionEditorial(validCollectionEditorial);
    expect(editorial.collectionId).toBe('018f-collection-1');
    expect(editorial.moduleOrder).toEqual(['m1', 'm2']);
  });

  it('given a valid HOME_MODULE, when mapped, then moduleType and order survive', () => {
    const module = mapHomeModule(validHomeModule);
    expect(module.moduleType).toBe('HERO');
    expect(module.order).toBe(0);
    expect(module.isHidden).toBe(false);
  });

  it('given an absent optional field, when mapped, then it normalises to null, not undefined', () => {
    const pageWithoutDek: Record<string, unknown> = { ...validPage };
    delete pageWithoutDek.dek;
    expect(mapPage(pageWithoutDek).dek).toBeNull();
  });
});

describe('the Sanity mapper — the DM-10 data boundary (rule 12)', () => {
  it('given a top-level priceMinor, when mapped, then it is rejected and never mapped', () => {
    expect(() => mapPage({ ...validPage, priceMinor: 4200 })).toThrow(
      ContentBoundaryViolationError,
    );
  });

  it('given a nested price inside a productBlock, when mapped, then it is still rejected', () => {
    const tainted = {
      ...validPage,
      bodyPortableText: [{ _type: 'productBlock', _key: 'c', productId: 'x', price: 100 }],
    };
    expect(() => mapPage(tainted)).toThrow(ContentBoundaryViolationError);
  });

  it('given a stock key on a journal post, when mapped, then it is rejected', () => {
    expect(() => mapJournalPost({ ...validJournalPost, stock: 3 })).toThrow(
      ContentBoundaryViolationError,
    );
  });

  it('given an availability key, when mapped, then it is rejected', () => {
    expect(() => mapHomeModule({ ...validHomeModule, availability: 'IN_STOCK' })).toThrow(
      ContentBoundaryViolationError,
    );
  });

  it('given the offending paths, then the error names them for the log', () => {
    try {
      mapPage({ ...validPage, priceMinor: 1 });
      throw new Error('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ContentBoundaryViolationError);
      expect((error as ContentBoundaryViolationError).offendingPaths).toContain('$.priceMinor');
    }
  });

  it('given the sequence homonyms order/moduleOrder, then they are NOT rejected', () => {
    // `order` and `moduleOrder` are sequence positions, not the Order entity (the closed
    // homonym exception). They must map cleanly.
    expect(() => mapHomeModule(validHomeModule)).not.toThrow();
    expect(() => mapCollectionEditorial(validCollectionEditorial)).not.toThrow();
  });

  it('given an ORDER/CUSTOMER/AUTH key, then it is rejected like a price key', () => {
    // The DATA guard must ban the same vocabulary as 12A's SCHEMA gate (`scripts/dm-10-gate.ts`
    // BANNED), or the boundary has a hole precisely where 12B exists to close one: the schema
    // gate stops a TYPE defining `orderId`, but only this guard stops a hand-edited DOCUMENT
    // from carrying it. These also keep the `order`/`moduleOrder` exemption meaningful — it is
    // a real exception to a real rule, not dead code.
    for (const key of ['orderId', 'orderNumber', 'customerEmail', 'role', 'permissions']) {
      expect(() => mapPage({ ...validPage, [key]: 'x' })).toThrow(ContentBoundaryViolationError);
    }
  });

  it('given a nested order key, then the reported path names it', () => {
    try {
      mapPage({ ...validPage, meta: { orderId: 'ord_1' } });
      throw new Error('expected a boundary violation');
    } catch (error) {
      expect(error).toBeInstanceOf(ContentBoundaryViolationError);
      expect((error as Error).message).toContain('$.meta.orderId');
    }
  });
});

describe('the Sanity mapper — unknown Portable Text blocks', () => {
  it('given an unknown block type, when mapped, then it passes through and does not throw', () => {
    const withUnknownBlock = {
      ...validPage,
      bodyPortableText: [
        ...validBody,
        { _type: 'someFutureBlock', _key: 'z', payload: { note: 'not yet a known block' } },
      ],
    };
    const page = mapPage(withUnknownBlock);
    expect(page.bodyPortableText).toHaveLength(4);
    expect(page.bodyPortableText[3]?._type).toBe('someFutureBlock');
  });
});
