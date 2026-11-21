import { schemaAvailabilityOf } from '../catalog/availability';
import { DEPTH_TRIVIAL_UNDER_MM, mmToCm, parseDimensionsMm } from '../catalog/dimensions';
import type { PdpVariantView, PdpView } from '../catalog/pdp-view';
import { requiresUnderThreeWarning, type ToySafetyFacts } from '../catalog/safety';
import type { AvailabilityType, IsoDateString, SchemaAvailability } from '../catalog/types';
import { toDecimalString } from '../money';
import { civilOf, istEpochDay, startOfMonthOffset } from '../shipping/calendar';
import type { TransitRange } from '../shipping/ports';
import { buildOrganizationNode, organizationId, siteOrigin } from './organization-jsonld';
import type { JsonLdGraph, JsonLdNode, JsonLdValue } from './types';

/**
 * core/seo/product-jsonld — the PDP `@graph` (phase 10D §2.2–§2.5; PRD §7.31 SEO-009…016,
 * §17.11.0–§17.11.4). Pure and framework-free: it renders from phase 9's `PdpView` — the
 * SAME view model the buy box renders from (SEO-015) — plus the page's sibling reads
 * (media, taxonomy, breadcrumb), handed in as data.
 *
 * Money: `Offer.price` is a decimal string produced by `core/money`'s `toDecimalString`
 * and by NOTHING else — no float coercion, no digit-shifting arithmetic, no fixed-point
 * rounding helper exists in this directory (AC 5's grep keeps it honest). A non-positive
 * price (already forbidden at the DB, the domain and the UI — rule 11) emits NO Offer;
 * the caller reports it and the page still renders.
 */

// ── The availability mapping (§17.11.3, all eight rows) ────────────────────────────────────

export type AvailabilityContext = {
  /** `InventoryItem.quantity` net of reservations — the same `available` the page shows (DM-07). */
  readonly quantity: number;
  /** MADE_TO_ORDER: is this month's capacity available? */
  readonly hasCapacityThisMonth: boolean;
  /** PRE_ORDER: units left in the allocation. */
  readonly allocationRemaining: number;
  /**
   * PRE_ORDER — the calendar date as `'YYYY-MM-DD'` (the phase file sketched `Date`;
   * `Product.releaseDate` is an `IsoDateString` on the view, and a calendar date must never
   * gain a time zone by passing through a JS Date — flagged).
   */
  readonly releaseDate: IsoDateString | null;
  /** MADE_TO_ORDER: `Product.leadTimeDays`. */
  readonly leadTimeDays: number;
  /**
   * Injected clock (added to the phase file's sketch — core/ is clock-free, and the two
   * MADE_TO_ORDER `availabilityDate` rows are "today + leadTimeDays" / next month's date,
   * which cannot be computed without a today — flagged).
   */
  readonly today: Date;
};

export type SchemaOfferAvailability = {
  /** A full `https://schema.org/...` URL — from `schemaAvailabilityOf`, the ONE mapping (SEO-25). */
  readonly availability: SchemaAvailability;
  /** ISO `yyyy-mm-dd`, or null when the row does not carry one. */
  readonly availabilityDate: IsoDateString | null;
};

/** `'YYYY-MM-DD'` of an IST civil epoch day. */
function isoDateOfEpochDay(day: number): IsoDateString {
  const { year, month, dayOfMonth } = civilOf(day);
  const mm = String(month).padStart(2, '0');
  const dd = String(dayOfMonth).padStart(2, '0');
  return `${String(year)}-${mm}-${dd}`;
}

/**
 * The §17.11.3 mapping table — all eight rows through ONE function. The URL half is
 * `schemaAvailabilityOf` (core/catalog — the same function `resolveAvailability` calls, so
 * the page and the markup cannot drift, SD-B); the date half is this table's own:
 *
 *  1. ONE_OF_A_KIND, quantity 1     → InStock,    no date
 *  2. LIMITED_STOCK, quantity > 0   → InStock,    no date
 *  3. LIMITED_STOCK, quantity 0     → OutOfStock, no date (transitional)
 *  4. MADE_TO_ORDER, capacity       → BackOrder,  today + leadTimeDays
 *  5. MADE_TO_ORDER, month full     → BackOrder,  next month's start + leadTimeDays
 *  6. PRE_ORDER, allocation left    → PreOrder,   Product.releaseDate
 *  7. PRE_ORDER, exhausted          → OutOfStock, no date
 *  8. SOLD_ARCHIVED                 → SoldOut,    no date (still indexed; price retained)
 *
 * Rows 4 and 5 return the SAME `availability` and differ ONLY in `availabilityDate` —
 * which is why the return type is not a bare string.
 */
