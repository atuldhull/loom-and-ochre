import { buildPdpJsonLd, money, validateJsonLdGraph } from '@repo/core';
import type { PdpVariantView, PdpView, SeoSettings } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 10D §6 — the requirements table has teeth: every SEO-009 identity property, every
 * Offer property, every ProductGroup rule and every negative rule (no rating, no
 * AggregateOffer, one group, no dangling @id) REJECTS when broken. The valid baseline is
 * built by the real builder, then vandalised — so a passing rejection proves the table
 * catches exactly what the builder must never emit (AC 8's break-it-on-purpose, as units).
 */

const TODAY = new Date('2026-07-10T06:00:00Z');

const variant = (over: Partial<PdpVariantView> = {}): PdpVariantView => ({
  id: 'variant-1',
  variantSlug: 'unframed',
  sku: 'PK-TST-01',
  title: 'Unframed',
  position: 0,
  isDefault: true,
  optionValuesJson: null,
  weightGrams: 90,
  dimensionsMmJson: { w: 300, h: 400, d: 1 },
  price: money(840000n, 'INR'),
  compareAtPrice: null,
  quantity: 1,
  reservedQuantity: 0,
  available: 1,
  trackInventory: true,
  pieceCode: null,
  isSelected: true,
  ...over,
});

const view = (variants: readonly PdpVariantView[]): PdpView => ({
  product: {
    id: 'product-1',
    slug: 'a-test-piece',
    title: 'A Test Piece',
    subtitle: null,
    availabilityType: 'LIMITED_STOCK',
    leadTimeDays: 3,
    leadTimeWhy: null,
    capacitySlotsPerMonth: null,
    releaseDate: null,
    soldAt: null,
    batchSize: null,
  },
  variants,
  selectedVariant: variants[0] ?? null,
  edition: null,
  pieceCode: null,
  availability: {
    badge: 'Small batch',
    badgeTone: 'INK',
    subLine: null,
    cta: { label: 'Add to cart', kind: 'ADD_TO_CART' },
    showQuantityStepper: true,
    quantityMax: 3,
    available: 3,
    isPurchasable: true,
    schemaAvailability: 'https://schema.org/InStock',
  },
  deliveryPromise: { kind: 'NONE' },
  returnWindowDays: 14,
});

const settings: SeoSettings = {
  brandName: 'Test Brand',
  siteUrl: 'https://shop.example.com',
  today: TODAY,
  images: ['https://img.example.com/hero.jpg'],
  descriptionHtml: null,
  categoryPath: null,
  materialLabels: [],
  colourFamilyLabels: [],
  countryOfOrigin: null,
  publishedAt: null,
  safetyFacts: { ageSuitabilityMonths: null, hasLoosePartsDeclaration: null },
  breadcrumbs: [{ name: 'A Test Piece', item: null }],
  transit: null,
};

type Mutable = Record<string, unknown>;

/** A deep-cloned, mutable copy of the real builder's output — vandalise, then validate. */
function cloneGraph(variants: readonly PdpVariantView[]): Mutable {
  return JSON.parse(JSON.stringify(buildPdpJsonLd(view(variants), settings))) as Mutable;
}

const singleClone = (): Mutable => cloneGraph([variant()]);
const groupClone = (): Mutable =>
  cloneGraph([
    variant(),
    variant({ id: 'variant-2', variantSlug: 'framed', sku: 'PK-TST-02', isDefault: false }),
  ]);

function nodes(graph: Mutable): Mutable[] {
  return graph['@graph'] as Mutable[];
}
function productNode(graph: Mutable): Mutable {
  return nodes(graph).find((node) => node['@type'] === 'Product') as Mutable;
}
function groupNode(graph: Mutable): Mutable {
  return nodes(graph).find((node) => node['@type'] === 'ProductGroup') as Mutable;
}

describe('jsonld-requirements — the valid baselines pass', () => {
  it('the real single-variant graph reports zero errors', () => {
    expect(validateJsonLdGraph([singleClone()])).toEqual([]);
  });
  it('the real variant-group graph reports zero errors', () => {
    expect(validateJsonLdGraph([groupClone()])).toEqual([]);
  });
});

describe('jsonld-requirements — the SEO-009 identity set rejects when broken', () => {
  it('rejects a missing image', () => {
    const graph = singleClone();
    delete productNode(graph)['image'];
    expect(validateJsonLdGraph([graph]).join('\n')).toContain('image');
  });

  it('rejects an empty image array', () => {
    const graph = singleClone();
    productNode(graph)['image'] = [];
    expect(validateJsonLdGraph([graph]).join('\n')).toContain('image');
  });

  it('rejects a missing sku', () => {
    const graph = singleClone();
    delete productNode(graph)['sku'];
    expect(validateJsonLdGraph([graph]).join('\n')).toContain('sku');
  });

  it('rejects a missing brand.name', () => {
    const graph = singleClone();
    productNode(graph)['brand'] = { '@type': 'Brand' };
    expect(validateJsonLdGraph([graph]).join('\n')).toContain('brand.name');
  });

  it('rejects a missing name and a missing offers', () => {
    const graph = singleClone();
    delete productNode(graph)['name'];
    delete productNode(graph)['offers'];
    const report = validateJsonLdGraph([graph]).join('\n');
    expect(report).toContain('missing name');
    expect(report).toContain('missing offers');
  });
});

describe('jsonld-requirements — the Offer rejects when broken', () => {
  const offer = (graph: Mutable): Mutable => productNode(graph)['offers'] as Mutable;

  it('rejects a price of "0.00" — merchant listings need > 0', () => {
    const graph = singleClone();
    offer(graph)['price'] = '0.00';
    expect(validateJsonLdGraph([graph]).join('\n')).toContain('price');
  });

  it('rejects a numeric (non-string) price and a negative string price', () => {
    const graph = singleClone();
    offer(graph)['price'] = 8400;
    expect(validateJsonLdGraph([graph]).join('\n')).toContain('price');
    const negative = singleClone();
    offer(negative)['price'] = '-100.00';
    expect(validateJsonLdGraph([negative]).join('\n')).toContain('price');
  });

  it('rejects a non-ISO-4217 priceCurrency', () => {
    const graph = singleClone();
    offer(graph)['priceCurrency'] = 'rupees';
    expect(validateJsonLdGraph([graph]).join('\n')).toContain('priceCurrency');
  });

  it('rejects a non-schema.org availability string', () => {
    const graph = singleClone();
    offer(graph)['availability'] = 'InStock';
    expect(validateJsonLdGraph([graph]).join('\n')).toContain('availability');
  });

  it('rejects a missing itemCondition and a missing url', () => {
    const graph = singleClone();
    delete offer(graph)['itemCondition'];
    delete offer(graph)['url'];
    const report = validateJsonLdGraph([graph]).join('\n');
    expect(report).toContain('itemCondition');
    expect(report).toContain('url');
  });
});

describe('jsonld-requirements — ProductGroup rules', () => {
  it('rejects a hasVariant entry with no sku of its own', () => {
    const graph = groupClone();
    const variants = groupNode(graph)['hasVariant'] as Mutable[];
    delete (variants[1] as Mutable)['sku'];
    expect(validateJsonLdGraph([graph]).join('\n')).toContain('hasVariant[1]: missing sku');
  });

  it('rejects a hasVariant entry with no Offer of its own', () => {
    const graph = groupClone();
    const variants = groupNode(graph)['hasVariant'] as Mutable[];
    delete (variants[0] as Mutable)['offers'];
    expect(validateJsonLdGraph([graph]).join('\n')).toContain('hasVariant[0]: missing offers');
  });

  it('rejects a single-entry hasVariant, a missing productGroupID and a missing name', () => {
    const graph = groupClone();
    const group = groupNode(graph);
    group['hasVariant'] = [(group['hasVariant'] as Mutable[])[0]];
    delete group['productGroupID'];
    delete group['name'];
    const report = validateJsonLdGraph([graph]).join('\n');
    expect(report).toContain('hasVariant must carry >= 2');
    expect(report).toContain('productGroupID');
    expect(report).toContain('missing name');
  });

  it('rejects TWO ProductGroup nodes', () => {
    const graph = groupClone();
    nodes(graph).push({ ...groupNode(graph) });
    expect(validateJsonLdGraph([graph]).join('\n')).toContain('exactly one ProductGroup');
  });

  it('rejects a standalone parent Product node beside the ProductGroup', () => {
    const graph = groupClone();
    const parent = JSON.parse(
      JSON.stringify((groupNode(graph)['hasVariant'] as Mutable[])[0]),
    ) as Mutable;
    parent['@id'] = 'https://shop.example.com/products/a-test-piece#parent';
    nodes(graph).push(parent);
    expect(validateJsonLdGraph([graph]).join('\n')).toContain('standalone parent Product');
  });

  it('rejects a self-canonical ?variant= url on the group node (SEO-26)', () => {
    const graph = groupClone();
    groupNode(graph)['url'] = 'https://shop.example.com/products/a-test-piece?variant=framed';
    expect(validateJsonLdGraph([graph]).join('\n')).toContain('bare canonical');
  });
});

describe('jsonld-requirements — the negative rules', () => {
  it('rejects an aggregateRating ANYWHERE (SD-E — phase 42 owns ratings)', () => {
    const graph = singleClone();
    productNode(graph)['aggregateRating'] = { '@type': 'AggregateRating', ratingValue: '4.8' };
    const report = validateJsonLdGraph([graph]).join('\n');
    expect(report).toContain('aggregateRating');
  });

  it('rejects an AggregateOffer anywhere', () => {
    const graph = singleClone();
    (productNode(graph)['offers'] as Mutable)['@type'] = 'AggregateOffer';
    expect(validateJsonLdGraph([graph]).join('\n')).toContain('AggregateOffer');
  });

  it('rejects a dangling @id — a referenced Organization missing from the graph', () => {
    const graph = singleClone();
    graph['@graph'] = nodes(graph).filter((node) => node['@type'] !== 'Organization');
    expect(validateJsonLdGraph([graph]).join('\n')).toContain('dangling @id');
  });

  it('rejects two ld+json documents on one page (SD-C) and zero Product nodes', () => {
    const graph = singleClone();
    const report = validateJsonLdGraph([graph, graph]).join('\n');
    expect(report).toContain('exactly one ld+json script');
    const empty = validateJsonLdGraph([
      { '@context': 'https://schema.org', '@graph': [{ '@type': 'BreadcrumbList' }] },
    ]).join('\n');
    expect(empty).toContain('no Product or ProductGroup');
  });

  it('rejects the degenerate shapes totally: non-object document, missing @graph, wrong @context', () => {
    const report = validateJsonLdGraph(['not an object']).join('\n');
    expect(report).toContain('not a JSON object');
    const noGraph = validateJsonLdGraph([{ '@context': 'https://schema.org' }]).join('\n');
    expect(noGraph).toContain('no @graph');
    const wrongContext = validateJsonLdGraph([
      { '@context': 'https://example.com', '@graph': [productNode(singleClone())] },
    ]).join('\n');
    expect(wrongContext).toContain('@context');
  });
});
