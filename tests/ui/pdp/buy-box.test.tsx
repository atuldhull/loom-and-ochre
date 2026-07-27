import type { AvailabilityInput, PdpVariantView, PdpView } from '@repo/core';
import { BADGE_COPY, composeDeliveryPromise, money, resolveAvailability } from '@repo/core';
import { BuyBox, CoaPromise, WITHDRAWN_LINE } from '@repo/ui';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

/**
 * Phase 9b §6 — the buy box's branches, driven by REAL projections (`resolveAvailability` /
 * `composeDeliveryPromise` — never hand-built views whose strings could drift from core).
 * The sold branch is AC-PDP-03/04's unit half: zero add-to-cart controls in the DOM, struck
 * visible price, two link CTAs, the honest line both ways.
 */

const TODAY = new Date(Date.UTC(2026, 6, 10)); // 10 Jul 2026 (IST civil date)

function variant(overrides: Partial<PdpVariantView> = {}): PdpVariantView {
  return {
    id: '0198aaaa-0000-7000-8000-000000000001',
    variantSlug: 'rolled-cloth',
    sku: 'PK-KLM-001',
    title: 'Rolled cloth',
    position: 0,
    isDefault: true,
    optionValuesJson: null,
    weightGrams: 380,
    dimensionsMmJson: { w: 600, h: 900, d: 3 },
    price: money(3_800_000n, 'INR'),
    compareAtPrice: null,
    quantity: 1,
    reservedQuantity: 0,
    available: 1,
    trackInventory: true,
    pieceCode: 'LO-P-0031',
    isSelected: true,
    ...overrides,
  };
}

function makeView(
  availabilityInput: Partial<AvailabilityInput>,
  overrides: {
    variants?: readonly PdpVariantView[];
    selectedVariant?: PdpVariantView | null;
    soldAt?: Date | null;
    edition?: PdpView['edition'];
    pieceCode?: string | null;
  } = {},
): PdpView {
  const soldAt = overrides.soldAt ?? null;
  const availability = resolveAvailability({
    availabilityType: 'ONE_OF_A_KIND',
    quantity: 1,
    reservedQuantity: 0,
    batchSize: null,
    edition: null,
    capacity: null,
    releaseDate: null,
    soldAt,
    today: TODAY,
    ...availabilityInput,
  });
  const availabilityType = availabilityInput.availabilityType ?? 'ONE_OF_A_KIND';
  const deliveryPromise = composeDeliveryPromise({
    availabilityType,
    leadTimeDays: 3,
    leadTimeWhy: null,
    releaseDate: null,
    capacity: null,
    isPurchasable: availability.isPurchasable,
    today: TODAY,
    closures: [],
    bufferDays: 2,
    transit: { minDays: 3, maxDays: 7 },
  });
  const variants = overrides.variants ?? [variant()];
  return {
    product: {
      id: '0198aaaa-0000-7000-8000-000000000002',
      slug: 'the-churning-of-the-ocean',
      title: 'The Churning of the Ocean',
      subtitle: 'Samudra manthan in kalam pen work and natural dye',
      availabilityType,
      leadTimeDays: 3,
      leadTimeWhy: null,
      capacitySlotsPerMonth: null,
      releaseDate: null,
      soldAt,
      batchSize: null,
    },
    variants,
    selectedVariant:
      overrides.selectedVariant === undefined ? (variants[0] ?? null) : overrides.selectedVariant,
    edition: overrides.edition ?? null,
    pieceCode: overrides.pieceCode === undefined ? 'LO-P-0031' : overrides.pieceCode,
    availability,
    deliveryPromise,
    // Phase 10a: FR-PDP-006 — the value every returns/variance string interpolates.
    returnWindowDays: 14,
  };
}