export function toSchemaAvailability(
  a: AvailabilityType,
  ctx: AvailabilityContext,
): SchemaOfferAvailability {
  const available = Math.max(0, a === 'PRE_ORDER' ? ctx.allocationRemaining : ctx.quantity);
  const hasRequiredDate = a !== 'PRE_ORDER' || ctx.releaseDate !== null;
  const availability = schemaAvailabilityOf(a, { available, hasRequiredDate });

  let availabilityDate: IsoDateString | null = null;
  if (a === 'MADE_TO_ORDER') {
    const today = istEpochDay(ctx.today);
    // Row 4 counts from today; row 5 from the first of next month (§7.31's cross-note:
    // "today + leadTimeDays; next month's date when the month's capacity is full").
    const start = ctx.hasCapacityThisMonth ? today : startOfMonthOffset(today, 1);
    availabilityDate = isoDateOfEpochDay(start + Math.max(0, Math.floor(ctx.leadTimeDays)));
  } else if (availability === 'https://schema.org/PreOrder') {
    availabilityDate = ctx.releaseDate;
  }
  return { availability, availabilityDate };
}

// ── The graph input (settings + the page's sibling reads) ──────────────────────────────────

export type PdpBreadcrumb = {
  readonly name: string;
  /** Absolute URL — null on the last (current-page) crumb. */
  readonly item: string | null;
};

/**
 * The second `buildPdpJsonLd` argument. Beyond config (`brandName`, `siteUrl`, the injected
 * clock) it carries the page facts the `PdpView` deliberately does not: media, taxonomy,
 * description, breadcrumb — all read in the SAME request by the page's existing reads
 * (SEO-015; no second query). Flagged: the phase file called this `SeoSettings` and this
 * file keeps the name, but it is settings + sibling-read data, not Setting rows alone.
 */
export type SeoSettings = {
  /** `{{BRAND}}` — from `Setting`/config (D3). Never a literal in core/. */
  readonly brandName: string;
  readonly siteUrl: string;
  /** Injected clock — `priceValidUntil` and the MADE_TO_ORDER `availabilityDate`. */
  readonly today: Date;
  /** Absolute image URLs, the Media role shots in `position` order, HERO first, videos excluded (§17.11.3). */
  readonly images: readonly string[];
  /** `Product.descriptionHtml`, raw — stripped to plain text (≤ 5,000 chars) here. */
  readonly descriptionHtml: string | null;
  /** The Category path, e.g. `"Gond > Birds and Beasts"`. */
  readonly categoryPath: string | null;
  /** The `material` Tag UI labels. */
  readonly materialLabels: readonly string[];
  /** The `colour-family` Tag UI labels. */
  readonly colourFamilyLabels: readonly string[];
  readonly countryOfOrigin: string | null;
  readonly publishedAt: Date | null;
  /** The two canon-named facts — `isFamilyFriendly` derives from `requiresUnderThreeWarning` (TSG-03), never a Tag. */
  readonly safetyFacts: ToySafetyFacts;
  readonly breadcrumbs: readonly PdpBreadcrumb[];
  /** The static transit adapter's IN range — `shippingDetails.transitTime`. Null omits `shippingDetails`' transit leg honestly. */
  readonly transit: TransitRange | null;
  /** ISO country the shipping + return policy are written for (default IN; US for the USD launch). */
  readonly market?: string;
};

// ── Helpers ────────────────────────────────────────────────────────────────────────────────

/** §17.11.3: `descriptionHtml` stripped to text, ≤ 5,000 chars. */
export function stripHtmlToText(html: string): string {
  const text = html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 5000 ? text.slice(0, 5000) : text;
}

/**
 * §17.11.4 `variesBy` — ONLY schema.org's supported values, mapped from the closed variant
 * axes; an axis that does not map is OMITTED, never invented. `frame` maps to `material`
 * (§17.11.4's own reading of framed/unframed). An axis counts only when it actually varies
 * (≥ 2 distinct values across the visible variants).
 */
