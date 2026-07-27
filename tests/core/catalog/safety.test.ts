import {
  AGE_ROW_SAFE,
  AGE_ROW_WARNING,
  requiresUnderThreeWarning,
  TOY_SAFETY_FACTS_MISSING,
  toySafetyFactsAreMissing,
  UNDER_3_WARNING_LONG,
  UNDER_THREE_SAFETY_LINE,
  type ToySafetyFacts,
} from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 10a §6 — the FULL truth table for the child-safety derivation (canon §4.5
 * TSG-01…TSG-03, DM-14). This is a child-safety function: branch coverage 100%, every
 * combination written out, no clever loops hiding a case.
 */

describe('requiresUnderThreeWarning — the TSG-03 truth table (facts only)', () => {
  // Phase 35b corrected the direction: the warning holds when `ageSuitabilityMonths >= 36` (not
  // under three) OR loose parts are declared. Phase 10a shipped the inverse (`< 36`), a stale
  // transcription of canon §4.5 TSG-03's formula; PRD §6.10.2 (plastic-eyes-refused-below-36) and
  // 35a's "36 = not under 3" note require `>= 36`. This function now delegates to the single
  // derivation `isNotSuitableUnder3` (facts only — no Tag reaches this surface).
  const table: readonly { facts: ToySafetyFacts; expected: boolean }[] = [
    { facts: { ageSuitabilityMonths: null, hasLoosePartsDeclaration: null }, expected: false },
    { facts: { ageSuitabilityMonths: null, hasLoosePartsDeclaration: false }, expected: false },
    { facts: { ageSuitabilityMonths: 36, hasLoosePartsDeclaration: false }, expected: true },
    { facts: { ageSuitabilityMonths: 35, hasLoosePartsDeclaration: false }, expected: false },
    { facts: { ageSuitabilityMonths: null, hasLoosePartsDeclaration: true }, expected: true },
    { facts: { ageSuitabilityMonths: 60, hasLoosePartsDeclaration: true }, expected: true },
    { facts: { ageSuitabilityMonths: 0, hasLoosePartsDeclaration: false }, expected: false },
    // The remaining corners, written out so no branch is untested:
    { facts: { ageSuitabilityMonths: 36, hasLoosePartsDeclaration: null }, expected: true },
    { facts: { ageSuitabilityMonths: 35, hasLoosePartsDeclaration: null }, expected: false },
    { facts: { ageSuitabilityMonths: 36, hasLoosePartsDeclaration: true }, expected: true },
  ];

  for (const { facts, expected } of table) {
    it(`given {${String(facts.ageSuitabilityMonths)}, ${String(facts.hasLoosePartsDeclaration)}}, when derived, then ${String(expected)}`, () => {
      expect(requiresUnderThreeWarning(facts)).toBe(expected);
    });
  }

  it('given a genuinely safe grading {18,false}, when derived, then NO warning — a present care Tag cannot reach this facts-only surface', () => {
    // `requiresUnderThreeWarning` admits the two facts and nothing else: a tag list cannot reach
    // it. The Tag-aware fail-safe input lives in `isNotSuitableUnder3` (tested separately).
    const safeFacts: ToySafetyFacts = { ageSuitabilityMonths: 18, hasLoosePartsDeclaration: false };
    const tags = ['care:not-suitable-under-3']; // present on the Product, invisible here
    expect(tags).toContain('care:not-suitable-under-3');
    expect(requiresUnderThreeWarning(safeFacts)).toBe(false);
  });
});

describe('toySafetyFactsAreMissing — the TSG-02 gap detector', () => {
  it('given both facts null, when checked, then missing (the data-error branch)', () => {
    expect(
      toySafetyFactsAreMissing({ ageSuitabilityMonths: null, hasLoosePartsDeclaration: null }),
    ).toBe(true);
  });
  it('given either fact recorded, when checked, then not missing', () => {
    expect(
      toySafetyFactsAreMissing({ ageSuitabilityMonths: 36, hasLoosePartsDeclaration: null }),
    ).toBe(false);
    expect(
      toySafetyFactsAreMissing({ ageSuitabilityMonths: null, hasLoosePartsDeclaration: false }),
    ).toBe(false);
  });
});

describe('the locked strings', () => {
  it('given the §12.4.2 toys line, when read, then it is the single toy-safety long copy (no duplicate literal)', () => {
    // The verbatim words are pinned once, in tests/core/catalog/toy-safety.test.ts. Here we only
    // assert the phase-10a alias still resolves to that one source (phase 35b §2.2).
    expect(UNDER_THREE_SAFETY_LINE).toBe(UNDER_3_WARNING_LONG);
  });
  it('given the §7.12.2 age rows, when read, then verbatim (em dash U+2014)', () => {
    expect(AGE_ROW_WARNING).toBe('Not suitable under 3 years — small parts');
    expect(AGE_ROW_SAFE).toBe('Suitable from birth');
  });
  it('given the report token, when read, then the phase-file name', () => {
    expect(TOY_SAFETY_FACTS_MISSING).toBe('TOY_SAFETY_FACTS_MISSING');
  });
});
