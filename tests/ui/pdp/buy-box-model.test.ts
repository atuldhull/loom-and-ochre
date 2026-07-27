import { buildBuyBoxModel, closedOptionsOf } from '@repo/ui';
import { resolveAvailability } from '@repo/core';
import { describe, expect, it } from 'vitest';

import {
  makeColourSizeVariants,
  makePdpView,
  makeVariant,
  TODAY,
} from './helpers/pdp-view-fixture';

/**
 * Phase 9c — the server-side buy-box model (buy-box-model.ts). The client swaps snapshots;
 * these tests pin that every snapshot is EXACTLY what the server would have rendered for
 * that variant (constraint 1: the client picks a slug and nothing else).
 */

describe('buildBuyBoxModel — snapshot parity with the one server read (AC-PDP-02)', () => {
  it('given the selected variant, then its snapshot IS the view projection — identical, not re-derived', () => {
    const view = makePdpView({
      variants: makeColourSizeVariants().map((v) =>
        v.variantSlug === 'indigo-small' ? { ...v, isSelected: true } : v,
      ),
    });
    const model = buildBuyBoxModel(view, null, TODAY);
    const selected = model.snapshots.find((s) => s.variantSlug === 'indigo-small');
    expect(selected?.availability).toBe(view.availability);
    expect(selected?.deliveryPromise).toBe(view.deliveryPromise);
    expect(model.initialVariantSlug).toBe('indigo-small');
  });

  it("given a NON-selected variant, then its snapshot equals core/`resolveAvailability` over that variant's own stock row", () => {
    const view = makePdpView({
      variants: makeColourSizeVariants().map((v) =>
        v.variantSlug === 'indigo-small' ? { ...v, isSelected: true } : v,
      ),
    });
    const model = buildBuyBoxModel(view, null, TODAY);
    const oos = model.snapshots.find((s) => s.variantSlug === 'indigo-large');
    const expected = resolveAvailability({
      availabilityType: 'LIMITED_STOCK',
      quantity: 0,
      reservedQuantity: 0,
      batchSize: null,
      edition: null,
      capacity: null,
      releaseDate: null,
      soldAt: null,
      today: TODAY,
    });
    expect(oos?.availability).toEqual(expected);
    // D1: M1 is enquiry-only — even the out-of-stock snapshot's CTA is the enquiry CTA (the §7.8
    // row-7 waitlist returns with phase 41). No stepper, no promise.
    expect(oos?.availability.cta.kind).toBe('ENQUIRE');
    expect(oos?.availability.showQuantityStepper).toBe(false);
    expect(oos?.deliveryPromise).toEqual({ kind: 'NONE' });
  });

  it("given a purchasable sibling, then it shares the view's product-level promise (only isPurchasable varies)", () => {
    const view = makePdpView({
      variants: makeColourSizeVariants().map((v) =>
        v.variantSlug === 'indigo-small' ? { ...v, isSelected: true } : v,
      ),
    });
    const model = buildBuyBoxModel(view, null, TODAY);
    const sibling = model.snapshots.find((s) => s.variantSlug === 'plum-small');
    expect(sibling?.deliveryPromise).toBe(view.deliveryPromise);
  });

  it('given an OUT-OF-STOCK selection (?variant= on a qty-0 variant), then purchasable siblings read the FALLBACK promise the page resolved', () => {
    const view = makePdpView({
      variants: makeColourSizeVariants().map((v) =>
        v.variantSlug === 'indigo-large' ? { ...v, isSelected: true } : v,
      ),
    });
    expect(view.deliveryPromise).toEqual({ kind: 'NONE' }); // the view's own promise is NONE
    const fallback = {
      kind: 'SHIPS_BY',
      shipBy: new Date(Date.UTC(2026, 6, 13)),
      arriveFrom: new Date(Date.UTC(2026, 6, 18)),
      arriveTo: new Date(Date.UTC(2026, 6, 24)),
    } as const;
    const model = buildBuyBoxModel(view, fallback, TODAY);
    expect(model.snapshots.find((s) => s.variantSlug === 'plum-small')?.deliveryPromise).toBe(
      fallback,
    );
    expect(model.snapshots.find((s) => s.variantSlug === 'indigo-large')?.deliveryPromise).toEqual({
      kind: 'NONE',
    });
  });
});

describe('buildBuyBoxModel — the selector visibility rule (§2.1)', () => {
  it('given exactly one isDefault variant with no option values, then showSelector is false', () => {
    const only = makeVariant({ isSelected: true });
    const model = buildBuyBoxModel(
      makePdpView({ variants: [only], selectedVariant: only }),
      null,
      TODAY,
    );
    expect(model.showSelector).toBe(false);
    expect(model.axes).toEqual([]);
  });

  it('given multi-variant options, then the axes come out in the closed §7.7.2 order with values in position order', () => {
    const view = makePdpView({ variants: makeColourSizeVariants() });
    const model = buildBuyBoxModel(view, null, TODAY);
    expect(model.showSelector).toBe(true);
    expect(model.axes.map((axis) => axis.name)).toEqual(['size', 'colour']);
    expect(model.axes[0]?.values).toEqual(['Small', 'Large']);
    expect(model.axes[1]?.values).toEqual(['Indigo', 'Plum']);
  });
});

describe("closedOptionsOf — §7.7.2's closed axis list", () => {
  it('given a JSON with a free-text axis, then only the four closed names survive', () => {
    expect(
      closedOptionsOf({ size: '30 x 40 cm', finish: 'matte', frame: 'Oak frame', colour: 7 }),
    ).toEqual({ size: '30 x 40 cm', frame: 'Oak frame' });
    expect(closedOptionsOf(null)).toEqual({});
    expect(closedOptionsOf('junk')).toEqual({});
  });
});

describe('buildBuyBoxModel — the unselected price shapes (§7.4.1, preserved from 9b)', () => {
  it('given differing prices and no selection, then the honest min–max range with no compare-at', () => {
    const view = makePdpView({ variants: makeColourSizeVariants(), selectedVariant: null });
    const model = buildBuyBoxModel(view, null, TODAY);
    expect(model.unselected.range?.min.minor).toBe(520_000n);
    expect(model.unselected.range?.max.minor).toBe(880_000n);
    expect(model.unselected.compareAtPrice).toBeNull();
    expect(model.initialVariantSlug).toBeNull();
  });

  it("given uniform prices, then no range — the default variant's exact price", () => {
    const a = makeVariant({ variantSlug: 'a', optionValuesJson: { size: 'A' } });
    const b = makeVariant({
      id: '0198bbbb-0000-7000-8000-000000000021',
      variantSlug: 'b',
      isDefault: false,
      optionValuesJson: { size: 'B' },
    });
    const model = buildBuyBoxModel(
      makePdpView({ variants: [a, b], selectedVariant: null }),
      null,
      TODAY,
    );
    expect(model.unselected.range).toBeNull();
    expect(model.unselected.price.minor).toBe(520_000n);
  });
});