const AXIS_TO_VARIES_BY: Readonly<Record<string, string>> = {
  size: 'https://schema.org/size',
  color: 'https://schema.org/color',
  colour: 'https://schema.org/color',
  material: 'https://schema.org/material',
  frame: 'https://schema.org/material',
  pattern: 'https://schema.org/pattern',
};

function variesByOf(variants: readonly PdpVariantView[]): readonly string[] {
  const valuesByAxis = new Map<string, Set<string>>();
  for (const variant of variants) {
    const options = variant.optionValuesJson;
    if (typeof options !== 'object' || options === null || Array.isArray(options)) continue;
    for (const [axis, value] of Object.entries(options)) {
      if (typeof value !== 'string') continue;
      const set = valuesByAxis.get(axis) ?? new Set<string>();
      set.add(value);
      valuesByAxis.set(axis, set);
    }
  }
  const urls = new Set<string>();
  for (const [axis, values] of valuesByAxis) {
    const mapped = AXIS_TO_VARIES_BY[axis];
    if (mapped !== undefined && values.size >= 2) urls.add(mapped);
  }
  return [...urls].sort();
}

/** Width/height/depth (`CMT`) and weight (`GRM`) — mm in storage, cm in markup, ONLY through 10B's `mmToCm`. */
function dimensionProperties(variant: PdpVariantView): Record<string, JsonLdValue> {
  const properties: Record<string, JsonLdValue> = {};
  const dims = parseDimensionsMm(variant.dimensionsMmJson);
  if (dims !== null) {
    const quantitative = (mm: number): JsonLdNode => ({
      '@type': 'QuantitativeValue',
      // mmToCm returns the 1-dp decimal STRING (schema.org accepts Text here); converting
      // it to a JSON number would need a float path this directory bans (AC 5).
      value: mmToCm(mm),
      unitCode: 'CMT',
    });
    properties['width'] = quantitative(dims.w);
    properties['height'] = quantitative(dims.h);
    // The §7.13.3 display rule, mirrored: a sub-5 mm depth (an unframed sheet) is omitted.
    if (dims.d >= DEPTH_TRIVIAL_UNDER_MM) properties['depth'] = quantitative(dims.d);
  }
  if (variant.weightGrams > 0) {
    properties['weight'] = {
      '@type': 'QuantitativeValue',
      value: variant.weightGrams,
      unitCode: 'GRM',
    };
  }
  return properties;
}

// ── The return policy (§17.11.3 / FR-PDP-006) ───────────────────────────────────────────────

/**
 * The ONE `MerchantReturnPolicy` node in the system (phase 10D built it inline in the Offer;
 * phase 12D lifts it here so `/pages/returns` reuses it verbatim — AC 8: "open phase 10's
 * emitter and reuse it. Do not write a second one"). `returnWindowDays` is the
 * `Setting.returnWindowDays` row read at render — never a hard-coded 14. Both callers (the
 * PDP Offer and the `/pages/returns` route) pass the value from the SAME Setting, so the two
 * markups can never quote different windows.
 */
export function buildMerchantReturnPolicy(returnWindowDays: number, market = 'IN'): JsonLdNode {
  return {
    '@type': 'MerchantReturnPolicy',
    applicableCountry: market,
    returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
    merchantReturnDays: returnWindowDays,
    returnMethod: 'https://schema.org/ReturnByMail',
  };
}

// ── The graph ──────────────────────────────────────────────────────────────────────────────

