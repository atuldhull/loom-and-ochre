import { CARE_COPY, UNDER_THREE_SAFETY_LINE } from '@repo/core';
import {
  BuyBox,
  CareModule,
  COLOUR_TRUTH_DISCLAIMER,
  ColourTruthModule,
  handmadeMeaningParagraphs,
  MakerModule,
  PAINTING_COLOUR_LINE,
  ProvenanceModule,
  ReturnsModule,
  returnsHeadline,
  SafetyLine,
  StoryModule,
  VariancePromise,
  varianceLine,
} from '@repo/ui';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { makeVariant, makePdpView } from './helpers/pdp-view-fixture';

/** Phase 10a §6 — the trust modules: no placeholder, locked copy, real disclosures. */

describe('StoryModule (§7.11)', () => {
  it('given sanitised story HTML, when rendered, then the locked heading and the prose', () => {
    render(<StoryModule storyHtml="<p>I began this tree at five in the morning.</p>" />);
    expect(screen.getByRole('heading', { name: 'The story behind this piece' })).toBeTruthy();
    expect(screen.getByTestId('story-module').textContent).toContain('five in the morning');
  });

  it('given a blank story, when rendered, then the WHOLE block is absent — no heading, no placeholder', () => {
    const { container } = render(<StoryModule storyHtml={null} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('SafetyLine (§2.1 / §12.4.2)', () => {
  it('given the line, when rendered, then the verbatim sentence in the warning class', () => {
    render(<SafetyLine />);
    const line = screen.getByTestId('under-three-safety-line');
    expect(line.textContent).toBe(UNDER_THREE_SAFETY_LINE);
    expect(line.className).toContain('ui-safety-line');
  });
});

describe('VariancePromise (§12.4.2 / FR-PDP-606)', () => {
  it('given returnWindowDays 14, when rendered, then the verbatim line with 14-day returns', () => {
    render(<VariancePromise returnWindowDays={14} />);
    expect(screen.getByTestId('variance-line').textContent).toContain(varianceLine(14));
    expect(varianceLine(14)).toBe(
      'Made by hand, so no two are the same — expect a close sibling of the photograph, ' +
        "not an identical twin. 14-day returns if it isn't right.",
    );
  });

  it('given returnWindowDays 21, when rendered, then every day count follows the Setting (FR-PDP-006)', () => {
    render(<VariancePromise returnWindowDays={21} />);
    expect(screen.getByTestId('variance-line').textContent).toContain('21-day returns');
    expect(handmadeMeaningParagraphs(21).join(' ')).toContain('within 21 days');
  });

  it('given the disclosure, when toggled, then a real button aria-expanded expands the §12.4.1 copy IN PLACE — no modal, no navigation', () => {
    render(<VariancePromise returnWindowDays={14} />);
    const button = screen.getByRole('button', { name: 'What handmade means here' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    const panelId = button.getAttribute('aria-controls');
    expect(panelId).toBeTruthy();
    const panel = document.getElementById(panelId ?? '');
    expect(panel?.hidden).toBe(true);
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(panel?.hidden).toBe(false);
    expect(panel?.textContent).toContain('close sibling of the one you saw');
    expect(panel?.textContent).toContain('send it back within 14 days');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('CareModule (§7.14 / FR-PDP-020)', () => {
  it('given sentences and a ritual, when rendered, then "Living with it" with full sentences', () => {
    render(
      <CareModule
        sentences={[CARE_COPY['dust-gently']]}
        ritual="Air it on a dry day and let the paper breathe."
      />,
    );
    const module = screen.getByTestId('care-module');
    expect(module.textContent).toContain('Living with it');
    expect(module.textContent).toContain(CARE_COPY['dust-gently']);
    expect(module.textContent).toContain('Air it on a dry day');
  });

  it('given the mobile accordion, when toggled, then a real button aria-expanded flips the panel state', () => {
    render(<CareModule sentences={[CARE_COPY['dust-gently']]} ritual={null} />);
    const button = screen.getByRole('button', { name: 'Living with it' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    const panel = document.getElementById(button.getAttribute('aria-controls') ?? '');
    expect(panel?.getAttribute('data-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(panel?.getAttribute('data-expanded')).toBe('true');
  });

  it('given no care tags and no prose, when rendered, then the block is ABSENT — never "No care instructions"', () => {
    const { container } = render(<CareModule sentences={[]} ritual={null} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('ReturnsModule (§7.19 / FR-PDP-006)', () => {
  it('given returnWindowDays 21, when rendered, then EVERY day count reads 21 with no code change', () => {
    render(<ReturnsModule returnWindowDays={21} showFinalSaleException={false} />);
    const module = screen.getByTestId('returns-module');
    expect(module.textContent).toContain('21 days, no questions asked.');
    expect(module.textContent).toContain('within 21 days of delivery');
    expect(module.textContent).not.toContain('14 days');
    expect(returnsHeadline(21)).toBe('21 days, no questions asked.');
  });

  it('given the module, when rendered, then who-pays, the Seconds line and the full-policy link are present', () => {
    render(<ReturnsModule returnWindowDays={14} showFinalSaleException={false} />);
    const module = screen.getByTestId('returns-module');
    expect(module.textContent).toContain('I pay the return shipping');
    expect(module.textContent).toContain('A second is sold as-is');
    const link = screen.getByRole('link', { name: /The full policy/ });
    expect(link.getAttribute('href')).toBe('/pages/returns');
  });

  it('given a final-sale condition, when rendered, then the exception line appears (ink.primary, not greyed); absent otherwise', () => {
    const { rerender } = render(
      <ReturnsModule returnWindowDays={14} showFinalSaleException={true} />,
    );
    const line = screen
      .getAllByText('Commissions and personalised pieces are final sale.')
      .at(0) as HTMLElement;
    expect(line.className).toContain('text-ink-primary');
    rerender(<ReturnsModule returnWindowDays={14} showFinalSaleException={false} />);
    expect(screen.queryByText('Commissions and personalised pieces are final sale.')).toBeNull();
  });
});

describe('ColourTruthModule (§2.3 / FR-PDP-008)', () => {
  it('given the module, when rendered, then the §12.4.2 painting line VERBATIM and the disclaimer naming all three causes', () => {
    render(<ColourTruthModule swatchHex="#B7410E" colourFamilies={['Ochre', 'Vermilion']} />);
    expect(screen.getByTestId('painting-colour-line').textContent).toBe(PAINTING_COLOUR_LINE);
    expect(PAINTING_COLOUR_LINE).toBe(
      'Screens differ, and so do dye lots. If the colour has to be exactly right, ask me for a ' +
        "photograph in daylight before you buy — I'll send one the same day.",
    );
    expect(COLOUR_TRUTH_DISCLAIMER).toContain('calibration');
    expect(COLOUR_TRUTH_DISCLAIMER).toContain('dye lots');
    expect(COLOUR_TRUTH_DISCLAIMER).toContain('raking light');
    expect(COLOUR_TRUTH_DISCLAIMER.split(/\s+/).length).toBeLessThanOrEqual(40);
  });

  it('given the dominantHex, when rendered, then the swatch carries it as DATA; null renders no swatch', () => {
    const { container, rerender } = render(
      <ColourTruthModule swatchHex="#B7410E" colourFamilies={['Ochre']} />,
    );
    const swatch = container.querySelector('.ui-colour-truth__swatch');
    // An SVG fill (presentation attribute) — not an inline style, which the CSP would drop.
    expect(swatch?.querySelector('rect')?.getAttribute('fill')).toMatch(/^#[0-9a-f]{6}$/i);
    rerender(<ColourTruthModule swatchHex={null} colourFamilies={['Ochre']} />);
    expect(container.querySelector('.ui-colour-truth__swatch')).toBeNull();
  });
});

describe('ProvenanceModule (§7.12 / §12.1.2)', () => {
  it('given blocks, line and rows, when rendered, then the four labelled blocks and the table rows appear in order', () => {
    render(
      <ProvenanceModule
        blocks={[
          { label: 'Inspiration', body: 'The rains broke over the terrace.' },
          { label: 'How long it took', body: '90 hours with nib and brush' },
        ]}
        makersMark={null}
        line="natural pigment · kachni · 90 hours with nib and brush"
        rows={[
          { label: 'Material', value: 'Natural pigment, handmade paper' },
          { label: 'Made in', value: 'Kangra Valley, India' },
        ]}
      />,
    );
    const module = screen.getByTestId('provenance-module');
    expect(module.textContent).toContain('Inspiration');
    expect(module.textContent).toContain('90 hours with nib and brush');
    const rows = screen.getByTestId('materials-table').querySelectorAll('dd');
    expect([...rows].map((dd) => dd.textContent)).toEqual([
      'Natural pigment, handmade paper',
      'Kangra Valley, India',
    ]);
  });

  it('given the no-placeholder rule, when a value is absent, then NO empty <dd>, no em dash, no N/A', () => {
    render(
      <ProvenanceModule
        blocks={[]}
        makersMark={null}
        line={null}
        rows={[{ label: 'Material', value: 'Ink on paper' }]}
      />,
    );
    const module = screen.getByTestId('provenance-module');
    for (const dd of module.querySelectorAll('dd')) {
      expect(dd.textContent?.trim()).not.toBe('');
    }
    expect(module.textContent).not.toContain('N/A');
  });

  it('given nothing at all, when rendered, then the module is absent', () => {
    const { container } = render(
      <ProvenanceModule blocks={[]} makersMark={null} line={null} rows={[]} />,
    );
    expect(container.innerHTML).toBe('');
  });
});

describe('MakerModule (§7.15 / FR-PDP-010)', () => {
  it('given the card, when rendered, then portrait alt, name, town, years, the sentence and the two links', () => {
    render(
      <MakerModule
        name="Aarti"
        town="Kangra Valley, Himachal Pradesh"
        yearsPractising={14}
        oneLine="I make everything here myself."
        portrait={{
          src: 'https://res.cloudinary.com/x/image/upload/p',
          alt: 'The painter at her table.',
        }}
      />,
    );
    const module = screen.getByTestId('maker-module');
    expect(screen.getByAltText('The painter at her table.')).toBeTruthy();
    expect(module.textContent).toContain('Making for 14 years');
    expect(screen.getByRole('link', { name: /Read her story/ }).getAttribute('href')).toBe(
      '/studio',
    );
    expect(
      screen.getByRole('link', { name: /Everything Aarti has made/ }).getAttribute('href'),
    ).toBe('/shop');
    // §7.15: never a rating, a follower count, or a "verified" seal.
    expect(module.textContent).not.toMatch(/verified|followers|rating/i);
  });
});

describe('BuyBox — the 10a wiring', () => {
  it('given showUnderThreeWarning, when rendered, then the safety line appears EXACTLY once, before the primary CTA in document order', () => {
    const view = makePdpView({ variants: [makeVariant({ isSelected: true })] });
    const { container } = render(<BuyBox view={view} showUnderThreeWarning />);
    const lines = container.querySelectorAll('[data-testid="under-three-safety-line"]');
    expect(lines).toHaveLength(1);
    // D1 (14g): the primary CTA is the enquiry CTA — M1 has no add-to-cart control.
    const cta = container.querySelector('[data-testid="enquiry-cta"]');
    expect(cta).not.toBeNull();
    const position = (lines[0] as Node).compareDocumentPosition(cta as Node);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('given no warning, when rendered, then no safety line exists anywhere', () => {
    const view = makePdpView({ variants: [makeVariant({ isSelected: true })] });
    const { container } = render(<BuyBox view={view} />);
    expect(container.querySelectorAll('[data-testid="under-three-safety-line"]')).toHaveLength(0);
  });

  it('given the variance line, when rendered, then it precedes the primary CTA in document order (FR-PDP-606)', () => {
    const view = makePdpView({ variants: [makeVariant({ isSelected: true })] });
    const { container } = render(<BuyBox view={view} />);
    const line = container.querySelector('[data-testid="variance-line"]');
    // D1 (14g): the primary CTA is the enquiry CTA — M1 has no add-to-cart control.
    const cta = container.querySelector('[data-testid="enquiry-cta"]');
    expect(line).not.toBeNull();
    expect(cta).not.toBeNull();
    const position = (line as Node).compareDocumentPosition(cta as Node);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('given returnWindowDays on the view, when rendered, then the one-liner interpolates it (FR-PDP-006)', () => {
    const view = makePdpView({ variants: [makeVariant({ isSelected: true })] });
    render(<BuyBox view={{ ...view, returnWindowDays: 21 }} />);
    expect(screen.getByTestId('returns-one-liner').textContent).toContain(
      '21 days, no questions asked.',
    );
  });
});
