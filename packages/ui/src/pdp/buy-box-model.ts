import type {
  AvailabilityView,
  CtaState,
  DeliveryPromise,
  Money,
  PdpVariantView,
  PdpView,
} from '@repo/core';
import { resolveAvailability } from '@repo/core';

import { WITHDRAWN_LINE } from './sold-state';

/**
 * The buy box's serialisable view model (phase 9c §2.4). Built ON THE SERVER, once per
 * request, from the ONE `getPdpView` read (AC-PDP-02) — then handed across the client
 * boundary so variant selection updates every surface FROM THE ALREADY-LOADED PAYLOAD:
 * no fetch, no navigation, no re-derivation in the browser (phase 9c §1.1.2).
 *
 * Never trust the client (constraint 1): the client picks a `variantSlug` and NOTHING
 * else. Every price, badge, sub-line, CTA and quantity ceiling in this model was resolved
 * server-side by `core/catalog`'s `resolveAvailability` — the client only chooses which
 * pre-resolved snapshot to show. No price, `available` or `quantityMax` is ever read back
 * from the DOM or a query param.
 */

/** §7.7.2: the closed axis list. No free-text axis names, ever. */
export const VARIANT_AXES = ['size', 'colour', 'frame', 'yarn-weight'] as const;
export type VariantAxisName = (typeof VARIANT_AXES)[number];

export const AXIS_LABELS: Readonly<Record<VariantAxisName, string>> = {
  size: 'Size',
  colour: 'Colour',
  frame: 'Frame',
  'yarn-weight': 'Yarn weight',
};

export type BuyBoxAxis = {
  readonly name: VariantAxisName;
  readonly label: string;
  /** Distinct values in variant `position` order — §7.7.2's ascending physical order. */
  readonly values: readonly string[];
};

/** One variant's pre-resolved buy-box state — everything selection swaps in, atomically. */
export type BuyBoxVariantSnapshot = {
  readonly variantSlug: string;
  readonly sku: string;
  readonly title: string;
  /** The variant's closed-axis option values (`{size: '30 x 40 cm', frame: 'Unframed'}`). */
  readonly options: Readonly<Partial<Record<VariantAxisName, string>>>;
  readonly price: Money;
  readonly compareAtPrice: Money | null;
  readonly pieceCode: string | null;
  /** The canon §5.1 row for THIS variant's stock — resolved server-side, never in the client. */
  readonly availability: AvailabilityView;
  /** §7.6's promise for this variant: the product-level promise, or NONE when unpurchasable. */
  readonly deliveryPromise: DeliveryPromise;
};

export type BuyBoxModel = {
  readonly slug: string;
  readonly title: string;
  readonly sold: boolean;
  /** §11.7.1's withdrawn-without-a-sale sentence when sold with no recorded `soldAt`. */
  readonly soldSubLineOverride: string | null;
  readonly axes: readonly BuyBoxAxis[];
  /** §2.1: hidden entirely for a single `isDefault` variant with no option values. */
  readonly showSelector: boolean;
  readonly snapshots: readonly BuyBoxVariantSnapshot[];
  /** §7-local FR-PDP-014's server-side resolution — the client only REFLECTS it. */
  readonly initialVariantSlug: string | null;
  /** The nothing-selected presentation (9b's exact shapes, preserved). */
  readonly unselected: {
    readonly availability: AvailabilityView;
    readonly deliveryPromise: DeliveryPromise;
    readonly price: Money;
    readonly compareAtPrice: Money | null;
    readonly range: { readonly min: Money; readonly max: Money } | null;
  };
};

const NO_PROMISE: DeliveryPromise = { kind: 'NONE' };

function isAxisName(key: string): key is VariantAxisName {
  return (VARIANT_AXES as readonly string[]).includes(key);
}

/** §7.7.2: only the four closed axis names survive; anything else in the JSON is ignored. */
export function closedOptionsOf(
  optionValuesJson: unknown,
): Partial<Record<VariantAxisName, string>> {
  if (optionValuesJson === null || typeof optionValuesJson !== 'object') return {};
  const out: Partial<Record<VariantAxisName, string>> = {};
  for (const [key, value] of Object.entries(optionValuesJson as Record<string, unknown>)) {
    if (isAxisName(key) && typeof value === 'string' && value !== '') out[key] = value;
  }
  return out;
}

function axesOf(variants: readonly PdpVariantView[]): readonly BuyBoxAxis[] {
  const axes: BuyBoxAxis[] = [];
  for (const name of VARIANT_AXES) {
    const values: string[] = [];
    for (const variant of variants) {
      const value = closedOptionsOf(variant.optionValuesJson)[name];
      if (value !== undefined && !values.includes(value)) values.push(value);
    }
    if (values.length > 0) axes.push({ name, label: AXIS_LABELS[name], values });
  }
  return axes;
}

