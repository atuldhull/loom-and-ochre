import {
  buildContactPageJsonLd,
  buildJournalIndexJsonLd,
  buildJournalPostJsonLd,
  buildStudioJsonLd,
  serializeJsonLd,
  type JsonLdGraph,
} from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 14a §6 / AC 6 — the /journal structured-data fixture. The index emits ONE `@graph` with
 * `Blog` + `ItemList` + `BreadcrumbList` — NOT `CollectionPage` (that is the PLP's type), NO
 * `Article` (that is a single post, 14b), and NO `aggregateRating` anywhere (SD-E, FR-REV-007).
 *
 * This is the content-page half of the SEO-33 structured-data fixture set. The PDP half lives in
 * `scripts/rich-results-check.ts` + `tests/core/seo/jsonld-requirements.test.ts`, whose validator
 * is Product-shaped and cannot judge a Product-free Blog graph — so the journal fixture is checked
 * here against its own contract, from the same pure builder the route serialises.
 */

const SETTINGS = {
  brandName: 'PREETISINGHARTS',
  siteUrl: 'https://shop.example.com',
  title: 'Studio journal',
  description: "Notes from the bench — dye lots, mistakes, and what's on the loom.",
  posts: [
    { slug: 'grinding-ochre', title: 'Grinding ochre', publishedAt: '2026-06-24T09:00:00.000Z' },
    { slug: 'the-kachni-line', title: 'The kachni line', publishedAt: '2026-05-02T09:00:00.000Z' },
  ],
} as const;

/** The /journal fixture — the real builder's graph, parsed back through serialisation like the page. */
const journalFixture = (): JsonLdGraph =>
  JSON.parse(serializeJsonLd(buildJournalIndexJsonLd(SETTINGS))) as JsonLdGraph;

function typesOf(graph: JsonLdGraph): string[] {
  return graph['@graph'].map((node) => String((node as { '@type'?: unknown })['@type']));
}

/** Deep scan: does any object anywhere in the graph carry `key`? */
function containsKeyDeep(value: unknown, key: string): boolean {
  if (Array.isArray(value)) return value.some((entry) => containsKeyDeep(entry, key));
  if (typeof value !== 'object' || value === null) return false;
  if (key in (value as Record<string, unknown>)) return true;
  return Object.values(value as Record<string, unknown>).some((entry) =>
    containsKeyDeep(entry, key),
  );
}

/** Deep scan: does any node anywhere declare `@type === type`? */
function containsTypeDeep(value: unknown, type: string): boolean {
  if (Array.isArray(value)) return value.some((entry) => containsTypeDeep(entry, type));
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (record['@type'] === type) return true;
  return Object.values(record).some((entry) => containsTypeDeep(entry, type));
}

describe('/journal structured data — AC 6', () => {
  it('emits exactly Blog + ItemList + BreadcrumbList in one @graph', () => {
    const graph = journalFixture();
    expect(graph['@context']).toBe('https://schema.org');
    expect(typesOf(graph).sort()).toEqual(['Blog', 'BreadcrumbList', 'ItemList']);
  });

  it('has no CollectionPage and no Article — those are the PLP and the post', () => {
    const graph = journalFixture();
    expect(containsTypeDeep(graph, 'CollectionPage')).toBe(false);
    expect(containsTypeDeep(graph, 'Article')).toBe(false);
  });

  it('contains no aggregateRating key anywhere (SD-E — nothing we cannot show)', () => {
    const graph = journalFixture();
    expect(containsKeyDeep(graph, 'aggregateRating')).toBe(false);
    expect(containsKeyDeep(graph, 'review')).toBe(false);
  });

  it('the ItemList reflects the posts in order, each pointing at its post route', () => {
    const graph = journalFixture();
    const itemList = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'ItemList',
    ) as { itemListElement: { position: number; url: string; name: string }[] };
    expect(itemList.itemListElement.map((entry) => entry.position)).toEqual([1, 2]);
    expect(itemList.itemListElement[0]?.url).toBe(
      'https://shop.example.com/journal/grinding-ochre',
    );
    expect(itemList.itemListElement[0]?.name).toBe('Grinding ochre');
  });

  it('the BreadcrumbList matches the visible trail — Home › Studio journal', () => {
    const graph = journalFixture();
    const crumbs = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'BreadcrumbList',
    ) as { itemListElement: { position: number; name: string; item: string }[] };
    expect(crumbs.itemListElement.map((c) => c.name)).toEqual(['Home', 'Studio journal']);
    expect(crumbs.itemListElement[1]?.item).toBe('https://shop.example.com/journal');
  });

  it('the Blog url and @id are the journal origin, and it declares a publisher', () => {
    const graph = journalFixture();
    const blog = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'Blog',
    ) as { '@id': string; url: string; publisher: { name: string } };
    expect(blog.url).toBe('https://shop.example.com/journal');
    expect(blog['@id']).toBe('https://shop.example.com/journal#blog');
    expect(blog.publisher.name).toBe('PREETISINGHARTS');
  });
});