export function buildPdpJsonLd(view: PdpView, settings: SeoSettings): JsonLdGraph {
  const origin = siteOrigin(settings.siteUrl);
  const canonicalUrl = `${origin}/products/${view.product.slug}`;
  const productId = `${canonicalUrl}#product`;
  const sellerRef: JsonLdNode = { '@id': organizationId(settings.siteUrl) };
  const sold = view.product.availabilityType === 'SOLD_ARCHIVED';

  /**
   * MADE_TO_ORDER month-full detection from the view itself: `resolveAvailability` sets the
   * WARNING tone exactly (and only) when the promised MTO month is a later month than
   * today's — the same `monthStart` the badge, the CTA and the promise share, so the
   * `availabilityDate` can never contradict them.
   */
  const hasCapacityThisMonth = view.availability.badgeTone !== 'WARNING';

  const offerFor = (variant: PdpVariantView, url: string): JsonLdNode | null => {
    // Rule 11: a non-positive price is forbidden at the DB, the domain and the UI. If one
    // ever reaches this point, the Offer is NOT emitted (the caller reports it) — a lie
    // about a price is worse than a missing offer.
    if (variant.price.minor <= 0n) return null;

    const { availability, availabilityDate } = toSchemaAvailability(view.product.availabilityType, {
      quantity: variant.available,
      hasCapacityThisMonth,
      allocationRemaining: variant.available,
      releaseDate: view.product.releaseDate,
      leadTimeDays: view.product.leadTimeDays,
      today: settings.today,
    });

    const offer: Record<string, JsonLdValue> = {
      '@type': 'Offer',
      url,
      price: toDecimalString(variant.price), // core/money — the ONE bigint→decimal-string path
      priceCurrency: variant.price.currency,
      availability,
      itemCondition: 'https://schema.org/NewCondition',
      seller: sellerRef,
      // §17.11.3: shippingDetails and hasMerchantReturnPolicy are ALWAYS present — they
      // unlock the shipping/returns annotations. `shippingRate` is omitted (no shipping
      // Settings exist until phase 21 — omit rather than invent).
      shippingDetails: shippingDetailsFor(view.product.leadTimeDays, settings.transit, settings.market),
      // `Setting.returnWindowDays`, on the view from the same single round trip — never a
      // hard-coded 14 (FR-PDP-006). The SAME builder serves `/pages/returns` (phase 12D
      // AC 8), so the PDP Offer and the policy page can never quote different windows.
      hasMerchantReturnPolicy: buildMerchantReturnPolicy(view.returnWindowDays, settings.market),
    };
    if (availabilityDate !== null) {
      // §17.11.3's `availability_date`, emitted as schema.org's `availabilityStarts`
      // (the JSON-LD property for a BackOrder/PreOrder date — flagged assumption).
      offer['availabilityStarts'] = availabilityDate;
    }
    if (!sold) {
      // §17.11.3: today + 365, computed at render; dropped ENTIRELY on SOLD_ARCHIVED.
      offer['priceValidUntil'] = isoDateOfEpochDay(istEpochDay(settings.today) + 365);
    }
    return offer;
  };

  /** The SEO-009 merchant-listing identity set + the cheap Recommended properties. */
  const identityProperties = (): Record<string, JsonLdValue> => {
    const properties: Record<string, JsonLdValue> = {
      name: view.product.title,
      image: [...settings.images],
      brand: { '@type': 'Brand', name: settings.brandName },
      // TSG-03: derived from the two canon-named facts via core/catalog/safety — NEVER the
      // withdrawn under-3 care Tag (§17.11.3 names the Tag as the source; canon wins).
      isFamilyFriendly: !requiresUnderThreeWarning(settings.safetyFacts),
    };
    const description =
      settings.descriptionHtml === null ? '' : stripHtmlToText(settings.descriptionHtml);
    if (description !== '') properties['description'] = description;
    if (settings.categoryPath !== null && settings.categoryPath !== '') {
      properties['category'] = settings.categoryPath;
    }
    if (settings.materialLabels.length > 0) {
      properties['material'] = settings.materialLabels.join(', ');
    }
    if (settings.colourFamilyLabels.length > 0) {
      properties['color'] = settings.colourFamilyLabels.join(', ');
    }
    if (settings.countryOfOrigin !== null && settings.countryOfOrigin !== '') {
      properties['countryOfOrigin'] = settings.countryOfOrigin;
    }
    if (settings.publishedAt !== null) {
      properties['validFrom'] = isoDateOfEpochDay(istEpochDay(settings.publishedAt));
    }
    return properties;
  };

  const nodes: JsonLdNode[] = [];
  const visibleVariants = view.variants;

  if (visibleVariants.length > 1) {
    // §17.11.4 / SEO-26: the single-page ProductGroup model — one group, one Product node
    // per visible variant inside `hasVariant`, NO standalone parent Product, NEVER an
    // AggregateOffer. The group's url is the BARE canonical (SEO-016).
    const variantNodes: JsonLdNode[] = visibleVariants.map((variant) => {
      const variantUrl = `${canonicalUrl}?variant=${variant.variantSlug}`;
      const node: Record<string, JsonLdValue> = {
        '@type': 'Product',
        '@id': `${canonicalUrl}#variant-${variant.variantSlug}`,
        ...identityProperties(),
        // The variant node's own name — product title + the variant's stored label, joined
        // by an em dash written as an escape (repo trap #5: no raw invisible/typographic
        // bytes in source). Minimal invention, flagged; a bare "Oak frame" is not a name.
        name: `${view.product.title} \u2014 ${variant.title}`,
        sku: variant.sku, // our ONLY real identifier (§17.11.4) — per variant, always
        url: variantUrl,
        inProductGroupWithID: view.product.id,
        ...dimensionProperties(variant),
      };
      const offer = offerFor(variant, variantUrl);
      if (offer !== null) node['offers'] = offer;
      return node;
    });

    const group: Record<string, JsonLdValue> = {
      '@type': 'ProductGroup',
      '@id': productId,
      ...identityProperties(),
      url: canonicalUrl, // the bare canonical — never a `?variant=` URL (SEO-016 / SEO-26)
      productGroupID: view.product.id,
      hasVariant: variantNodes,
    };
    const variesBy = variesByOf(visibleVariants);
    if (variesBy.length > 0) group['variesBy'] = variesBy;
    nodes.push(group);
  } else {
    // One visible variant (the hidden Default): one Product node, NO ProductGroup.
    const variant = visibleVariants[0] ?? null;
    const node: Record<string, JsonLdValue> = {
      '@type': 'Product',
      '@id': productId,
      ...identityProperties(),
      url: canonicalUrl,
      ...(variant === null ? {} : { sku: variant.sku, ...dimensionProperties(variant) }),
    };
    // `productID` — `Piece.pieceCode`, one-of-ones only (§17.11.3; a genuinely unique
    // serial). A SOLD_ARCHIVED Piece keeps its code — provenance survives the sale.
    if (view.pieceCode !== null) node['productID'] = view.pieceCode;
    const offer = variant === null ? null : offerFor(variant, canonicalUrl);
    if (offer !== null) node['offers'] = offer;
    nodes.push(node);
  }

  // BreadcrumbList — matching the visible trail exactly (SEO-014).
  nodes.push({
    '@type': 'BreadcrumbList',
    '@id': `${canonicalUrl}#breadcrumb`,
    itemListElement: settings.breadcrumbs.map((crumb, index) => {
      const item: Record<string, JsonLdValue> = {
        '@type': 'ListItem',
        position: index + 1,
        name: crumb.name,
      };
      if (crumb.item !== null) item['item'] = crumb.item;
      return item;
    }),
  });

  // The Organization node — §2.1's minimal shape, emitted ONCE in the same graph so the
  // `seller` `@id` references resolve (AC 4). Built by the ONE organization builder.
  nodes.push(buildOrganizationNode({ brandName: settings.brandName, siteUrl: settings.siteUrl }));

  return {
    '@context': 'https://schema.org',
    '@graph': nodes,
  };
}

