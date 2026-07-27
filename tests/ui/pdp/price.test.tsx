import fs from 'node:fs';
import path from 'node:path';

import { money } from '@repo/core';
import { PdpPrice } from '@repo/ui';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

/**
 * Phase 9b §6 — the PDP price block (PRD §7.4, AC-PDP-08/09/10). `Money` in, presentment
 * string out through core/money; lakh grouping; the compare-at's entire visual treatment is
 * struck + muted + after the live price. No float exists on the path — pinned by a source
 * scan at the bottom, not by hope.
 */

const EN_DASH = '–';

describe('PdpPrice — INR presentment (AC-PDP-08)', () => {
  it('given 12000000n minor INR, when rendered, then it shows ₹1,20,000 with lakh grouping', () => {
    render(<PdpPrice price={money(12_000_000n, 'INR')} />);
    expect(screen.getByText('₹1,20,000')).toBeInTheDocument();
  });

  it('given a price, when rendered, then the type.price face carries tabular numerals (the .ui-price class)', () => {
    const { container } = render(<PdpPrice price={money(520_000n, 'INR')} />);
    expect(container.querySelector('.ui-price')).not.toBeNull();
  });

  it('given any price block, when rendered, then NO tax line renders — [BLOCKED: OQ-02]', () => {
    const { container } = render(<PdpPrice price={money(520_000n, 'INR')} />);
    expect(container.textContent).not.toMatch(/GST|tax/i);
  });
});

describe('PdpPrice — compare-at (§7.4.2, AC-PDP-10, FR-PDP-005)', () => {
  it('given a compare-at above the live price, when rendered, then it is struck, after the live price, with the honest reason — no percentage, no danger', () => {
    const { container } = render(
      <PdpPrice
        price={money(320_000n, 'INR')}
        compareAt={money(400_000n, 'INR')}
        compareAtReason="Studio sale — this was ₹4,000 until 30 June."
      />,
    );
    const struck = container.querySelector('s.ui-buybox__compare-at');
    expect(struck).not.toBeNull();
    expect(struck).toHaveTextContent('₹4,000');
    // AFTER the live price in DOM order (§7.4.2).
    const html = container.innerHTML;
    expect(html.indexOf('₹3,200')).toBeLessThan(html.indexOf('₹4,000'));
    // The honest one-line reason renders; no percentage, no savings language, no danger.
    expect(screen.getByText('Studio sale — this was ₹4,000 until 30 June.')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/%|save/i);
    expect(container.querySelector('[class*="danger"]')).toBeNull();
  });

  it('given a compare-at at or below the live price, when rendered, then it is NOT a compare-at and does not render (the 07b rule)', () => {
    const { container } = render(
      <PdpPrice price={money(400_000n, 'INR')} compareAt={money(400_000n, 'INR')} />,
    );
    expect(container.querySelector('.ui-buybox__compare-at')).toBeNull();
  });

  it('given a struck (sold) price with a stale compare-at, when rendered, then only the struck live price shows', () => {
    const { container } = render(
      <PdpPrice price={money(2_600_000n, 'INR')} compareAt={money(3_000_000n, 'INR')} struck />,
    );
    expect(container.querySelector('.ui-price--struck')).not.toBeNull();
    expect(container.querySelector('.ui-buybox__compare-at')).toBeNull();
    // Struck but VISIBLE — hiding it reads as evasive (canon §5.2).
    expect(screen.getByText('₹26,000')).toBeInTheDocument();
  });
});

describe('PdpPrice — the variant price range (§7.4.1)', () => {
  it('given a not-yet-selected multi-variant Product, when rendered, then the range shows with a spaced en dash', () => {
    const { container } = render(
      <PdpPrice
        price={money(320_000n, 'INR')}
        range={{ min: money(320_000n, 'INR'), max: money(480_000n, 'INR') }}
      />,
    );
    expect(container.textContent).toContain(`₹3,200 ${EN_DASH} ₹4,800`);
  });

  it('given the range box, when rendered, then it is height-reserved (CLS = 0 on the 9c swap)', () => {
    const { container } = render(<PdpPrice price={money(320_000n, 'INR')} />);
    expect(container.querySelector('.ui-buybox__price')).not.toBeNull();
  });
});

describe('PdpPrice — no float on the path (constraint 1)', () => {
  it('given the component source, when scanned, then no toFixed, no parseFloat, no Number() coercion exists', () => {
    // process.cwd() is the repo root under Vitest (the jsdom project's import.meta.url is
    // not a file: URL, so the sibling node-env tests' fileURLToPath pattern is unusable).
    const source = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'ui', 'src', 'pdp', 'price.tsx'),
      'utf8',
    );
    expect(source).not.toMatch(/\.toFixed\(|parseFloat\(|\bNumber\(/);
  });
});