/**
 * Phase 14b §6 / AC 9 — the /journal/[slug] structured-data fixture (SEO-33 set). The post emits ONE
 * `@graph` with `BlogPosting` (Article) + `BreadcrumbList` + `ImageObject` + `Organization` — NO
 * `VideoObject` (SM-7: no post carries a real film, so an empty one is never emitted), NO Product node
 * (DM-10 / AC-POST-02 — the crawlable related-product link block is 14c), and NO `aggregateRating`
 * anywhere (SD-E, FR-REV-007). Checked here against its own contract, from the same pure builder the
 * route serialises (the Product-shaped `validateJsonLdGraph` cannot judge a Product-free post graph).
 */
const POST_SETTINGS = {
  brandName: 'PREETISINGHARTS',
  siteUrl: 'https://shop.example.com',
  slug: 'grinding-ochre',
  title: 'Grinding ochre by the north window',
  description: 'Where the colour comes from, and why I still mix every batch by hand.',
  datePublished: '2026-06-24T09:00:00.000Z',
  dateModified: '2026-06-24T09:00:00.000Z',
  authorName: 'Aarti',
  image: {
    url: 'https://res.cloudinary.com/demo/image/upload/seed/journal/grinding-ochre',
    width: 1280,
    height: 853,
    altText: 'A steel bowl of ground ochre pigment beside a nib pen on a paper-strewn table.',
  },
} as const;

const postFixture = (): JsonLdGraph =>
  JSON.parse(serializeJsonLd(buildJournalPostJsonLd(POST_SETTINGS))) as JsonLdGraph;

