import { BuyBox, CLAMP_LINE, QuantityStepper } from '@repo/ui';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { makePdpView, makeVariant } from './helpers/pdp-view-fixture';

/**
 * Phase 9c §6 — the quantity stepper (PRD §7.7.1, §7.32 row 13, AC-PDP-05a).
 *
 * PHASE 14g (RELEASE-PLAN deviation D1) MOVED THE HARNESS, NOT THE RULES. M1 is enquiry-only:
 * there is no cart, so a stepper is dead UI and the buy box renders none in ANY state. The
 * component and these tests are KEPT for phase 17 (M2), which wires the cart and the server-side
 * clamp — so the behaviour below is now driven through `QuantityStepper` directly, with its
 * ceiling still taken from the REAL `AvailabilityView.quantityMax` core/ computes from
 * `available = quantity − reservedQuantity` (never the raw quantity). Nothing about the ceiling
 * contract is stubbed; only the container changed.
 *
 * The last describe is the D1 assertion itself: the buy box renders NO stepper in any state.
 */

/** quantity 8, reservedQuantity 6 → available 2 → the AC-PDP-05a ceiling is 2, not 8. */
function limitedStockView(quantity: number, reservedQuantity: number) {
  const variant = makeVariant({ quantity, reservedQuantity, isSelected: true });
  return makePdpView({
    availabilityType: 'LIMITED_STOCK',
    variants: [variant],
    selectedVariant: variant,
  });
}

/**
 * The ceiling under test comes out of core/'s projection for that stock row — the same value
 * phase 17's buy box will pass down. `null` means "no stepper at all" (§7.7.1).
 */
function ceilingFor(quantity: number, reservedQuantity: number): number | null {
  return limitedStockView(quantity, reservedQuantity).availability.quantityMax;
}

/** Phase 17's container, in miniature: it owns the committed quantity and the live region. */
function StepperHarness({ quantityMax }: { readonly quantityMax: number }) {
  const [value, setValue] = useState(1);
  const [status, setStatus] = useState('');
  return (
    <>
      <QuantityStepper
        quantityMax={quantityMax}
        value={value}
        onChange={setValue}
        announce={setStatus}
      />
      <p role="status" className="sr-only" data-testid="buybox-status">
        {status}
      </p>
    </>
  );
}

function renderStepper(quantity: number, reservedQuantity: number) {
  const quantityMax = ceilingFor(quantity, reservedQuantity);
  if (quantityMax === null) throw new Error('fixture expected a stepper ceiling');
  return render(<StepperHarness quantityMax={quantityMax} />);
}

const quantityInput = () => screen.getByRole('textbox', { name: 'Quantity' });

describe('QuantityStepper — the ceiling comes from available, never raw quantity (AC-PDP-05a)', () => {
  it('given quantity 8 and reservedQuantity 6, when 9 is typed, then it clamps to 2, the field READS 2, and the §7.32 row 13 line renders verbatim', () => {
    expect(ceilingFor(8, 6)).toBe(2); // the projection's ceiling is available, not quantity
    renderStepper(8, 6);
    fireEvent.change(quantityInput(), { target: { value: '9' } });
    expect((quantityInput() as HTMLInputElement).value).toBe('2');
    expect(screen.getByTestId('quantity-clamp-note')).toHaveTextContent(
      "There are only 2 of these. I've set it to 2.",
    );
    // The template itself is the locked shape — a paraphrase upstream would slip through
    // the rendered assertion if the number happened to match.
    expect(CLAMP_LINE).toBe("There are only {n} of these. I've set it to {n}.");
  });

  it('given the clamp, then the ONE live region announces the same sentence (AC-PDP-26)', () => {
    renderStepper(8, 6);
    fireEvent.change(quantityInput(), { target: { value: '9' } });
    expect(screen.getByTestId('buybox-status')).toHaveTextContent(
      "There are only 2 of these. I've set it to 2.",
    );
  });
});

