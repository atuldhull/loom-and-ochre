import { motifHash, motifVariant, PlaceholderMotif } from '@repo/ui';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

/**
 * The placeholder motif (phase 15e §2.3, AC 1b, AC 5).
 *
 * What must hold: the same piece always gets the same motif (reloads, sorts, screenshots), a grid
 * of pieces does NOT get one repeated tile, nothing is announced to assistive technology, and not
 * one colour is a hard-coded hex.
 */

/** Forty-three: the catalogue's size, and the number the owner will judge the prototype on. */
const PIECE_SEEDS = Array.from({ length: 43 }, (_, index) => `piece-${String(index)}-slug`);

describe('given a seed, when the motif is chosen', () => {
  it('then it is deterministic — the same seed always yields the same variant (AC 1b)', () => {
    for (const seed of PIECE_SEEDS) {
      expect(motifVariant(seed)).toStrictEqual(motifVariant(seed));
      expect(motifHash(seed)).toBe(motifHash(seed));
    }
  });

  it('then the rendered SVG is byte-identical across renders of the same seed', () => {
    const first = render(<PlaceholderMotif seed="tree-of-life-at-dawn" />);
    const second = render(<PlaceholderMotif seed="tree-of-life-at-dawn" />);
    expect(first.container.innerHTML).toBe(second.container.innerHTML);
  });

  it('then a grid of 43 pieces is not 43 copies of one tile (AC 1b)', () => {
    const markup = new Set(
      PIECE_SEEDS.map((seed) => render(<PlaceholderMotif seed={seed} />).container.innerHTML),
    );
    // Not a demand for 43 unique tiles — a demand that the grid reads as a catalogue. With 6
    // families × 4 rotations × 2 densities, a dozen distinct tiles across 43 pieces is the floor.
    expect(markup.size).toBeGreaterThanOrEqual(12);

    const families = new Set(PIECE_SEEDS.map((seed) => motifVariant(seed).family));
    expect(families.size).toBeGreaterThanOrEqual(5);
  });
});

describe('given the motif renders, when the markup is inspected', () => {
  it('then it is decorative: aria-hidden and out of the accessibility tree', () => {
    const { container } = render(<PlaceholderMotif seed="piece" />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('focusable')).toBe('false');
    expect(container.textContent).toBe('');
  });

  it('then every colour is a design token — not one hard-coded hex (AC 5, canon §5)', () => {
    for (const seed of PIECE_SEEDS.slice(0, 12)) {
      const { container } = render(<PlaceholderMotif seed={seed} />);
      const html = container.innerHTML;
      expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(html).not.toMatch(/rgba?\(/);
      expect(html).toContain('var(--color-surface-sunken)');
    }
  });

  it('then it is a pattern, never a picture: no raster, no external asset, no text', () => {
    // The hard line (§2.3): nothing here may be mistaken for an actual painting, and nothing is
    // sourced from anywhere. Geometry only — no <image>, no href, no embedded data URI, no words.
    for (const seed of PIECE_SEEDS.slice(0, 12)) {
      const { container } = render(<PlaceholderMotif seed={seed} />);
      const html = container.innerHTML;
      expect(html).not.toContain('<image');
      expect(html).not.toContain('href');
      expect(html).not.toContain('data:');
      expect(html).not.toContain('<text');
    }
  });
});