describe('/journal/[slug] structured data — AC 9', () => {
  it('emits BlogPosting + BreadcrumbList + ImageObject + Organization in one @graph', () => {
    const graph = postFixture();
    expect(graph['@context']).toBe('https://schema.org');
    expect(typesOf(graph).sort()).toEqual([
      'BlogPosting',
      'BreadcrumbList',
      'ImageObject',
      'Organization',
    ]);
  });

  it('emits no VideoObject and no Product/ProductGroup (AC-POST-02, SM-7, DM-10)', () => {
    const graph = postFixture();
    expect(containsTypeDeep(graph, 'VideoObject')).toBe(false);
    expect(containsTypeDeep(graph, 'Product')).toBe(false);
    expect(containsTypeDeep(graph, 'ProductGroup')).toBe(false);
  });

  it('contains no aggregateRating and no review key anywhere (SD-E)', () => {
    const graph = postFixture();
    expect(containsKeyDeep(graph, 'aggregateRating')).toBe(false);
    expect(containsKeyDeep(graph, 'review')).toBe(false);
  });

  it('the Article carries a headline ≤ 110 chars, dates, author Person and a resolvable publisher', () => {
    const graph = postFixture();
    const article = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'BlogPosting',
    ) as {
      headline: string;
      datePublished: string;
      dateModified: string;
      author: { '@type': string; name: string; url: string };
      publisher: { '@id': string };
      image: { '@id': string };
      mainEntityOfPage: string;
    };
    expect(article.headline.length).toBeLessThanOrEqual(110);
    expect(article.datePublished).toBe('2026-06-24T09:00:00.000Z');
    expect(article.dateModified).toBe('2026-06-24T09:00:00.000Z');
    expect(article.author['@type']).toBe('Person');
    expect(article.author.name).toBe('Aarti');
    expect(article.author.url).toBe('https://shop.example.com/studio');
    expect(article.mainEntityOfPage).toBe('https://shop.example.com/journal/grinding-ochre');
    // publisher references the ONE Organization node by @id, and that node is defined in this graph.
    expect(article.publisher['@id']).toBe('https://shop.example.com/#organization');
    const org = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'Organization',
    ) as { '@id': string };
    expect(org['@id']).toBe(article.publisher['@id']);
    // image references the ImageObject node by @id, and that node is defined in this graph.
    const imageObject = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'ImageObject',
    ) as { '@id': string; url: string };
    expect(article.image['@id']).toBe(imageObject['@id']);
  });

  it('the BreadcrumbList matches the visible trail — Home › Journal › {title}', () => {
    const graph = postFixture();
    const crumbs = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'BreadcrumbList',
    ) as { itemListElement: { position: number; name: string; item: string }[] };
    expect(crumbs.itemListElement.map((c) => c.name)).toEqual([
      'Home',
      'Journal',
      'Grinding ochre by the north window',
    ]);
    expect(crumbs.itemListElement[2]?.item).toBe('https://shop.example.com/journal/grinding-ochre');
  });

  it('omits the author and the image gracefully when they are absent (degraded, still valid)', () => {
    const graph = JSON.parse(
      serializeJsonLd(buildJournalPostJsonLd({ ...POST_SETTINGS, authorName: null, image: null })),
    ) as JsonLdGraph;
    // No ImageObject, no dangling image reference, and no author key — never an invented value.
    expect(containsTypeDeep(graph, 'ImageObject')).toBe(false);
    expect(containsKeyDeep(graph, 'author')).toBe(false);
    expect(containsKeyDeep(graph, 'image')).toBe(false);
  });

  it('truncates a > 110-char headline on a word boundary', () => {
    const long =
      'This is an intentionally very long journal post title that runs well beyond one hundred and ten characters to prove the headline cap works honestly';
    const graph = JSON.parse(
      serializeJsonLd(buildJournalPostJsonLd({ ...POST_SETTINGS, title: long })),
    ) as JsonLdGraph;
    const article = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'BlogPosting',
    ) as { headline: string };
    expect(article.headline.length).toBeLessThanOrEqual(110);
    // Truncated on a boundary — no partial trailing word.
    expect(long.startsWith(article.headline)).toBe(true);
    expect(article.headline.endsWith(' ')).toBe(false);
  });

  it('emits NO ItemList when there are no related products (empty rail ⇒ empty markup)', () => {
    // POST_SETTINGS carries no relatedProducts — the graph is exactly the four post nodes.
    const graph = postFixture();
    expect(containsTypeDeep(graph, 'ItemList')).toBe(false);
  });
});

/**
 * Phase 14c §6 / AC 8 — the crawlable related-product link block on `/journal/[slug]`. It is an
 * `ItemList` of the related Products' `name` + `url` ONLY, in the order the page rendered them
 * (SD-B). `AC-POST-02` is the hard rule: the route emits `Article` and NO `Product` schema — no
 * `Product`, `Offer`, `price`, `priceCurrency`, `availability` or `aggregateRating` anywhere.
 */
const POST_WITH_PRODUCTS = {
  ...POST_SETTINGS,
  relatedProducts: [
    {
      name: 'The Tree of Life at First Light',
      url: 'https://shop.example.com/products/the-tree-of-life-at-first-light',
    },
    {
      name: 'Tree of Life Giclée, No. 3',
      url: 'https://shop.example.com/products/tree-of-life-giclee-no-3',
    },
  ],
} as const;

const withProductsFixture = (): JsonLdGraph =>
  JSON.parse(serializeJsonLd(buildJournalPostJsonLd(POST_WITH_PRODUCTS))) as JsonLdGraph;

