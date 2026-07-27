import { referenceFor, ScaleDiagram, scaleRelationPhrase, VariantDimensions } from '@repo/ui';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

/**
 * Phase 10B §2.3 — the reference-object mapping (§7.13.1) and the templated `<desc>`.
 * The Category overrides are DORMANT under AMENDMENT-02 (no toys/wool/decor Category can
 * exist in the launch tree), so they are pinned here — the rule is the PRD's and must
 * survive until those trees return.
 */

describe('referenceFor — §7.13.1: size-class decides, Category overrides', () => {
  it('given the five size classes, when mapped, then hand/hand/dining-chair/sofa/door', () => {
    expect(referenceFor('mini', [])).toBe('hand');
    expect(referenceFor('small', [])).toBe('hand');
    expect(referenceFor('medium', [])).toBe('dining-chair');
    expect(referenceFor('large', [])).toBe('sofa');
    expect(referenceFor('statement', [])).toBe('door');
  });

  it('given toys or felted-objects, when mapped, then ALWAYS a hand — even at statement size', () => {
    expect(referenceFor('statement', ['toys'])).toBe('hand');
    expect(referenceFor('large', ['felted-objects'])).toBe('hand');
  });

  it('given cushions-and-throws, when mapped, then ALWAYS a sofa — even at mini size', () => {
    expect(referenceFor('mini', ['cushions-and-throws'])).toBe('sofa');
  });
});

describe('scaleRelationPhrase — templated, coarse, honest (NN-03)', () => {
  const chair = { noun: 'a dining chair', heightMm: 900 };

  it('given a 1,800 mm object beside a 900 mm chair, when phrased, then about twice as tall', () => {
    expect(scaleRelationPhrase(1800, chair)).toBe('about twice as tall as a dining chair');
  });

  it('given a 180 mm object beside a 190 mm hand, when phrased, then about as tall', () => {
    expect(scaleRelationPhrase(180, { noun: 'a hand', heightMm: 190 })).toBe(
      'about as tall as a hand',
    );
  });

  it('given a 400 mm object beside a 900 mm chair, when phrased, then about half as tall', () => {
    expect(scaleRelationPhrase(400, chair)).toBe('about half as tall as a dining chair');
  });

  it('given a 2,600 mm object beside the chair, when phrased, then more than twice as tall', () => {
    expect(scaleRelationPhrase(2600, chair)).toBe('more than twice as tall as a dining chair');
  });
});

describe('ScaleDiagram — server SVG with title/desc; VariantDimensions honesty gate', () => {
  it('given dimensions, when rendered, then an svg with a templated title and a desc naming size AND relation', () => {
    const { container } = render(
      <ScaleDiagram
        productTitle="The Tree of Life at First Light"
        dims={{ w: 560, h: 760, d: 2 }}
        sizeClass="medium"
        categorySlugs={['madhubani-mithila', 'mithila-tree-of-life']}
        idSuffix="unframed"
      />,
    );
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('role')).toBe('img');
    expect(svg?.getAttribute('data-reference')).toBe('dining-chair');
    expect(container.querySelector('title')?.textContent).toBe(
      'Scale drawing of The Tree of Life at First Light.',
    );
    const desc = container.querySelector('desc')?.textContent ?? '';
    expect(desc).toContain('56 cm wide');
    expect(desc).toContain('76 cm tall');
    expect(desc).toContain('a dining chair');
  });

  it('given null dims, when VariantDimensions renders, then NO table, NO svg — the weight line alone (AC 7)', () => {
    const { container } = render(
      <VariantDimensions
        productTitle="Probe"
        variantSlug="unframed"
        dims={null}
        weightGrams={900}
        framed={false}
        categorySlugs={[]}
      />,
    );
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('[data-testid="dimensions-table"]')).toBeNull();
    expect(container.textContent).not.toContain('—');
    expect(container.querySelector('[data-testid="weight-line"]')?.textContent).toContain('900 g');
  });
});
