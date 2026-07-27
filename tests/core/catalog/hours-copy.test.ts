import { formatHours, HOURS_UNIT_PHRASES, hoursLine } from '@repo/core';
import { SEED_CATEGORIES } from '@repo/db/seed/data/categories';
import { describe, expect, it } from 'vitest';

/**
 * Phase 10a §6 — the hours line (§3.1.3 FR-PDP-009: the Category's true unit-of-work
 * verb; unknown category falls back to the bare number; null hours produce NO line).
 */

describe('hoursLine', () => {
  it('given a known category, when rendered, then the verb phrase follows the number', () => {
    expect(hoursLine(90, 'mithila-tree-of-life')).toBe('90 hours with nib and brush');
    expect(hoursLine(11.5, 'kalamkari-narrative')).toBe('11.5 hours with the kalam pen');
  });

  it('given an unknown category, when rendered, then the plain fallback', () => {
    expect(hoursLine(11.5, 'some-future-leaf')).toBe('11.5 hours');
  });

  it('given null hoursToMake, when rendered, then NO line at all — never "0 hours"', () => {
    expect(hoursLine(null, 'mithila-tree-of-life')).toBeNull();
  });

  it('given whole and fractional hours, when formatted, then no trailing .0 and one decimal kept', () => {
    expect(formatHours(90)).toBe('90');
    expect(formatHours(11.5)).toBe('11.5');
  });

  it('given the live AMENDMENT-02 leaves, when the map is checked, then every leaf has a phrase (a tree re-cut fails loudly)', () => {
    const leafSlugs = SEED_CATEGORIES.filter((category) => category.depth === 2).map(
      (category) => category.slug,
    );
    for (const slug of leafSlugs) {
      expect(HOURS_UNIT_PHRASES[slug], slug).toBeTruthy();
    }
  });
});