describe('BuyBox — the enquiry branch (RELEASE-PLAN deviation D1: M1 is enquiry-only)', () => {
  it('given an available one-of-one, when rendered, then ONE enquiry CTA — a LINK to the contact page carrying the piece — and NO add-to-cart control anywhere', () => {
    const { container } = render(<BuyBox view={makeView({})} />);
    expect(container.querySelectorAll('[data-testid="add-to-cart"]')).toHaveLength(0);
    const enquiry = screen.getByTestId('enquiry-cta');
    expect(enquiry.tagName).toBe('A');
    expect(enquiry).toHaveAttribute('href', '/pages/contact?ref=the-churning-of-the-ocean');
    expect(enquiry).toHaveTextContent('Enquire about this piece');
  });

  it('given no whatsapp Setting, when rendered, then the enquiry CTA carries no wa.me link (absent when the Setting is absent)', () => {
    const { container } = render(<BuyBox view={makeView({})} />);
    expect(container.querySelectorAll('[data-testid="enquiry-whatsapp"]')).toHaveLength(0);
  });

  it('given a whatsapp number, when rendered, then a wa.me link is built from the Setting (never a literal)', () => {
    render(<BuyBox view={makeView({})} whatsappNumber="919876543210" />);
    const whatsapp = screen.getByTestId('enquiry-whatsapp');
    expect(whatsapp.tagName).toBe('A');
    expect(whatsapp.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/919876543210\?text=/);
  });

  it('given the buy box, when rendered, then exactly one <h1>, the ask target (id="ask") and the returns one-liner exist', () => {
    const { container } = render(<BuyBox view={makeView({})} />);
    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(container.querySelector('#ask')).not.toBeNull();
    expect(screen.getByTestId('returns-one-liner')).toHaveTextContent(
      '14 days, no questions asked.',
    );
  });

  it('given a delivery promise, when rendered, then the date line is present without interaction (NN-05)', () => {
    render(<BuyBox view={makeView({})} />);
    expect(screen.getByTestId('delivery-promise')).toHaveTextContent(/Ships by .+ arrives .+\./);
  });
});

describe('BuyBox — the sold branch (canon §5.2, §11.7, AC-PDP-03/04)', () => {
  const soldView = (soldAt: Date | null) =>
    makeView(
      { availabilityType: 'SOLD_ARCHIVED', quantity: 0, soldAt },
      { soldAt, selectedVariant: null, variants: [variant({ isSelected: false })] },
    );

  it('given a sold view, when rendered, then ZERO add-to-cart controls exist in the DOM — and zero <button>s of any kind', () => {
    const { container } = render(<BuyBox view={soldView(new Date(Date.UTC(2026, 2, 15)))} />);
    expect(container.querySelectorAll('[data-testid="add-to-cart"]')).toHaveLength(0);
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });

  it('given a sold view, when rendered, then the price is struck but VISIBLE and no delivery line renders', () => {
    const { container } = render(<BuyBox view={soldView(new Date(Date.UTC(2026, 2, 15)))} />);
    expect(container.querySelector('.ui-price--struck')).not.toBeNull();
    expect(container.textContent).toContain('₹38,000');
    expect(container.querySelector('[data-testid="delivery-promise"]')).toBeNull();
  });

  it('given a sold view, when rendered, then the recovery CTA is a single enquiry LINK to the contact page — no dead commission/waitlist route (D1)', () => {
    render(<BuyBox view={soldView(new Date(Date.UTC(2026, 2, 15)))} />);
    const enquiry = screen.getByTestId('enquiry-cta');
    expect(enquiry.tagName).toBe('A');
    expect(enquiry).toHaveAttribute('href', '/pages/contact?ref=the-churning-of-the-ocean');
    expect(enquiry).toHaveTextContent('Enquire about this piece');
    expect(screen.queryByTestId('commission-cta')).toBeNull();
    expect(screen.queryByTestId('waitlist-cta')).toBeNull();
  });

  it('given soldAt, when rendered, then the found-a-home line names the month; given NO soldAt, the §11.7.1 withdrawn line', () => {
    render(<BuyBox view={soldView(new Date(Date.UTC(2026, 2, 15)))} />);
    expect(screen.getByTestId('pdp-sub-line')).toHaveTextContent(
      'This one found a home in March 2026.',
    );
    render(<BuyBox view={soldView(null)} />);
    expect(screen.getAllByTestId('pdp-sub-line').at(-1)).toHaveTextContent(WITHDRAWN_LINE);
  });
});