/** 9b's §7.4.1 rule, verbatim: selected → exact; else default + honest min–max range. */
function unselectedPriceOf(view: PdpView): BuyBoxModel['unselected'] {
  const fallback = view.variants.find((variant) => variant.isDefault) ?? view.variants[0];
  /* v8 ignore next 3 — the repository never returns an empty variant list (0007). */
  if (fallback === undefined) {
    throw new Error(
      `Product "${view.product.slug}" has no variants — a repository invariant broke.`,
    );
  }
  let min = view.variants[0]?.price ?? fallback.price;
  let max = min;
  for (const variant of view.variants) {
    if (variant.price.minor < min.minor) min = variant.price;
    if (variant.price.minor > max.minor) max = variant.price;
  }
  const range = min.minor === max.minor ? null : { min, max };
  return {
    availability: view.availability,
    deliveryPromise: view.deliveryPromise,
    price: fallback.price,
    compareAtPrice: range === null ? fallback.compareAtPrice : null,
    range,
  };
}

/**
 * Build the model. `fallbackDeliveryPromise` is the purchasable-variant promise for the one
 * edge the single read cannot cover: when the SELECTED variant is out of stock the view's
 * own promise is `NONE`, yet switching to an in-stock sibling must still show its dates —
 * the page resolves that promise server-side (see the route) and passes it here. `today` is
 * injected for determinism; it is only consulted on paths this builder does not take
 * (MADE_TO_ORDER reuses the view's already-resolved projection wholesale).
 */
export function buildBuyBoxModel(
  view: PdpView,
  fallbackDeliveryPromise: DeliveryPromise | null = null,
  today: Date = new Date(),
): BuyBoxModel {
  const { product } = view;
  const sold = product.availabilityType === 'SOLD_ARCHIVED';
  const isMto = product.availabilityType === 'MADE_TO_ORDER';
  const axes = axesOf(view.variants);
  const selectedSlug = view.selectedVariant?.variantSlug ?? null;

  // §7.6.2: the product-level promise every PURCHASABLE variant shares — the promise's
  // inputs (leadTimeDays, releaseDate, closures, buffer, transit) are all product- or
  // shop-level; only `isPurchasable` varies by variant (delivery-promise.ts §2.2).
  const purchasablePromise: DeliveryPromise = view.availability.isPurchasable
    ? view.deliveryPromise
    : (fallbackDeliveryPromise ?? NO_PROMISE);

  const releaseDate =
    product.releaseDate === null ? null : new Date(`${product.releaseDate}T00:00:00Z`);

  const snapshots: BuyBoxVariantSnapshot[] = view.variants.map((variant) => {
    let availability: AvailabilityView;
    let deliveryPromise: DeliveryPromise;
    if (variant.variantSlug === selectedSlug || isMto) {
      // The selected variant IS the server's resolved view (consistency by construction,
      // AC-PDP-02). MADE_TO_ORDER reads capacity, never stock, so every variant shares
      // the one resolved projection — the capacity ledger is product-level (phase 9a §2.3).
      availability = view.availability;
      deliveryPromise = view.deliveryPromise;
    } else {
      // The same pure §5.1 projection the repository ran, over THIS variant's stock row —
      // core/'s one implementation, executed on the server at render time (constraint 1).
      availability = resolveAvailability({
        availabilityType: product.availabilityType,
        quantity: variant.quantity,
        reservedQuantity: variant.reservedQuantity,
        batchSize: product.batchSize,
        edition:
          view.edition === null
            ? null
            : {
                editionSize: view.edition.editionSize,
                editionNumber: view.edition.editionNumber,
                availableCount: view.edition.availableCount,
              },
        capacity: null, // never MADE_TO_ORDER on this branch
        releaseDate,
        soldAt: product.soldAt,
        today,
      });
      deliveryPromise = availability.isPurchasable ? purchasablePromise : NO_PROMISE;
    }
    return {
      variantSlug: variant.variantSlug,
      sku: variant.sku,
      title: variant.title,
      options: closedOptionsOf(variant.optionValuesJson),
      price: variant.price,
      compareAtPrice: variant.compareAtPrice,
      pieceCode: variant.pieceCode,
      availability,
      deliveryPromise,
    };
  });

  const only = view.variants.length === 1 ? view.variants[0] : undefined;
  const showSelector = !(
    only !== undefined &&
    only.isDefault &&
    Object.keys(closedOptionsOf(only.optionValuesJson)).length === 0
  );

  return {
    slug: product.slug,
    title: product.title,
    sold,
    soldSubLineOverride: sold && product.soldAt === null ? WITHDRAWN_LINE : null,
    axes,
    showSelector: showSelector && axes.length > 0,
    snapshots,
    initialVariantSlug: selectedSlug,
    unselected: unselectedPriceOf(view),
  };
}

/** The sticky bar's per-variant slice (§7.29): price + the CTA in its current state. */
export type StickyBarVariant = {
  readonly variantSlug: string;
  readonly title: string;
  readonly price: Money;
  readonly cta: CtaState;
};

export function stickyBarVariantsOf(model: BuyBoxModel): readonly StickyBarVariant[] {
  return model.snapshots.map((snapshot) => ({
    variantSlug: snapshot.variantSlug,
    title: snapshot.title,
    price: snapshot.price,
    cta: snapshot.availability.cta,
  }));
}