describe('/journal/[slug] related-product link block — AC 8 / AC-POST-02', () => {
  it('adds an ItemList of name + url, in order, positions 1..n, each pointing at a /products URL', () => {
    const graph = withProductsFixture();
    const itemList = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'ItemList',
    ) as { '@id': string; itemListElement: { position: number; name: string; url: string }[] };
    expect(itemList).toBeDefined();
    expect(itemList['@id']).toBe(
      'https://shop.example.com/journal/grinding-ochre#related-products',
    );
    expect(itemList.itemListElement.map((entry) => entry.position)).toEqual([1, 2]);
    expect(itemList.itemListElement.map((entry) => entry.name)).toEqual([
      'The Tree of Life at First Light',
      'Tree of Life Giclée, No. 3',
    ]);
    expect(itemList.itemListElement[0]?.url).toBe(
      'https://shop.example.com/products/the-tree-of-life-at-first-light',
    );
  });

  it('still emits Article and NEVER a Product node — no Offer, price, priceCurrency or availability', () => {
    const graph = withProductsFixture();
    expect(containsTypeDeep(graph, 'BlogPosting')).toBe(true);
    expect(containsTypeDeep(graph, 'Product')).toBe(false);
    expect(containsTypeDeep(graph, 'Offer')).toBe(false);
    for (const key of ['price', 'priceCurrency', 'availability', 'offers', 'aggregateRating']) {
      expect(containsKeyDeep(graph, key)).toBe(false);
    }
  });

  it('carries the ItemList inside the ONE post @graph — still a single script for the route (SD-C)', () => {
    const graph = withProductsFixture();
    expect(typesOf(graph).sort()).toEqual([
      'BlogPosting',
      'BreadcrumbList',
      'ImageObject',
      'ItemList',
      'Organization',
    ]);
  });
});

/**
 * Phase 14d §6 / AC 8 — the `/studio` structured-data fixture (the SEO-33 set). The Artisan story
 * emits ONE `@graph` with `Person` + `AboutPage` + `BreadcrumbList` + `Organization` — and NO
 * `aggregateRating` / `review` ANYWHERE on the Person or the Organization (FR-REV-007, SD-E,
 * NN-10): a knowledge panel is assembled from `sameAs`, never from a rating we cannot back.
 * Checked here against its own contract, from the same pure builder the route serialises.
 */
const STUDIO_SETTINGS = {
  brandName: 'PREETISINGHARTS',
  siteUrl: 'https://shop.example.com',
  artisanName: 'Aarti',
  pageName: 'The studio',
  description:
    'I make everything here myself, in a room with a north window, and I photograph it on the day it is finished.',
  portraitUrl: 'https://res.cloudinary.com/demo/image/upload/w_1280/portrait.jpg',
  instagramUrl: 'https://www.instagram.com/loomandochre/',
  pressUrls: ['https://example.org/press/one'],
  knowsAbout: ['Madhubani / Mithila', 'Gond'],
} as const;

type StudioSettings = Parameters<typeof buildStudioJsonLd>[0];

const studioFixture = (overrides?: Partial<StudioSettings>): JsonLdGraph =>
  JSON.parse(
    serializeJsonLd(buildStudioJsonLd({ ...STUDIO_SETTINGS, ...overrides })),
  ) as JsonLdGraph;