describe('BuyBox — a variant out of stock, the Product not (D1: the CTA is still enquiry)', () => {
  it('given a selected out-of-stock LIMITED_STOCK variant, when rendered, then Sold badge, NO add-to-cart, an enquiry LINK', () => {
    const oos = variant({
      variantSlug: '30x40-cm-oak-frame',
      quantity: 0,
      available: 0,
      isDefault: false,
      pieceCode: null,
    });
    const view = makeView(
      { availabilityType: 'LIMITED_STOCK', quantity: 0, batchSize: null },
      { variants: [variant({ isSelected: false, pieceCode: null }), oos], selectedVariant: oos },
    );
    const { container } = render(<BuyBox view={view} />);
    expect(screen.getByTestId('pdp-badge')).toHaveTextContent(BADGE_COPY.badge.SOLD);
    expect(container.querySelectorAll('[data-testid="add-to-cart"]')).toHaveLength(0);
    const enquiry = screen.getByTestId('enquiry-cta');
    expect(enquiry.tagName).toBe('A');
    expect(enquiry).toHaveTextContent('Enquire about this piece');
    expect(screen.queryByTestId('notify-cta')).toBeNull();
  });
});

describe('BuyBox — the range and edition surfaces', () => {
  it('given no selection over differing prices, when rendered, then the en-dash range renders (9c drives selection)', () => {
    const view = makeView(
      { availabilityType: 'LIMITED_STOCK', quantity: 0, batchSize: null },
      {
        variants: [
          variant({ price: money(520_000n, 'INR'), isSelected: false, pieceCode: null }),
          variant({
            id: '0198aaaa-0000-7000-8000-000000000003',
            variantSlug: '56x76-cm-unframed',
            price: money(880_000n, 'INR'),
            isDefault: false,
            isSelected: false,
            pieceCode: null,
          }),
        ],
        selectedVariant: null,
      },
    );
    const { container } = render(<BuyBox view={view} />);
    expect(container.textContent).toContain('₹5,200 – ₹8,800');
  });

  it('given an editioned view, when rendered, then the edition line and the live strip render from the Edition entity', () => {
    const view = makeView(
      {
        edition: { editionSize: 12, editionNumber: 7, availableCount: 3 },
      },
      {
        edition: { editionCode: 'LO-E-0001', editionSize: 12, editionNumber: 7, availableCount: 3 },
      },
    );
    render(<BuyBox view={view} />);
    expect(screen.getByTestId('edition-strip')).toHaveTextContent('Edition of 12 · No. 7');
    expect(screen.getByTestId('edition-availability')).toHaveTextContent('3 of 12 still available');
  });
});

describe('CoaPromise — §7.20 / FR-PDP-019 (DM-08)', () => {
  it('given a one-of-one piece code, when rendered, then the promise carries the code and the locked body', () => {
    render(<CoaPromise pieceCode="LO-P-0031" edition={null} />);
    expect(screen.getByTestId('coa-promise')).toHaveTextContent('Its certificate');
    expect(screen.getByTestId('coa-promise')).toHaveTextContent('LO-P-0031');
    expect(screen.getByTestId('coa-promise')).toHaveTextContent('a certificate I sign by hand');
  });

  it('given an editioned piece, when rendered, then the signed-and-numbered line renders', () => {
    render(
      <CoaPromise
        pieceCode="LO-P-0005"
        edition={{ editionCode: 'LO-E-0001', editionSize: 12, editionNumber: 7, availableCount: 3 }}
      />,
    );
    expect(screen.getByTestId('coa-promise')).toHaveTextContent(
      'Signed and numbered 7/12 on the back.',
    );
  });
});
