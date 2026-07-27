import {
  COLOUR_CRITICAL_LEAF_CATEGORY_SLUGS,
  isColourCritical,
  MEDIA_ROLE_ORDER,
  sortMediaForGallery,
} from '@repo/core';
import type { MediaRole } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * core/media/roles — the gallery's ordering and the §18.3.4 colour-criticality rule (phase 8a).
 * Pure domain tests: no DB, no network, no vendor.
 */

function shot(role: MediaRole, position: number): { role: MediaRole; position: number } {
  return { role, position };
}

describe('MEDIA_ROLE_ORDER — canon §8.2 #9', () => {
  it('given the locked 8-shot recipe, when read, then the order is HERO → PACKAGING, exactly eight roles', () => {
    expect(MEDIA_ROLE_ORDER).toEqual([
      'HERO',
      'IN_ROOM_AT_SCALE',
      'IN_HAND_ON_BODY',
      'TEXTURE_MACRO',
      'REVERSE_EDGES_SIGNATURE',
      'MAKERS_MARK',
      'PROCESS',
      'PACKAGING',
    ]);
  });
});

describe('sortMediaForGallery — PRD §7.2 (role order, then position)', () => {
  it('given media in any order, when sorted, then role order wins over position', () => {
    const input = [
      shot('PACKAGING', 0),
      shot('TEXTURE_MACRO', 0),
      shot('HERO', 5),
      shot('MAKERS_MARK', 0),
      shot('IN_ROOM_AT_SCALE', 0),
    ];

    expect(sortMediaForGallery(input).map((m) => m.role)).toEqual([
      'HERO',
      'IN_ROOM_AT_SCALE',
      'TEXTURE_MACRO',
      'MAKERS_MARK',
      'PACKAGING',
    ]);
  });

  it('given several media in one role, when sorted, then position ascending breaks the tie within the role', () => {
    const input = [
      shot('PROCESS', 2),
      shot('HERO', 1),
      shot('PROCESS', 0),
      shot('PROCESS', 1),
      shot('HERO', 0),
    ];

    expect(sortMediaForGallery(input).map((m) => [m.role, m.position])).toEqual([
      ['HERO', 0],
      ['HERO', 1],
      ['PROCESS', 0],
      ['PROCESS', 1],
      ['PROCESS', 2],
    ]);
  });

  it('given an input array, when sorted, then a new array is returned and the input is not mutated', () => {
    const input = [shot('PACKAGING', 0), shot('HERO', 0)];
    const result = sortMediaForGallery(input);

    expect(result).not.toBe(input);
    expect(input.map((m) => m.role)).toEqual(['PACKAGING', 'HERO']);
  });
});

describe('isColourCritical — PRD §18.3.4, the locked rule', () => {
  /** A product context that trips none of the three branches on its own. */
  const neutralProduct = {
    leafCategorySlug: 'soft-toys',
    tags: ['occasion:housewarming'] as const,
  };

  it.each(['HERO', 'TEXTURE_MACRO', 'REVERSE_EDGES_SIGNATURE'] as const)(
    'given role %s, when checked, then it is colour-critical regardless of category or tags',
    (role) => {
      expect(isColourCritical({ role }, neutralProduct)).toBe(true);
    },
  );

  it.each(['canvas-paintings', 'works-on-paper', 'miniatures', 'framed-art'] as const)(
    'given the PRD §18.3.4 painting leaf slug %s, when checked, then it is colour-critical for any role',
    (leafCategorySlug) => {
      expect(isColourCritical({ role: 'MAKERS_MARK' }, { leafCategorySlug, tags: [] })).toBe(true);
    },
  );

  it('given a live AMENDMENT-02 painting leaf, when checked, then it is colour-critical (the launch catalogue is all paintings)', () => {
    expect(
      isColourCritical({ role: 'PROCESS' }, { leafCategorySlug: 'gond-narrative', tags: [] }),
    ).toBe(true);
    // Every live leaf of the painting-first tree is on the list, not just a sample.
    for (const slug of [
      'mithila-tree-of-life',
      'mithila-kohbar-ritual',
      'mithila-figures-folklore',
      'mithila-small-works',
      'gond-birds-and-beasts',
      'gond-trees-and-forest',
      'gond-narrative',
      'pichwai-devotional',
      'pichwai-lotus-and-cows',
      'kalamkari-narrative',
    ]) {
      expect(COLOUR_CRITICAL_LEAF_CATEGORY_SLUGS).toContain(slug);
    }
  });

  it('given a material:natural-dye tag (the PRD string) or technique:natural-dyeing (the seeded spelling), when checked, then both are colour-critical', () => {
    expect(
      isColourCritical(
        { role: 'PACKAGING' },
        { leafCategorySlug: 'soft-toys', tags: ['material:natural-dye'] },
      ),
    ).toBe(true);
    expect(
      isColourCritical(
        { role: 'PACKAGING' },
        { leafCategorySlug: 'soft-toys', tags: ['technique:natural-dyeing'] },
      ),
    ).toBe(true);
  });

  it.each(['colour-family:ochre', 'colour-family:indigo', 'colour-family:terracotta'] as const)(
    'given the dye-family tag %s, when checked, then it is colour-critical',
    (tag) => {
      expect(
        isColourCritical(
          { role: 'IN_HAND_ON_BODY' },
          { leafCategorySlug: 'soft-toys', tags: [tag] },
        ),
      ).toBe(true);
    },
  );

  it('given a Product merely TITLED "Indigo Fields No. 7" — no colour-family:indigo tag, a non-painting leaf, a non-critical role — then it is NOT colour-critical', () => {
    // The title never reaches the rule at all: tags are exact `type:value` strings from the
    // closed vocabulary, never substring-matched against copy (§18.3.4).
    expect(
      isColourCritical(
        { role: 'MAKERS_MARK' },
        { leafCategorySlug: 'soft-toys', tags: ['colour-family:ivory', 'room:nursery'] },
      ),
    ).toBe(false);
  });

  it('given a partial tag overlap ("indigo" inside another string), when checked, then it does not substring-fire', () => {
    expect(
      isColourCritical(
        { role: 'PROCESS' },
        { leafCategorySlug: 'soft-toys', tags: ['colour-family:indigo-adjacent'] },
      ),
    ).toBe(false);
  });
});
