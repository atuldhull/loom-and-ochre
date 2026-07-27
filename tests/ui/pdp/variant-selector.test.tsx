import { BuyBox } from '@repo/ui';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { makeColourSizeVariants, makePdpView, makeVariant } from './helpers/pdp-view-fixture';

/**
 * Phase 9c §6 — the variant selector (PRD §7.7.2 / §7.7.3, AC-PDP-17). Driven through the
 * real BuyBox so the chips, the CTA, the live region and the URL param are the ONE
 * production wiring — never a re-implementation the page could drift from.
 */

function selectedView(selectedSlug: string | null) {
  const variants = makeColourSizeVariants().map((variant) =>
    variant.variantSlug === selectedSlug ? { ...variant, isSelected: true } : variant,
  );
  return makePdpView({ variants });
}

describe('VariantSelector — hidden for the hidden Default (§2.1)', () => {
  it('given exactly one isDefault variant with no option values, when rendered, then NO selector exists at all', () => {
    const only = makeVariant({ isSelected: true });
    render(<BuyBox view={makePdpView({ variants: [only], selectedVariant: only })} />);
    expect(screen.queryByTestId('variant-selector')).toBeNull();
  });

  it('given three variants over two axes, when rendered, then both axis groups render every value — nothing is hidden (§7.7.3)', () => {
    render(<BuyBox view={selectedView('indigo-small')} />);
    expect(screen.getByTestId('variant-selector')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Colour' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Size' })).toBeInTheDocument();
    // 2 colour chips + 2 size chips — the impossible combination is SHOWN, not hidden.
    expect(screen.getAllByTestId('variant-chip-colour')).toHaveLength(2);
    expect(screen.getAllByTestId('variant-chip-size')).toHaveLength(2);
  });
});

describe('VariantSelector — the out-of-stock chip (§7.7.3, AC-PDP-17)', () => {
  it('given size Large selected, then the Indigo chip is NOT disabled, NOT aria-disabled, and carries "Indigo, sold out"', () => {
    render(<BuyBox view={selectedView('indigo-large')} />);
    const chip = screen.getByRole('button', { name: 'Indigo, sold out' });
    expect((chip as HTMLButtonElement).disabled).toBe(false);
    expect(chip).not.toHaveAttribute('aria-disabled');
  });

  it('given an available selection, when the sold-out chip is SELECTED, then the selection is CAPTURED and the CTA is still the one enquiry link — zero add-to-cart controls in either state (D1)', () => {
    const { container } = render(<BuyBox view={selectedView('indigo-small')} />);
    expect(container.querySelectorAll('[data-testid="add-to-cart"]')).toHaveLength(0);
    // Size axis with colour = Indigo: "Large" resolves to the qty-0 indigo-large variant.
    fireEvent.click(screen.getByRole('button', { name: 'Large, sold out' }));
    expect(container.querySelectorAll('[data-testid="add-to-cart"]')).toHaveLength(0);
    const enquiry = screen.getByTestId('enquiry-cta');
    expect(enquiry.tagName).toBe('A');
    expect(enquiry).toHaveTextContent('Enquire about this piece');
    // The selection was CAPTURED, not blocked (AC-PDP-17).
    expect(screen.getByTestId('buybox-dynamic')).toHaveAttribute(
      'data-selected-variant',
      'indigo-large',
    );
  });
});

describe('VariantSelector — the combination that does not exist (§7.7.3)', () => {
  it('given size Large selected, then the Plum chip is aria-disabled, focusable, named "Plum, not made in Large"', () => {
    render(<BuyBox view={selectedView('indigo-large')} />);
    const chip = screen.getByRole('button', { name: 'Plum, not made in Large' });
    expect(chip).toHaveAttribute('aria-disabled', 'true');
    expect((chip as HTMLButtonElement).disabled).toBe(false); // focusable, never `disabled`
  });

  it('given the impossible chip, when activated, then NOTHING is selected and the quiet §7.7.3 line explains it, with the enquiry link (D1)', () => {
    render(<BuyBox view={selectedView('indigo-large')} />);
    fireEvent.click(screen.getByRole('button', { name: 'Plum, not made in Large' }));
    // Selection unchanged — activating does nothing.
    expect(screen.getByTestId('buybox-dynamic')).toHaveAttribute(
      'data-selected-variant',
      'indigo-large',
    );
    const note = screen.getByTestId('not-made-note');
    expect(note).toHaveTextContent("I don't make Plum in Large.");
    const link = note.querySelector('a');
    expect(link).toHaveTextContent('Commission one?');
    // D1: /commissions/request is phase 43 (M4) — the invitation lands on the contact page.
    expect(link).toHaveAttribute('href', '/pages/contact?ref=test-print-run');
  });
});

describe('VariantSelector — one polite live region, announced once (AC-PDP-26)', () => {
  it('given the buy box, then EXACTLY one role="status" region exists inside it', () => {
    const { container } = render(<BuyBox view={selectedView('indigo-small')} />);
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
  });

  it('given a selection, when a chip is activated, then the one region announces the single message', () => {
    render(<BuyBox view={selectedView('indigo-small')} />);
    fireEvent.click(screen.getByRole('button', { name: 'Plum' }));
    expect(screen.getByTestId('buybox-status')).toHaveTextContent('Selected Plum, small. ₹5,400.');
    expect(screen.getByTestId('buybox-dynamic')).toHaveAttribute(
      'data-selected-variant',
      'plum-small',
    );
    // The atomic swap: price and SKU moved with the selection, from the loaded payload.
    expect(screen.getByTestId('buybox-dynamic')).toHaveAttribute('data-selected-sku', 'PK-TST-PS');
    expect(screen.getByTestId('pdp-price')).toHaveTextContent('₹5,400');
  });
});

describe('VariantSelector — selection state (§7.7.2)', () => {
  it('given the selected variant, then its chips carry aria-pressed="true" and the others do not', () => {
    render(<BuyBox view={selectedView('indigo-small')} />);
    expect(screen.getByRole('button', { name: 'Indigo' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Small' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Plum' })).toHaveAttribute('aria-pressed', 'false');
  });
});