function shippingDetailsFor(
  leadTimeDays: number,
  transit: TransitRange | null,
  market = 'IN',
): JsonLdNode {
  const deliveryTime: Record<string, JsonLdValue> = {
    '@type': 'ShippingDeliveryTime',
    // `handlingTime` = `Product.leadTimeDays` (§17.11.3): the dispatch rule consumes the
    // full lead time before rolling forward, so min = max = leadTimeDays is the honest
    // single number we have (flagged assumption).
    handlingTime: {
      '@type': 'QuantitativeValue',
      minValue: leadTimeDays,
      maxValue: leadTimeDays,
      unitCode: 'DAY',
    },
  };
  if (transit !== null) {
    deliveryTime['transitTime'] = {
      '@type': 'QuantitativeValue',
      minValue: transit.minDays,
      maxValue: transit.maxDays,
      unitCode: 'DAY',
    };
  }
  return {
    '@type': 'OfferShippingDetails',
    shippingDestination: { '@type': 'DefinedRegion', addressCountry: market },
    // US studio: shipping within the US is free (published on /pages/shipping and the FAQ).
    ...(market === 'US'
      ? { shippingRate: { '@type': 'MonetaryAmount', value: 0, currency: 'USD' } }
      : {}),
    deliveryTime,
  };
}
