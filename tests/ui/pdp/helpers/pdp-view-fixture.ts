import type { AvailabilityInput, PdpVariantView, PdpView } from '@repo/core';
import { composeDeliveryPromise, money, resolveAvailability } from '@repo/core';

/**
 * Phase 9c test fixtures — PdpViews driven by the REAL projections (`resolveAvailability` /
 * `composeDeliveryPromise`), never hand-built views whose strings could drift from core
 * (the 9b buy-box.test.tsx doctrine, lifted into a helper the 9c suites share).
 */

export const TODAY = new Date(Date.UTC(2026, 6, 10)); // 10 Jul 2026 (IST civil date)

export function makeVariant(overrides: Partial<PdpVariantView> = {}): PdpVariantView {
  const quantity = overrides.quantity ?? 2;
  const reservedQuantity = overrides.reservedQuantity ?? 0;
  return {
    id: '0198bbbb-0000-7000-8000-000000000001',
    variantSlug: 'indigo-small',
    sku: 'PK-TST-001',
    title: 'Indigo, small',
    position: 0,
    isDefault: true,
    optionValuesJson: null,
    weightGrams: 120,
    dimensionsMmJson: { w: 300, h: 400, d: 2 },
    price: money(520_000n, 'INR'),
    compareAtPrice: null,
    quantity,
    reservedQuantity,
    available: Math.max(0, quantity - reservedQuantity),
    trackInventory: true,
    pieceCode: null,
    isSelected: false,
    ...overrides,
  };
}

/**
 * A PdpView whose `availability`/`deliveryPromise` are resolved by core/ from the SELECTED
 * (or default) variant's stock row — exactly the repository's construction.
 */
export function makePdpView(input: {
  readonly availabilityType?: AvailabilityInput['availabilityType'];
  readonly variants: readonly PdpVariantView[];
  readonly selectedVariant?: PdpVariantView | null;
  readonly batchSize?: number | null;
  readonly soldAt?: Date | null;
}): PdpView {
  const availabilityType = input.availabilityType ?? 'LIMITED_STOCK';
  const soldAt = input.soldAt ?? null;
  const selected =
    input.selectedVariant === undefined
      ? (input.variants.find((variant) => variant.isSelected) ?? null)
      : input.selectedVariant;
  const projectionVariant =
    selected ?? input.variants.find((variant) => variant.isDefault) ?? input.variants[0];
  if (projectionVariant === undefined) throw new Error('fixture needs >= 1 variant');

  const availability = resolveAvailability({
    availabilityType,
    quantity: projectionVariant.quantity,
    reservedQuantity: projectionVariant.reservedQuantity,
    batchSize: input.batchSize ?? null,
    edition: null,
    capacity: null,
    releaseDate: null,
    soldAt,
    today: TODAY,
  });
  const deliveryPromise = composeDeliveryPromise({
    availabilityType,
    leadTimeDays: 2,
    leadTimeWhy: null,
    releaseDate: null,
    capacity: null,
    isPurchasable: availability.isPurchasable,
    today: TODAY,
    closures: [],
    bufferDays: 2,
    transit: { minDays: 3, maxDays: 7 },
  });

  return {
    product: {
      id: '0198bbbb-0000-7000-8000-000000000099',
      slug: 'test-print-run',
      title: 'A Test Print Run',
      subtitle: 'Two colours, two sizes',
      availabilityType,
      leadTimeDays: 2,
      leadTimeWhy: null,
      capacitySlotsPerMonth: null,
      releaseDate: null,
      soldAt,
      batchSize: input.batchSize ?? null,
    },
    variants: input.variants,
    selectedVariant: selected,
    edition: null,
    pieceCode: projectionVariant.pieceCode,
    availability,
    deliveryPromise,
    // Phase 10a: FR-PDP-006 — the fixture value the returns/variance strings interpolate.
    returnWindowDays: 14,
  };
}

/**
 * The §7.7.3 acceptance fixture: colour × size, four combinations, three real variants —
 * `Indigo Large` exists but is OUT OF STOCK; `Plum Large` DOES NOT EXIST (the PRD's own
 * "Indigo, sold out" / "Plum, not made in Large" pair, pinned verbatim).
 */
export function makeColourSizeVariants(): readonly PdpVariantView[] {
  return [
    makeVariant({
      id: '0198bbbb-0000-7000-8000-000000000011',
      variantSlug: 'indigo-small',
      sku: 'PK-TST-IS',
      title: 'Indigo, small',
      position: 0,
      isDefault: true,
      optionValuesJson: { colour: 'Indigo', size: 'Small' },
      price: money(520_000n, 'INR'),
      quantity: 2,
      reservedQuantity: 0,
    }),
    makeVariant({
      id: '0198bbbb-0000-7000-8000-000000000012',
      variantSlug: 'indigo-large',
      sku: 'PK-TST-IL',
      title: 'Indigo, large',
      position: 1,
      isDefault: false,
      optionValuesJson: { colour: 'Indigo', size: 'Large' },
      price: money(880_000n, 'INR'),
      quantity: 0,
      reservedQuantity: 0,
    }),
    makeVariant({
      id: '0198bbbb-0000-7000-8000-000000000013',
      variantSlug: 'plum-small',
      sku: 'PK-TST-PS',
      title: 'Plum, small',
      position: 2,
      isDefault: false,
      optionValuesJson: { colour: 'Plum', size: 'Small' },
      price: money(540_000n, 'INR'),
      quantity: 1,
      reservedQuantity: 0,
    }),
  ];
}
