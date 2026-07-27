import {
  buildOrganizationNode,
  buildPdpJsonLd,
  money,
  organizationId,
  resolveAvailability,
  serializeJsonLd,
  stripHtmlToText,
  toDecimalString,
  toSchemaAvailability,
  validateJsonLdGraph,
} from '@repo/core';
import type {
  AvailabilityContext,
  AvailabilityInput,
  AvailabilityType,
  AvailabilityView,
  JsonLdGraph,
  JsonLdNode,
  PdpVariantView,
  PdpView,
  SeoSettings,
} from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 10D §6 — the PDP JSON-LD (money path, ≥95% branch gate in vitest.config.ts).
 *
 * The eight §17.11.3 availability rows assert BOTH halves — `availability` AND
 * `availabilityDate` — because the two MADE_TO_ORDER rows differ ONLY in the date: a test
 * that ignores `availabilityDate` passes on a broken mapping. Each row is ALSO pinned equal
 * to `resolveAvailability(...).schemaAvailability` for the same facts, so the page and the
 * markup can never drift (SD-B / SEO-25's "ONE function").
 *
 * `today` is 2026-07-10 (an IST Friday) throughout, injected — core/ is clock-free.
 */

const TODAY = new Date('2026-07-10T06:00:00Z');

const ctx = (over: Partial<AvailabilityContext> = {}): AvailabilityContext => ({
  quantity: 1,
  hasCapacityThisMonth: true,
  allocationRemaining: 0,
  releaseDate: null,
  leadTimeDays: 14,
  today: TODAY,
  ...over,
});

/** The same facts as an `AvailabilityInput`, for the drift pin against the page's projection. */
const availabilityInput = (
  availabilityType: AvailabilityType,
  over: Partial<AvailabilityInput> = {},
): AvailabilityInput => ({
  availabilityType,
  quantity: 1,
  reservedQuantity: 0,
  batchSize: null,
  edition: null,
  capacity: null,
  releaseDate: null,
  soldAt: null,
  today: TODAY,
  ...over,
});

describe('toSchemaAvailability — the §17.11.3 table, all eight rows', () => {
  it('row 1: ONE_OF_A_KIND, quantity 1 → InStock, no date', () => {
    const result = toSchemaAvailability('ONE_OF_A_KIND', ctx({ quantity: 1 }));
    expect(result.availability).toBe('https://schema.org/InStock');
    expect(result.availabilityDate).toBeNull();
    expect(result.availability).toBe(
      resolveAvailability(availabilityInput('ONE_OF_A_KIND')).schemaAvailability,
    );
  });

  it('row 2: LIMITED_STOCK, quantity > 0 → InStock, no date', () => {
    const result = toSchemaAvailability('LIMITED_STOCK', ctx({ quantity: 3 }));
    expect(result.availability).toBe('https://schema.org/InStock');
    expect(result.availabilityDate).toBeNull();
    expect(result.availability).toBe(
      resolveAvailability(availabilityInput('LIMITED_STOCK', { quantity: 3 })).schemaAvailability,
    );
  });

  it('row 3: LIMITED_STOCK, quantity 0 (transitional) → OutOfStock, no date — never SoldOut', () => {
    const result = toSchemaAvailability('LIMITED_STOCK', ctx({ quantity: 0 }));
    expect(result.availability).toBe('https://schema.org/OutOfStock');
    expect(result.availabilityDate).toBeNull();
    expect(result.availability).toBe(
      resolveAvailability(availabilityInput('LIMITED_STOCK', { quantity: 0 })).schemaAvailability,
    );
  });

  it('row 4: MADE_TO_ORDER with capacity → BackOrder, today + leadTimeDays', () => {
    const result = toSchemaAvailability(
      'MADE_TO_ORDER',
      ctx({ quantity: 0, hasCapacityThisMonth: true, leadTimeDays: 14 }),
    );
    expect(result.availability).toBe('https://schema.org/BackOrder');
    expect(result.availabilityDate).toBe('2026-07-24'); // 10 Jul + 14 — canon §5.1's arithmetic
    expect(result.availability).toBe(
      resolveAvailability(
        availabilityInput('MADE_TO_ORDER', {
          quantity: 0,
          capacity: { slotsRemainingThisMonth: 4, monthStart: TODAY },
        }),
      ).schemaAvailability,
    );
  });

  it('row 5: MADE_TO_ORDER month full → the SAME BackOrder, next month + leadTimeDays', () => {
    const full = toSchemaAvailability(
      'MADE_TO_ORDER',
      ctx({ quantity: 0, hasCapacityThisMonth: false, leadTimeDays: 14 }),
    );
    const open = toSchemaAvailability(
      'MADE_TO_ORDER',
      ctx({ quantity: 0, hasCapacityThisMonth: true, leadTimeDays: 14 }),
    );
    // The two rows share the availability URL and differ ONLY in the date.
    expect(full.availability).toBe('https://schema.org/BackOrder');
    expect(full.availability).toBe(open.availability);
    expect(full.availabilityDate).toBe('2026-08-15'); // 1 Aug + 14
    expect(full.availabilityDate).not.toBe(open.availabilityDate);
    expect(full.availability).toBe(
      resolveAvailability(
        availabilityInput('MADE_TO_ORDER', {
          quantity: 0,
          capacity: {
            slotsRemainingThisMonth: 2,
            monthStart: new Date('2026-08-01T00:00:00Z'),
          },
        }),
      ).schemaAvailability,
    );
  });

  it('row 6: PRE_ORDER with allocation → PreOrder, availabilityDate = releaseDate', () => {
    const result = toSchemaAvailability(
      'PRE_ORDER',
      ctx({ allocationRemaining: 5, releaseDate: '2026-08-14' }),
    );
    expect(result.availability).toBe('https://schema.org/PreOrder');
    expect(result.availabilityDate).toBe('2026-08-14');
    expect(result.availability).toBe(
      resolveAvailability(
        availabilityInput('PRE_ORDER', {
          quantity: 5,
          releaseDate: new Date('2026-08-14T00:00:00Z'),
        }),
      ).schemaAvailability,
    );
  });

  it('row 7: PRE_ORDER allocation exhausted → OutOfStock, no date', () => {
    const result = toSchemaAvailability(
      'PRE_ORDER',
      ctx({ allocationRemaining: 0, releaseDate: '2026-08-14' }),
    );
    expect(result.availability).toBe('https://schema.org/OutOfStock');
    expect(result.availabilityDate).toBeNull();
    expect(result.availability).toBe(
      resolveAvailability(
        availabilityInput('PRE_ORDER', {
          quantity: 0,
          releaseDate: new Date('2026-08-14T00:00:00Z'),
        }),
      ).schemaAvailability,
    );
  });

  it('row 8: SOLD_ARCHIVED → SoldOut, no date — SoldOut belongs to SOLD_ARCHIVED alone', () => {
    const result = toSchemaAvailability('SOLD_ARCHIVED', ctx({ quantity: 0 }));
    expect(result.availability).toBe('https://schema.org/SoldOut');
    expect(result.availabilityDate).toBeNull();
    expect(result.availability).toBe(
      resolveAvailability(availabilityInput('SOLD_ARCHIVED', { quantity: 0, soldAt: TODAY }))
        .schemaAvailability,
    );
  });

  it('a PRE_ORDER with no releaseDate (DB-impossible) degrades to OutOfStock with no date', () => {
    const result = toSchemaAvailability(
      'PRE_ORDER',
      ctx({ allocationRemaining: 5, releaseDate: null }),
    );
    expect(result.availability).toBe('https://schema.org/OutOfStock');
    expect(result.availabilityDate).toBeNull();
  });
});

// ── The graph ──────────────────────────────────────────────────────────────────────────────

const makeVariant = (over: Partial<PdpVariantView> = {}): PdpVariantView => ({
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

const makeAvailabilityView = (over: Partial<AvailabilityView> = {}): AvailabilityView => ({
  badge: 'One of one',
  badgeTone: 'INK',
  subLine: null,
  cta: { label: 'Add to cart', kind: 'ADD_TO_CART' },
  showQuantityStepper: false,
  quantityMax: null,
  available: 1,
  isPurchasable: true,
  schemaAvailability: 'https://schema.org/InStock',
  ...over,
});

const makeView = (
  over: Partial<Omit<PdpView, 'product'>> & {
    product?: Partial<PdpView['product']>;
  } = {},
): PdpView => {
  const variants = over.variants ?? [makeVariant()];
  return {
    product: {
      id: 'product-1',
      slug: 'a-test-piece',
      title: 'A Test Piece',
      subtitle: null,
      availabilityType: 'ONE_OF_A_KIND',
      leadTimeDays: 3,
      leadTimeWhy: null,
      capacitySlotsPerMonth: null,
      releaseDate: null,
      soldAt: null,
      batchSize: null,
      ...over.product,
    },
    variants,
    selectedVariant: variants[0] ?? null,
    edition: null,
    pieceCode: null,
    availability: makeAvailabilityView(),
    deliveryPromise: { kind: 'NONE' },
    returnWindowDays: 14,
    ...Object.fromEntries(Object.entries(over).filter(([key]) => key !== 'product')),
  };
};

const makeSettings = (over: Partial<SeoSettings> = {}): SeoSettings => ({
  brandName: 'Test Brand',
  siteUrl: 'https://shop.example.com',
  today: TODAY,
  images: ['https://img.example.com/hero.jpg', 'https://img.example.com/in-room.jpg'],
  descriptionHtml: '<p>A hand-painted narrative panel in natural pigment.</p>',
  categoryPath: 'Gond > Narrative',
  materialLabels: ['Natural pigment on paper'],
  colourFamilyLabels: ['Indigo'],
  countryOfOrigin: 'IN',
  publishedAt: new Date('2026-06-01T06:00:00Z'),
  safetyFacts: { ageSuitabilityMonths: null, hasLoosePartsDeclaration: null },
  breadcrumbs: [
    { name: 'Shop', item: 'https://shop.example.com/shop' },
    { name: 'Gond', item: 'https://shop.example.com/shop/gond' },
    { name: 'A Test Piece', item: null },
  ],
  transit: { minDays: 3, maxDays: 7 },
  ...over,
});

type Node = Record<string, unknown>;
const nodesOf = (graph: JsonLdGraph): readonly JsonLdNode[] => graph['@graph'];
const productOf = (graph: JsonLdGraph): Node =>
  nodesOf(graph).find((node) => node['@type'] === 'Product') as unknown as Node;
const groupOf = (graph: JsonLdGraph): Node | undefined =>
  nodesOf(graph).find((node) => node['@type'] === 'ProductGroup');
const offerOf = (node: Node): Node => node['offers'] as Node;

describe('buildPdpJsonLd — money (§2.4)', () => {
  it('given ₹8,400.00 as 840000n, the Offer price is the decimal string "8400.00"', () => {
    const graph = buildPdpJsonLd(makeView(), makeSettings());
    expect(offerOf(productOf(graph))['price']).toBe('8400.00');
    expect(offerOf(productOf(graph))['priceCurrency']).toBe('INR');
  });

  it('toDecimalString is the one path: 520000n → "5200.00", 760050n → "7600.50"', () => {
    expect(toDecimalString(money(520000n, 'INR'))).toBe('5200.00');
    expect(toDecimalString(money(760050n, 'INR'))).toBe('7600.50');
  });

  it('a zero price emits NO Offer and the graph still builds', () => {
    const graph = buildPdpJsonLd(
      makeView({ variants: [makeVariant({ price: money(0n, 'INR') })] }),
      makeSettings(),
    );
    expect(productOf(graph)['offers']).toBeUndefined();
    expect(productOf(graph)['name']).toBe('A Test Piece');
  });

  it('a negative price emits NO Offer and the graph still builds', () => {
    const graph = buildPdpJsonLd(
      makeView({ variants: [makeVariant({ price: money(-100n, 'INR') })] }),
      makeSettings(),
    );
    expect(productOf(graph)['offers']).toBeUndefined();
  });
});

describe('buildPdpJsonLd — the sold state (§17.11.3 / SD-2)', () => {
  const soldView = makeView({
    product: { availabilityType: 'SOLD_ARCHIVED', soldAt: TODAY },
    availability: makeAvailabilityView({
      badge: 'Sold',
      badgeTone: 'SOLD',
      isPurchasable: false,
      available: 0,
      schemaAvailability: 'https://schema.org/SoldOut',
    }),
    variants: [makeVariant({ available: 0 })],
  });

  it('SOLD_ARCHIVED emits SoldOut, RETAINS the real price, and drops priceValidUntil entirely', () => {
    const graph = buildPdpJsonLd(soldView, makeSettings());
    const offer = offerOf(productOf(graph));
    expect(offer['availability']).toBe('https://schema.org/SoldOut');
    expect(offer['price']).toBe('8400.00');
    expect(JSON.stringify(graph)).not.toContain('priceValidUntil');
  });

  it('a live PDP DOES carry priceValidUntil = today + 365', () => {
    const graph = buildPdpJsonLd(makeView(), makeSettings());
    expect(offerOf(productOf(graph))['priceValidUntil']).toBe('2027-07-10');
  });
});

describe('buildPdpJsonLd — returns and shipping are always present', () => {
  it('merchantReturnDays follows Setting.returnWindowDays: 21 reads 21, not 14', () => {
    const graph = buildPdpJsonLd(makeView({ returnWindowDays: 21 }), makeSettings());
    const policy = offerOf(productOf(graph))['hasMerchantReturnPolicy'] as Node;
    expect(policy['merchantReturnDays']).toBe(21);
    expect(policy['returnPolicyCategory']).toBe(
      'https://schema.org/MerchantReturnFiniteReturnWindow',
    );
    expect(policy['returnMethod']).toBe('https://schema.org/ReturnByMail');
    // Omit rather than invent: returnFees carries an open [ASSUMPTION] in §17.11.3.
    expect(JSON.stringify(graph)).not.toContain('returnFees');
  });

  it('merchantReturnDays reads 14 when the Setting is 14', () => {
    const graph = buildPdpJsonLd(makeView({ returnWindowDays: 14 }), makeSettings());
    const policy = offerOf(productOf(graph))['hasMerchantReturnPolicy'] as Node;
    expect(policy['merchantReturnDays']).toBe(14);
  });

  it('shippingDetails carries handlingTime from leadTimeDays and the transit range, destination IN', () => {
    const graph = buildPdpJsonLd(
      makeView({ product: { leadTimeDays: 3 } }),
      makeSettings({ transit: { minDays: 3, maxDays: 7 } }),
    );
    const shipping = offerOf(productOf(graph))['shippingDetails'] as Node;
    const delivery = shipping['deliveryTime'] as Node;
    expect((shipping['shippingDestination'] as Node)['addressCountry']).toBe('IN');
    expect((delivery['handlingTime'] as Node)['maxValue']).toBe(3);
    expect((delivery['transitTime'] as Node)['minValue']).toBe(3);
    expect((delivery['transitTime'] as Node)['maxValue']).toBe(7);
  });

  it('a null transit range omits transitTime honestly, never invents one', () => {
    const graph = buildPdpJsonLd(makeView(), makeSettings({ transit: null }));
    const shipping = offerOf(productOf(graph))['shippingDetails'] as Node;
    expect((shipping['deliveryTime'] as Node)['transitTime']).toBeUndefined();
  });
});

describe('buildPdpJsonLd — Product vs ProductGroup (§2.3)', () => {
  const twoVariants = [
    makeVariant({
      id: 'variant-1',
      variantSlug: '30x40-cm-unframed',
      sku: 'PK-TST-30',
      title: '30 by 40 cm, unframed',
      optionValuesJson: { size: '30 x 40 cm', frame: 'Unframed' },
      price: money(520000n, 'INR'),
      available: 3,
    }),
    makeVariant({
      id: 'variant-2',
      variantSlug: '30x40-cm-oak-frame',
      sku: 'PK-TST-30F',
      title: '30 by 40 cm, oak frame',
      isDefault: false,
      position: 1,
      optionValuesJson: { size: '30 x 40 cm', frame: 'Oak frame' },
      price: money(760000n, 'INR'),
      available: 0,
      quantity: 0,
      isSelected: false,
      dimensionsMmJson: { w: 320, h: 420, d: 25 },
    }),
  ];
  const groupView = makeView({
    product: { availabilityType: 'LIMITED_STOCK' },
    variants: twoVariants,
    availability: makeAvailabilityView({ available: 3 }),
  });

  it('two visible variants → ONE ProductGroup, NO standalone parent Product, no AggregateOffer', () => {
    const graph = buildPdpJsonLd(groupView, makeSettings());
    expect(groupOf(graph)).toBeDefined();
    expect(nodesOf(graph).filter((node) => node['@type'] === 'Product')).toHaveLength(0);
    expect(JSON.stringify(graph)).not.toContain('AggregateOffer');
    expect(JSON.stringify(graph)).not.toContain('aggregateRating');
  });

  it('every hasVariant entry carries its OWN sku, its OWN Offer and its ?variant= url; the group url is bare', () => {
    const graph = buildPdpJsonLd(groupView, makeSettings());
    const group = groupOf(graph) as Node;
    expect(group['url']).toBe('https://shop.example.com/products/a-test-piece');
    expect(group['productGroupID']).toBe('product-1');
    const variants = group['hasVariant'] as Node[];
    expect(variants).toHaveLength(2);
    expect(variants.map((variant) => variant['sku'])).toEqual(['PK-TST-30', 'PK-TST-30F']);
    for (const variant of variants) {
      expect(variant['inProductGroupWithID']).toBe('product-1');
      expect(String(variant['url'])).toContain('?variant=');
      expect(offerOf(variant)['url']).toBe(variant['url']);
    }
    // Per-variant availability: 3 in stock vs the transitional 0.
    expect(offerOf(variants[0] as Node)['availability']).toBe('https://schema.org/InStock');
    expect(offerOf(variants[1] as Node)['availability']).toBe('https://schema.org/OutOfStock');
  });

  it('variesBy maps the closed axes to supported schema.org values only (frame → material)', () => {
    const graph = buildPdpJsonLd(groupView, makeSettings());
    expect((groupOf(graph) as Node)['variesBy']).toEqual(['https://schema.org/material']);
  });

  it('an unmapped axis is omitted from variesBy, never invented', () => {
    const view = makeView({
      product: { availabilityType: 'LIMITED_STOCK' },
      variants: [
        makeVariant({ optionValuesJson: { mood: 'calm' } }),
        makeVariant({
          id: 'variant-2',
          variantSlug: 'second',
          sku: 'PK-TST-02',
          isDefault: false,
          optionValuesJson: { mood: 'bold' },
        }),
      ],
    });
    const graph = buildPdpJsonLd(view, makeSettings());
    expect((groupOf(graph) as Node)['variesBy']).toBeUndefined();
  });

  it('one visible variant (the hidden Default) → one Product node and NO ProductGroup', () => {
    const graph = buildPdpJsonLd(makeView(), makeSettings());
    expect(groupOf(graph)).toBeUndefined();
    expect(nodesOf(graph).filter((node) => node['@type'] === 'Product')).toHaveLength(1);
    expect(productOf(graph)['sku']).toBe('PK-TST-01');
    expect(productOf(graph)['url']).toBe('https://shop.example.com/products/a-test-piece');
  });
});

describe('buildPdpJsonLd — identity, safety and dimensions', () => {
  it('isFamilyFriendly is false IFF requiresUnderThreeWarning (TSG-03 — never a Tag; 35b direction: 36 = not under 3)', () => {
    // A 36-month (3+) toy is NOT suitable under three ⇒ not family-friendly (35b corrected the
    // direction; phase 10a had this inverted). A 35-month grade IS suitable under three.
    const notUnder3 = buildPdpJsonLd(
      makeView(),
      makeSettings({ safetyFacts: { ageSuitabilityMonths: 36, hasLoosePartsDeclaration: false } }),
    );
    expect(productOf(notUnder3)['isFamilyFriendly']).toBe(false);
    const smallParts = buildPdpJsonLd(
      makeView(),
      makeSettings({ safetyFacts: { ageSuitabilityMonths: null, hasLoosePartsDeclaration: true } }),
    );
    expect(productOf(smallParts)['isFamilyFriendly']).toBe(false);
    const suitableUnder3 = buildPdpJsonLd(
      makeView(),
      makeSettings({ safetyFacts: { ageSuitabilityMonths: 35, hasLoosePartsDeclaration: false } }),
    );
    expect(productOf(suitableUnder3)['isFamilyFriendly']).toBe(true);
    const unknown = buildPdpJsonLd(
      makeView(),
      makeSettings({ safetyFacts: { ageSuitabilityMonths: null, hasLoosePartsDeclaration: null } }),
    );
    expect(productOf(unknown)['isFamilyFriendly']).toBe(true);
  });

  it('width/height ride 10B mmToCm (mm storage, cm markup); a sub-5 mm depth is omitted', () => {
    const graph = buildPdpJsonLd(makeView(), makeSettings());
    const product = productOf(graph);
    expect((product['width'] as Node)['value']).toBe('30');
    expect((product['width'] as Node)['unitCode']).toBe('CMT');
    expect((product['height'] as Node)['value']).toBe('40');
    expect(product['depth']).toBeUndefined(); // d: 1 mm — the §7.13.3 display rule mirrored
    expect((product['weight'] as Node)['value']).toBe(90);
    expect((product['weight'] as Node)['unitCode']).toBe('GRM');
  });

  it('a variant with unparseable dimensions and zero weight emits none of the four', () => {
    const graph = buildPdpJsonLd(
      makeView({ variants: [makeVariant({ dimensionsMmJson: null as never, weightGrams: 0 })] }),
      makeSettings(),
    );
    const product = productOf(graph);
    expect(product['width']).toBeUndefined();
    expect(product['weight']).toBeUndefined();
  });

  it('productID is the pieceCode for a one-of-one; description is stripped text; identity set complete', () => {
    const graph = buildPdpJsonLd(makeView({ pieceCode: 'LO-P-0012' }), makeSettings());
    const product = productOf(graph);
    expect(product['productID']).toBe('LO-P-0012');
    expect(product['name']).toBe('A Test Piece');
    expect(product['image']).toEqual([
      'https://img.example.com/hero.jpg',
      'https://img.example.com/in-room.jpg',
    ]);
    expect((product['brand'] as Node)['name']).toBe('Test Brand');
    expect(product['description']).toBe('A hand-painted narrative panel in natural pigment.');
    expect(product['category']).toBe('Gond > Narrative');
    expect(product['material']).toBe('Natural pigment on paper');
    expect(product['color']).toBe('Indigo');
    expect(product['countryOfOrigin']).toBe('IN');
    expect(product['validFrom']).toBe('2026-06-01');
    expect(offerOf(product)['itemCondition']).toBe('https://schema.org/NewCondition');
  });

  it('empty description / category / tags / country / publishedAt are OMITTED, never ""', () => {
    const graph = buildPdpJsonLd(
      makeView(),
      makeSettings({
        descriptionHtml: null,
        categoryPath: null,
        materialLabels: [],
        colourFamilyLabels: [],
        countryOfOrigin: null,
        publishedAt: null,
      }),
    );
    const product = productOf(graph);
    for (const key of [
      'description',
      'category',
      'material',
      'color',
      'countryOfOrigin',
      'validFrom',
    ]) {
      expect(product[key]).toBeUndefined();
    }
  });

  it('a PRE_ORDER offer carries availabilityStarts = the release date', () => {
    const graph = buildPdpJsonLd(
      makeView({
        product: { availabilityType: 'PRE_ORDER', releaseDate: '2026-08-14' },
        variants: [makeVariant({ available: 5, quantity: 5 })],
        availability: makeAvailabilityView({
          available: 5,
          schemaAvailability: 'https://schema.org/PreOrder',
        }),
      }),
      makeSettings(),
    );
    const offer = offerOf(productOf(graph));
    expect(offer['availability']).toBe('https://schema.org/PreOrder');
    expect(offer['availabilityStarts']).toBe('2026-08-14');
  });

  it('a month-full MADE_TO_ORDER (WARNING tone) dates from next month; an open month from today', () => {
    const mtoView = (badgeTone: 'INK' | 'WARNING') =>
      makeView({
        product: { availabilityType: 'MADE_TO_ORDER', leadTimeDays: 14, capacitySlotsPerMonth: 4 },
        variants: [makeVariant({ available: 0, quantity: 0, trackInventory: false })],
        availability: makeAvailabilityView({
          badgeTone,
          available: 4,
          schemaAvailability: 'https://schema.org/BackOrder',
        }),
      });
    const open = buildPdpJsonLd(mtoView('INK'), makeSettings());
    const full = buildPdpJsonLd(mtoView('WARNING'), makeSettings());
    expect(offerOf(productOf(open))['availability']).toBe('https://schema.org/BackOrder');
    expect(offerOf(productOf(open))['availabilityStarts']).toBe('2026-07-24');
    expect(offerOf(productOf(full))['availabilityStarts']).toBe('2026-08-15');
  });
});

describe('buildPdpJsonLd — the graph itself (SD-C / SD-D / AC 4)', () => {
  it('the Organization node is emitted exactly once and every @id reference resolves', () => {
    const graph = buildPdpJsonLd(makeView(), makeSettings());
    const organizations = nodesOf(graph).filter((node) => node['@type'] === 'Organization');
    expect(organizations).toHaveLength(1);
    expect(organizations[0]?.['@id']).toBe(organizationId('https://shop.example.com'));
    expect(organizations[0]?.['name']).toBe('Test Brand');
    // The one validator the CI check runs reports zero errors — including dangling @ids.
    expect(validateJsonLdGraph([graph])).toEqual([]);
  });

  it('the two-variant graph also passes the CI validator wholesale', () => {
    const graph = buildPdpJsonLd(
      makeView({
        product: { availabilityType: 'LIMITED_STOCK' },
        variants: [
          makeVariant({ available: 3 }),
          makeVariant({
            id: 'variant-2',
            variantSlug: 'framed',
            sku: 'PK-TST-02',
            isDefault: false,
            available: 1,
          }),
        ],
      }),
      makeSettings(),
    );
    expect(validateJsonLdGraph([graph])).toEqual([]);
  });

  it('the BreadcrumbList matches the visible trail; the last crumb carries no item', () => {
    const graph = buildPdpJsonLd(makeView(), makeSettings());
    const breadcrumb = nodesOf(graph).find(
      (node) => node['@type'] === 'BreadcrumbList',
    ) as unknown as Node;
    const items = breadcrumb['itemListElement'] as Node[];
    expect(items.map((item) => item['position'])).toEqual([1, 2, 3]);
    expect(items[0]?.['item']).toBe('https://shop.example.com/shop');
    expect(items[2]?.['name']).toBe('A Test Piece');
    expect(items[2]?.['item']).toBeUndefined();
  });

  it('a zero-price variant inside a group omits ITS Offer only; the siblings keep theirs', () => {
    const graph = buildPdpJsonLd(
      makeView({
        product: { availabilityType: 'LIMITED_STOCK' },
        variants: [
          makeVariant({ available: 3 }),
          makeVariant({
            id: 'variant-2',
            variantSlug: 'broken',
            sku: 'PK-TST-XX',
            isDefault: false,
            price: money(0n, 'INR'),
          }),
        ],
      }),
      makeSettings(),
    );
    const variants = (groupOf(graph) as Node)['hasVariant'] as Node[];
    expect(variants[0]?.['offers']).toBeDefined();
    expect(variants[1]?.['offers']).toBeUndefined();
  });

  it('a view with NO variants still builds a Product node (no sku, no offers) rather than throwing', () => {
    const graph = buildPdpJsonLd(makeView({ variants: [] }), makeSettings());
    const product = productOf(graph);
    expect(product['name']).toBe('A Test Piece');
    expect(product['sku']).toBeUndefined();
    expect(product['offers']).toBeUndefined();
  });

  it('buildOrganizationNode carries a logo only when a real asset URL is provided', () => {
    const withLogo = buildOrganizationNode({
      brandName: 'Test Brand',
      siteUrl: 'https://shop.example.com',
      logoUrl: 'https://img.example.com/logo.png',
    });
    expect(withLogo['logo']).toBe('https://img.example.com/logo.png');
    const withoutLogo = buildOrganizationNode({
      brandName: 'Test Brand',
      siteUrl: 'https://shop.example.com',
      logoUrl: '',
    });
    expect(withoutLogo['logo']).toBeUndefined();
    expect(withoutLogo['url']).toBe('https://shop.example.com/');
  });

  it('serializeJsonLd escapes < so a value can never close the script element', () => {
    const graph = buildPdpJsonLd(
      makeView({ product: { title: 'A </script> attack' } }),
      makeSettings(),
    );
    const serialized = serializeJsonLd(graph);
    expect(serialized).not.toContain('</script>');
    expect(serialized).toContain('\\u003c/script>');
  });
});

describe('stripHtmlToText', () => {
  it('strips tags, decodes the basic entities and collapses whitespace', () => {
    expect(
      stripHtmlToText('<p>Hand&nbsp;made &amp; honest &lt;3 &quot;art&quot; &#39;here&#39;</p>'),
    ).toBe('Hand made & honest <3 "art" \'here\'');
  });

  it('caps at 5,000 characters (§17.11.3)', () => {
    expect(stripHtmlToText('x'.repeat(6000))).toHaveLength(5000);
  });
});
