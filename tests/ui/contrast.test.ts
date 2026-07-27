import { colorTokens, contrastRatio } from '@repo/ui';
import { describe, expect, it } from 'vitest';

/**
 * The contrast pair matrix — PRD §13.1.2, A11Y-205.
 *
 * Every ratio here is **computed from `tokens.ts`** with the WCAG relative-luminance formula. The
 * PRD prints a table of these numbers; if we asserted the printed numbers, the test would prove
 * that we can copy a table. Computing them means the test fails the day someone nudges a hex.
 *
 * Thresholds: text >= 4.5:1 · large text and non-text (boundaries, focus rings) >= 3:1 (1.4.11).
 */

const AA_TEXT = 4.5;
const AAA_TEXT = 7;
const AA_NON_TEXT = 3;

const page = colorTokens['surface-page'];
const raised = colorTokens['surface-raised'];
const sunken = colorTokens['surface-sunken'];
const wash = colorTokens['accent-wash'];

describe('contrast — text on the three surfaces', () => {
  it('given ink.primary, when placed on any surface, then it is AAA everywhere', () => {
    for (const background of [page, raised, sunken, wash]) {
      expect(contrastRatio(colorTokens['ink-primary'], background)).toBeGreaterThanOrEqual(
        AAA_TEXT,
      );
    }
  });

  it('given ink.secondary, when placed on any surface, then it is AA everywhere and AAA on the page', () => {
    for (const background of [page, raised, sunken, wash]) {
      expect(contrastRatio(colorTokens['ink-secondary'], background)).toBeGreaterThanOrEqual(
        AA_TEXT,
      );
    }
    expect(contrastRatio(colorTokens['ink-secondary'], page)).toBeGreaterThanOrEqual(AAA_TEXT);
  });

  it('given ink.muted, when placed on page, raised or wash, then it clears AA', () => {
    for (const background of [page, raised, wash]) {
      expect(contrastRatio(colorTokens['ink-muted'], background)).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });

  it('given accent and accent.hover, when placed on page, raised or wash, then they clear AA', () => {
    for (const background of [page, raised, wash]) {
      expect(contrastRatio(colorTokens.accent, background)).toBeGreaterThanOrEqual(AA_TEXT);
      expect(contrastRatio(colorTokens['accent-hover'], background)).toBeGreaterThanOrEqual(
        AA_TEXT,
      );
    }
  });
});

/**
 * The three FORBIDDEN pairs. These are not oversights in the palette — they are the reason
 * FR-DS-002 and FR-DS-003 exist, and this test exists so that nobody "fixes" the palette by
 * lightening `surface.sunken` and quietly makes the rules unnecessary-looking while breaking
 * something else.
 */
describe('contrast — the pairs that must fail (FR-DS-002, FR-DS-003)', () => {
  it('given ink.muted on surface.sunken, then it FAILS AA and is therefore forbidden', () => {
    expect(contrastRatio(colorTokens['ink-muted'], sunken)).toBeLessThan(AA_TEXT);
  });

  it('given accent on surface.sunken, then it FAILS AA and is therefore forbidden', () => {
    expect(contrastRatio(colorTokens.accent, sunken)).toBeLessThan(AA_TEXT);
  });

  it('given line.strong on surface.sunken, then it FAILS 1.4.11 and is therefore forbidden', () => {
    expect(contrastRatio(colorTokens['line-strong'], sunken)).toBeLessThan(AA_NON_TEXT);
  });
});

describe('contrast — boundaries and the focus ring (WCAG 1.4.11)', () => {
  it('given line.strong, when it bounds a control on page or raised, then it clears 3:1', () => {
    expect(contrastRatio(colorTokens['line-strong'], page)).toBeGreaterThanOrEqual(AA_NON_TEXT);
    expect(contrastRatio(colorTokens['line-strong'], raised)).toBeGreaterThanOrEqual(AA_NON_TEXT);
  });

  it('given the focus ring, when it is drawn on page or raised, then it clears 3:1', () => {
    expect(contrastRatio(colorTokens['focus-ring'], page)).toBeGreaterThanOrEqual(AA_NON_TEXT);
    expect(contrastRatio(colorTokens['focus-ring'], raised)).toBeGreaterThanOrEqual(AA_NON_TEXT);
  });

  it('given line.hairline, then it is decorative only and does NOT clear 3:1 — never a control edge', () => {
    // FR-DS-028: if a divider is doing the work of a boundary, it is the wrong token.
    expect(contrastRatio(colorTokens['line-hairline'], page)).toBeLessThan(AA_NON_TEXT);
  });
});

describe('contrast — ink.inverse on every fill it is permitted to sit on', () => {
  it('given ink.inverse on a dark or saturated fill, then it clears AA', () => {
    const fills = [
      colorTokens['ink-primary'],
      colorTokens['ink-secondary'],
      colorTokens['status-sold'],
      colorTokens.accent,
      colorTokens['accent-hover'],
      colorTokens['status-success'],
      colorTokens['status-warning'],
      colorTokens['status-danger'],
    ];

    for (const fill of fills) {
      expect(contrastRatio(colorTokens['ink-inverse'], fill)).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });

  it('given the palette, then pure white is not in it — ink.inverse is the only light text colour', () => {
    expect(Object.values(colorTokens)).not.toContain('#ffffff');
    expect(Object.values(colorTokens)).not.toContain('#fff');
  });
});
