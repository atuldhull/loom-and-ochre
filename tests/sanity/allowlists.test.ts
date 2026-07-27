import { describe, expect, it } from 'vitest';

import { CARE_ANCHORS, isCareAnchor } from '../../sanity/schema/page';
import { isModuleType, MODULE_TYPES } from '../../sanity/schema/home-module';

/**
 * The two hard-coded `as const` allowlists (phase 12A §4.3, §5.4). Both are validated on
 * write in the schema; here we prove the predicates accept the closed set and reject the rest.
 */
describe('HOME_MODULE.moduleType allowlist', () => {
  it('given the eleven locked module types, then the list has exactly eleven, in order', () => {
    expect(MODULE_TYPES).toEqual([
      'HERO',
      'FEATURED_COLLECTION',
      'NEW_ARRIVALS',
      'ONE_OF_ONE',
      'MAKER',
      'PROCESS',
      'CATEGORY_TILES',
      'TESTIMONIALS',
      'JOURNAL',
      'INSTAGRAM',
      'NEWSLETTER',
    ]);
    expect(MODULE_TYPES).toHaveLength(11);
  });

  it('given a known module type, when checked, then it is accepted', () => {
    for (const value of MODULE_TYPES) {
      expect(isModuleType(value)).toBe(true);
    }
  });

  it('given a twelfth (unknown) value, when checked, then it is rejected', () => {
    expect(isModuleType('FOOTER')).toBe(false);
    expect(isModuleType('hero')).toBe(false); // spelling is locked
    expect(isModuleType('')).toBe(false);
    expect(isModuleType(42)).toBe(false);
  });
});

describe('careSections[].anchor allowlist', () => {
  it('given the closed care vocabulary, then it is exactly AMENDMENT-02 §3’s five values', () => {
    // The amendment outranks the retired canon §4.2 wool list on catalogue taxonomy — these
    // five must equal core/catalog/care-copy.ts’s CARE_TAG_SLUGS and the seeded `care` Tags.
    expect(CARE_ANCHORS).toEqual([
      'keep-out-of-direct-sun',
      'dust-gently',
      'avoid-damp-walls',
      'frame-under-glass',
      'roll-do-not-fold',
    ]);
    expect(CARE_ANCHORS).toHaveLength(5);
  });

  it('given core’s closed care map, then the anchors and CARE_TAG_SLUGS are the same set', async () => {
    const { CARE_TAG_SLUGS } = await import('../../packages/core/src/catalog/care-copy');
    expect([...CARE_ANCHORS].sort()).toEqual([...CARE_TAG_SLUGS].sort());
  });

  it('given a known care anchor, when checked, then it is accepted', () => {
    for (const value of CARE_ANCHORS) {
      expect(isCareAnchor(value)).toBe(true);
    }
  });

  it('given the withdrawn `not-suitable-under-3`, when checked, then it is rejected (canon §4.5)', () => {
    expect(isCareAnchor('not-suitable-under-3')).toBe(false);
  });

  it('given an unknown value, when checked, then it is rejected', () => {
    expect(isCareAnchor('machine-wash')).toBe(false);
    expect(isCareAnchor('')).toBe(false);
    expect(isCareAnchor(7)).toBe(false);
  });
});
