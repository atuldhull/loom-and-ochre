import {
  isNotSuitableUnder3,
  UNDER_3_CARE_TAG,
  UNDER_3_WARNING_LONG,
  UNDER_3_WARNING_SHORT,
  type ToySafety,
} from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 35b §2.2 / §6 — the FULL truth table for `isNotSuitableUnder3` (canon §4.5 TSG-03,
 * PRD §6.10.2 / §12.4.2). A child-safety function: every combination is written out, no clever
 * loop hides a case, and the 36-months ⇒ not-suitable-under-3 DIRECTION is asserted explicitly.
 */

const NO_TAGS: readonly string[] = [];

describe('isNotSuitableUnder3 — the derived warning, facts only (no tag)', () => {
  const table: readonly { t: ToySafety; expected: boolean; why: string }[] = [
    { t: { ageSuitabilityMonths: null, hasLoosePartsDeclaration: false }, expected: false, why: 'no facts at all' },
    { t: { ageSuitabilityMonths: null, hasLoosePartsDeclaration: true }, expected: true, why: 'loose parts ALONE' },
    { t: { ageSuitabilityMonths: 36, hasLoosePartsDeclaration: false }, expected: true, why: '36 months ALONE ⇒ not under 3' },
    { t: { ageSuitabilityMonths: 48, hasLoosePartsDeclaration: false }, expected: true, why: '48 months ⇒ not under 3' },
    { t: { ageSuitabilityMonths: 35, hasLoosePartsDeclaration: false }, expected: false, why: '35 < 36 ⇒ suitable under 3' },
    { t: { ageSuitabilityMonths: 18, hasLoosePartsDeclaration: false }, expected: false, why: 'age 18 / no parts / no tag ⇒ FALSE' },
    { t: { ageSuitabilityMonths: 0, hasLoosePartsDeclaration: false }, expected: false, why: 'from birth ⇒ suitable under 3' },
    { t: { ageSuitabilityMonths: 36, hasLoosePartsDeclaration: true }, expected: true, why: 'both hazards' },
    { t: { ageSuitabilityMonths: 60, hasLoosePartsDeclaration: true }, expected: true, why: 'both hazards, older grade' },
  ];

  for (const { t, expected, why } of table) {
    it(`given {${String(t.ageSuitabilityMonths)}, ${String(t.hasLoosePartsDeclaration)}} and NO tag, when derived, then ${String(expected)} — ${why}`, () => {
      expect(isNotSuitableUnder3(t, NO_TAGS)).toBe(expected);
    });
  }

  it('DIRECTION, asserted explicitly: 36 months ⇒ NOT suitable under 3 (true), and it is NOT inverted', () => {
    expect(isNotSuitableUnder3({ ageSuitabilityMonths: 36, hasLoosePartsDeclaration: false }, NO_TAGS)).toBe(true);
    expect(isNotSuitableUnder3({ ageSuitabilityMonths: 18, hasLoosePartsDeclaration: false }, NO_TAGS)).toBe(false);
  });
});

describe('isNotSuitableUnder3 — the care tag is ONE fail-safe input, never the only one', () => {
  it('given the tag ALONE with no loose parts and a NULL age, when derived, then true', () => {
    expect(
      isNotSuitableUnder3(
        { ageSuitabilityMonths: null, hasLoosePartsDeclaration: false },
        [UNDER_3_CARE_TAG],
      ),
    ).toBe(true);
  });

  it('given safe facts + the tag, when derived, then true — the tag can only ADD a warning', () => {
    expect(
      isNotSuitableUnder3(
        { ageSuitabilityMonths: 18, hasLoosePartsDeclaration: false },
        [UNDER_3_CARE_TAG],
      ),
    ).toBe(true);
  });

  it('given warning facts + NO tag, when derived, then true — the warning renders with no tag set', () => {
    expect(
      isNotSuitableUnder3({ ageSuitabilityMonths: 36, hasLoosePartsDeclaration: false }, []),
    ).toBe(true);
  });

  it('given an unrelated tag list, when derived, then it is ignored', () => {
    expect(
      isNotSuitableUnder3(
        { ageSuitabilityMonths: 18, hasLoosePartsDeclaration: false },
        ['room:nursery', 'material:wool-fill'],
      ),
    ).toBe(false);
  });
});

describe('the two copy strings — their only home', () => {
  it('given the PDP long line, when read, then verbatim (§12.4.2)', () => {
    expect(UNDER_3_WARNING_LONG).toBe(
      'Not suitable for children under three. It has small parts and it is not a machine-made toy.',
    );
  });

  it('given the cart/checkout/slip short line, when read, then verbatim', () => {
    expect(UNDER_3_WARNING_SHORT).toBe('Not suitable for children under 3 — small parts.');
  });

  it('given the two lines, when compared, then they are distinct sentences', () => {
    expect(UNDER_3_WARNING_LONG).not.toBe(UNDER_3_WARNING_SHORT);
  });
});