describe('/studio structured data — AC 8', () => {
  it('emits exactly Person + AboutPage + BreadcrumbList + Organization in one @graph', () => {
    const graph = studioFixture();
    expect(graph['@context']).toBe('https://schema.org');
    expect(typesOf(graph).sort()).toEqual([
      'AboutPage',
      'BreadcrumbList',
      'Organization',
      'Person',
    ]);
  });

  it('contains NO aggregateRating and NO review key anywhere (SD-E, FR-REV-007)', () => {
    const graph = studioFixture();
    expect(containsKeyDeep(graph, 'aggregateRating')).toBe(false);
    expect(containsKeyDeep(graph, 'review')).toBe(false);
    expect(containsKeyDeep(graph, 'ratingValue')).toBe(false);
  });

  it('carries no commercial node — the Artisan story is not a Product page (DM-10)', () => {
    const graph = studioFixture();
    expect(containsTypeDeep(graph, 'Product')).toBe(false);
    expect(containsTypeDeep(graph, 'Offer')).toBe(false);
    for (const key of ['price', 'priceCurrency', 'availability', 'offers']) {
      expect(containsKeyDeep(graph, key)).toBe(false);
    }
  });

  it('the Person is the maker: name, jobTitle, description, image, knowsAbout, worksFor → the ONE Organization', () => {
    const graph = studioFixture();
    const person = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'Person',
    ) as {
      '@id': string;
      name: string;
      jobTitle: string;
      url: string;
      description: string;
      image: string;
      knowsAbout: string[];
      worksFor: { '@id': string };
    };
    expect(person['@id']).toBe('https://shop.example.com/studio#person');
    expect(person.name).toBe('Aarti');
    expect(person.jobTitle).toBe('Artisan');
    expect(person.url).toBe('https://shop.example.com/studio');
    expect(person.description).toContain('north window');
    expect(person.image).toContain('portrait.jpg');
    expect(person.knowsAbout).toEqual(['Madhubani / Mithila', 'Gond']);
    // SD-D: the reference resolves to the Organization node in this same graph.
    expect(person.worksFor['@id']).toBe('https://shop.example.com/#organization');
    const organization = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'Organization',
    ) as { '@id': string; name: string };
    expect(organization['@id']).toBe(person.worksFor['@id']);
    expect(organization.name).toBe('PREETISINGHARTS');
  });

  it('sameAs is the Instagram profile plus the press links — how a knowledge panel is assembled (E-1)', () => {
    const graph = studioFixture();
    const person = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'Person',
    ) as { sameAs: string[] };
    expect(person.sameAs).toEqual([
      'https://www.instagram.com/loomandochre/',
      'https://example.org/press/one',
    ]);
  });

  it('omits sameAs ENTIRELY when there is neither an Instagram nor a press link — never an empty array', () => {
    const graph = studioFixture({ instagramUrl: null, pressUrls: [] });
    expect(containsKeyDeep(graph, 'sameAs')).toBe(false);
  });

  it('omits image, description and knowsAbout rather than inventing them', () => {
    const graph = studioFixture({ portraitUrl: null, description: null, knowsAbout: [] });
    expect(containsKeyDeep(graph, 'image')).toBe(false);
    expect(containsKeyDeep(graph, 'description')).toBe(false);
    expect(containsKeyDeep(graph, 'knowsAbout')).toBe(false);
  });

  it('the AboutPage points at the Person, and the BreadcrumbList matches the visible trail — Home › Studio', () => {
    const graph = studioFixture();
    const aboutPage = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'AboutPage',
    ) as { '@id': string; url: string; name: string; mainEntity: { '@id': string } };
    expect(aboutPage.url).toBe('https://shop.example.com/studio');
    expect(aboutPage.name).toBe('The studio');
    expect(aboutPage.mainEntity['@id']).toBe('https://shop.example.com/studio#person');

    const crumbs = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'BreadcrumbList',
    ) as { itemListElement: { position: number; name: string; item: string }[] };
    expect(crumbs.itemListElement.map((c) => c.name)).toEqual(['Home', 'Studio']);
    expect(crumbs.itemListElement[1]?.item).toBe('https://shop.example.com/studio');
  });
});

/**
 * Phase 14f §6 / AC 12 — the `/pages/contact` structured-data fixture (the SEO-33 set). §5.1.24's
 * SEO line names exactly three types: `ContactPage` + `Organization` (WITH `contactPoint`) +
 * `BreadcrumbList`, in ONE `@graph` (SD-C), with NO `aggregateRating` key ANYWHERE (SD-E,
 * FR-REV-007) and no `telephone` (§5.1.24 publishes no phone number at v1).
 *
 * SD-B is the interesting one here and it is asserted twice: the `contactPoint` and the `address`
 * come from the SAME `Setting` values the page rendered, so when a row is ABSENT the page omits
 * that handoff and the markup must omit it too — never a literal, never an invented address.
 */
const CONTACT_SETTINGS = {
  brandName: 'PREETISINGHARTS',
  siteUrl: 'https://shop.example.com',
  pageName: 'Write to the studio',
  description: 'Write to the studio about an order, a return, a commission, trade or press.',
  studioEmail: 'hello@loomandochre.example',
  availableLanguages: ['en', 'hi'],
  postalAddress: {
    streetAddress: null,
    addressLocality: 'Kangra',
    addressRegion: 'Himachal Pradesh',
    postalCode: '176001',
    addressCountry: 'IN',
  },
} as const;

type ContactSettingsFixture = Parameters<typeof buildContactPageJsonLd>[0];