describe('QuantityStepper — the trade line renders AT the ceiling, never below it (§7.7.1)', () => {
  it('given quantity 1 of a max-3 stepper, then no trade line; at 3, the verbatim line with the /trade link; back at 2, gone again', () => {
    renderStepper(3, 0);
    expect(screen.queryByTestId('trade-line')).toBeNull();
    const increase = screen.getByRole('button', { name: 'Increase quantity' });
    fireEvent.click(increase);
    expect(screen.queryByTestId('trade-line')).toBeNull(); // 2 of 3 — still below
    fireEvent.click(increase);
    const trade = screen.getByTestId('trade-line');
    expect(trade).toHaveTextContent(
      "That's everything I can sell you here. Buying more? Ask me about a trade order.",
    );
    expect(trade.querySelector('a')).toHaveAttribute('href', '/trade');
    fireEvent.click(screen.getByRole('button', { name: 'Decrease quantity' }));
    expect(screen.queryByTestId('trade-line')).toBeNull();
  });

  it('given the ceiling, when + is pressed again, then the value stays at the ceiling (no overshoot, no error)', () => {
    renderStepper(2, 0);
    const increase = screen.getByRole('button', { name: 'Increase quantity' });
    fireEvent.click(increase);
    fireEvent.click(increase);
    expect((quantityInput() as HTMLInputElement).value).toBe('2');
  });

  it('given quantity 1, when − is pressed, then the value floors at 1', () => {
    renderStepper(3, 0);
    fireEvent.click(screen.getByRole('button', { name: 'Decrease quantity' }));
    expect((quantityInput() as HTMLInputElement).value).toBe('1');
  });
});

describe('QuantityStepper — the projection refuses a ceiling at all when it should (§7.7.1)', () => {
  it('given reservedQuantity = quantity (available 0), then the projection offers NO ceiling and NO stepper — no -1, no crash', () => {
    const view = limitedStockView(4, 4);
    expect(view.availability.showQuantityStepper).toBe(false);
    expect(view.availability.quantityMax).toBeNull();
  });

  it('given ONE_OF_A_KIND, then the projection offers no stepper — a stepper on a unique object is nonsense', () => {
    const piece = makeVariant({ quantity: 1, pieceCode: 'LO-P-0001', isSelected: true });
    const view = makePdpView({
      availabilityType: 'ONE_OF_A_KIND',
      variants: [piece],
      selectedVariant: piece,
    });
    expect(view.availability.showQuantityStepper).toBe(false);
  });
});

describe('QuantityStepper — typable field hygiene (§7.7.1: a stepper with no typable field fails 2.5.7)', () => {
  it('given non-numeric input, then it is stripped; given an emptied field, then blur restores the committed value', () => {
    renderStepper(3, 0);
    fireEvent.change(quantityInput(), { target: { value: 'abc' } });
    fireEvent.blur(quantityInput());
    expect((quantityInput() as HTMLInputElement).value).toBe('1');
  });
});

describe('D1 — no quantity stepper is rendered ANYWHERE in M1 (there is no cart)', () => {
  const cases = [
    ['a stocked LIMITED_STOCK variant', limitedStockView(8, 6)],
    ['an out-of-stock LIMITED_STOCK variant', limitedStockView(4, 4)],
    [
      'a ONE_OF_A_KIND piece',
      (() => {
        const piece = makeVariant({ quantity: 1, pieceCode: 'LO-P-0001', isSelected: true });
        return makePdpView({
          availabilityType: 'ONE_OF_A_KIND',
          variants: [piece],
          selectedVariant: piece,
        });
      })(),
    ],
    [
      'a SOLD_ARCHIVED piece',
      makePdpView({
        availabilityType: 'SOLD_ARCHIVED',
        variants: [makeVariant({ quantity: 0 })],
        selectedVariant: null,
        soldAt: new Date(Date.UTC(2026, 2, 15)),
      }),
    ],
  ] as const;

  for (const [name, view] of cases) {
    it(`given ${name}, then the buy box renders NO stepper — not disabled, not hidden, NOT THERE`, () => {
      render(<BuyBox view={view} />);
      expect(screen.queryByTestId('quantity-stepper')).toBeNull();
      expect(screen.queryByRole('textbox', { name: 'Quantity' })).toBeNull();
    });
  }
});
