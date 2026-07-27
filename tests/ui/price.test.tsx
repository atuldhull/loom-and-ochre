import { money } from '@repo/core';
import { Price, PriceNotRenderableError } from '@repo/ui';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

describe('Price — FR-DS-064', () => {
  it('given a price, when rendered, then it shows the formatted money', () => {
    render(<Price value={money(840000n, 'INR')} />);
    expect(screen.getByText('₹8,400')).toBeInTheDocument();
  });

  it('given a zero price, when rendered, then it THROWS — there is no rendering for it', () => {
    expect(() => render(<Price value={money(0n, 'INR')} />)).toThrow(PriceNotRenderableError);
  });

  it('given a negative price, when rendered, then it THROWS', () => {
    expect(() => render(<Price value={money(-100n, 'INR')} />)).toThrow(PriceNotRenderableError);
  });

  it('given a struck price, when rendered, then it is struck through and still visible', () => {
    const { container } = render(<Price value={money(840000n, 'INR')} struck />);
    // Still visible: hiding the price of a sold piece reads as evasive (canon §5.2).
    expect(screen.getByText('₹8,400')).toBeInTheDocument();
    expect(container.querySelector('.ui-price--struck')).not.toBeNull();
  });

  it('given a price that is not struck, when rendered, then there is no strikethrough', () => {
    const { container } = render(<Price value={money(840000n, 'INR')} />);
    expect(container.querySelector('.ui-price--struck')).toBeNull();
  });

  it('given a range, when rendered, then it reads "low – high" and never "From"', () => {
    const { container } = render(
      <Price
        value={money(840000n, 'INR')}
        range={[money(840000n, 'INR'), money(1200000n, 'INR')]}
      />,
    );

    const text = container.textContent ?? '';
    expect(text).toContain('₹8,400');
    expect(text).toContain('₹12,000');
    expect(text).toContain('–'); // an en dash
    expect(text).not.toContain('From');
  });

  it('given a rendered price, when the styles are inspected, then it is tabular and unbreakable', () => {
    const { container } = render(<Price value={money(840000n, 'INR')} />);

    // The class carries `font-variant-numeric: tabular-nums` and the amount carries
    // `white-space: nowrap` (FR-DS-015) — jsdom does not load the stylesheet, so we assert the
    // contract that the stylesheet keys off.
    expect(container.querySelector('.ui-price')).not.toBeNull();
    expect(container.querySelector('.ui-price__amount')).not.toBeNull();
  });
});