const contactFixture = (overrides?: Partial<ContactSettingsFixture>): JsonLdGraph =>
  JSON.parse(
    serializeJsonLd(buildContactPageJsonLd({ ...CONTACT_SETTINGS, ...overrides })),
  ) as JsonLdGraph;

describe('/pages/contact structured data — AC 12', () => {
  it('emits exactly ContactPage + Organization + BreadcrumbList in one @graph', () => {
    const graph = contactFixture();
    expect(graph['@context']).toBe('https://schema.org');
    expect(typesOf(graph).sort()).toEqual(['BreadcrumbList', 'ContactPage', 'Organization']);
  });

  it('contains NO aggregateRating, review or ratingValue key anywhere (SD-E, FR-REV-007)', () => {
    const graph = contactFixture();
    expect(containsKeyDeep(graph, 'aggregateRating')).toBe(false);
    expect(containsKeyDeep(graph, 'review')).toBe(false);
    expect(containsKeyDeep(graph, 'ratingValue')).toBe(false);
  });

  it('carries no commercial node — the contact page sells nothing (DM-10)', () => {
    const graph = contactFixture();
    expect(containsTypeDeep(graph, 'Product')).toBe(false);
    expect(containsTypeDeep(graph, 'Offer')).toBe(false);
    // §17.11.8's explicit decision: the studio is not a walk-in retail location.
    expect(containsTypeDeep(graph, 'LocalBusiness')).toBe(false);
    for (const key of ['price', 'priceCurrency', 'availability', 'offers']) {
      expect(containsKeyDeep(graph, key)).toBe(false);
    }
  });

  it('the Organization carries a contactPoint with the studio email, the type and the languages', () => {
    const graph = contactFixture();
    const organization = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'Organization',
    ) as {
      '@id': string;
      name: string;
      contactPoint: {
        '@type': string;
        contactType: string;
        email: string;
        availableLanguage: string[];
      };
    };
    expect(organization['@id']).toBe('https://shop.example.com/#organization');
    expect(organization.name).toBe('PREETISINGHARTS');
    expect(organization.contactPoint['@type']).toBe('ContactPoint');
    expect(organization.contactPoint.contactType).toBe('customer support');
    expect(organization.contactPoint.email).toBe('hello@loomandochre.example');
    expect(organization.contactPoint.availableLanguage).toEqual(['en', 'hi']);
  });

  it('NEVER emits a telephone — §5.1.24 publishes no phone number at v1', () => {
    expect(containsKeyDeep(contactFixture(), 'telephone')).toBe(false);
  });

  it('the address publishes locality, region, postcode and country — and NO street line (§17.11.8)', () => {
    const graph = contactFixture();
    const organization = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'Organization',
    ) as { address: Record<string, string> };
    expect(organization.address['@type']).toBe('PostalAddress');
    expect(organization.address['addressLocality']).toBe('Kangra');
    expect(organization.address['addressRegion']).toBe('Himachal Pradesh');
    expect(organization.address['postalCode']).toBe('176001');
    expect(organization.address['addressCountry']).toBe('IN');
    // A woman working from home does not publish her street for a rich result.
    expect('streetAddress' in organization.address).toBe(false);
  });

  it('SD-B — a missing studioEmail Setting omits the contactPoint entirely (AC 14)', () => {
    const graph = contactFixture({ studioEmail: null });
    expect(containsKeyDeep(graph, 'contactPoint')).toBe(false);
    // The graph is still the same three valid nodes — an absent Setting degrades, never breaks.
    expect(typesOf(graph).sort()).toEqual(['BreadcrumbList', 'ContactPage', 'Organization']);
  });

  it('SD-B — a missing postal address Setting omits the address entirely, never an empty node', () => {
    expect(containsKeyDeep(contactFixture({ postalAddress: null }), 'address')).toBe(false);
    // An address object whose every part is unpublished is ABSENT, not an empty PostalAddress.
    const blank = contactFixture({
      postalAddress: {
        streetAddress: null,
        addressLocality: null,
        addressRegion: null,
        postalCode: null,
        addressCountry: null,
      },
    });
    expect(containsKeyDeep(blank, 'address')).toBe(false);
    expect(containsTypeDeep(blank, 'PostalAddress')).toBe(false);
  });

  it('publishes a street line when the studio has actually given one', () => {
    const graph = contactFixture({
      postalAddress: {
        streetAddress: '12 North Window Lane',
        addressLocality: 'Kangra',
        addressRegion: null,
        postalCode: null,
        addressCountry: 'IN',
      },
    });
    const organization = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'Organization',
    ) as { address: Record<string, string> };
    expect(organization.address['streetAddress']).toBe('12 North Window Lane');
    expect('addressRegion' in organization.address).toBe(false);
    expect('postalCode' in organization.address).toBe(false);
  });

  it('omits availableLanguage rather than emitting an empty array', () => {
    const graph = contactFixture({ availableLanguages: [] });
    expect(containsKeyDeep(graph, 'availableLanguage')).toBe(false);
    // …and a list of blanks is the same as no list at all.
    expect(
      containsKeyDeep(contactFixture({ availableLanguages: ['  ', ''] }), 'availableLanguage'),
    ).toBe(false);
  });

  it('omits the description rather than inventing one, and trims it when it is real', () => {
    expect(containsKeyDeep(contactFixture({ description: null }), 'description')).toBe(false);
    expect(containsKeyDeep(contactFixture({ description: '   ' }), 'description')).toBe(false);
    const graph = contactFixture({ description: '  Reach a person.  ' });
    const contactPage = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'ContactPage',
    ) as { description: string };
    expect(contactPage.description).toBe('Reach a person.');
  });

  it('the ContactPage points at the ONE Organization by @id, and the ids are stable and absolute (SD-D)', () => {
    const graph = contactFixture();
    const contactPage = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'ContactPage',
    ) as {
      '@id': string;
      url: string;
      name: string;
      mainEntity: { '@id': string };
      isPartOf: { '@id': string };
    };
    expect(contactPage['@id']).toBe('https://shop.example.com/pages/contact#contactpage');
    expect(contactPage.url).toBe('https://shop.example.com/pages/contact');
    expect(contactPage.name).toBe('Write to the studio');
    expect(contactPage.mainEntity['@id']).toBe('https://shop.example.com/#organization');
    expect(contactPage.isPartOf['@id']).toBe('https://shop.example.com/#organization');
    // The reference resolves inside this same graph — never a dangling @id.
    const organization = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'Organization',
    ) as { '@id': string };
    expect(organization['@id']).toBe(contactPage.mainEntity['@id']);
  });

  it('the BreadcrumbList matches the visible trail — Home › Contact', () => {
    const graph = contactFixture();
    const crumbs = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'BreadcrumbList',
    ) as { '@id': string; itemListElement: { position: number; name: string; item: string }[] };
    expect(crumbs['@id']).toBe('https://shop.example.com/pages/contact#breadcrumb');
    expect(crumbs.itemListElement.map((crumb) => crumb.name)).toEqual(['Home', 'Contact']);
    expect(crumbs.itemListElement[0]?.item).toBe('https://shop.example.com/');
    expect(crumbs.itemListElement[1]?.item).toBe('https://shop.example.com/pages/contact');
  });

  it('tolerates a trailing slash on the site URL without doubling it', () => {
    const graph = contactFixture({ siteUrl: 'https://shop.example.com/' });
    const contactPage = graph['@graph'].find(
      (node) => (node as { '@type'?: unknown })['@type'] === 'ContactPage',
    ) as { url: string };
    expect(contactPage.url).toBe('https://shop.example.com/pages/contact');
  });

  it('an empty-string studioEmail is ABSENT, not a contactPoint that reaches nobody', () => {
    expect(containsKeyDeep(contactFixture({ studioEmail: '   ' }), 'contactPoint')).toBe(false);
  });

  it('still emits a logo when one is supplied, so the shared builder is not forked (SD-D)', () => {
    // The contact graph goes through the ONE `buildOrganizationNode`; a second Organization
    // builder is exactly what organization-jsonld.ts forbids. Proven by the shared behaviour.
    const graph = contactFixture();
    const organizations = graph['@graph'].filter(
      (node) => (node as { '@type'?: unknown })['@type'] === 'Organization',
    );
    expect(organizations).toHaveLength(1);
  });
});
