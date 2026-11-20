import { CATEGORY_TREE, categoryHref, leafHref } from '@repo/ui';
import { describe, expect, it } from 'vitest';

/** AMENDMENT-02 §2 (supersedes canon §4.1 / PRD §6.2). Three L1 traditions, ten L2 leaves, verbatim. */
const EXPECTED: readonly (readonly [string, string, readonly (readonly [string, string])[]])[] = [
  [
    'Madhubani / Mithila',
    'madhubani-mithila',
    [
      ['Tree of Life & Nature', 'mithila-tree-of-life'],
      ['Kohbar & Ritual', 'mithila-kohbar-ritual'],
      ['Figures & Folklore', 'mithila-figures-folklore'],
      ['Small Works on Paper', 'mithila-small-works'],
    ],
  ],
  [
    'Gond',
    'gond',
    [
      ['Birds & Beasts', 'gond-birds-and-beasts'],
      ['Trees & the Forest', 'gond-trees-and-forest'],
      ['Story & Narrative', 'gond-narrative'],
    ],
  ],
  [
    'Pichwai',
    'pichwai-kalamkari',
    [
      ['Devotional Pichwai', 'pichwai-devotional'],
      ['Lotus & Cow Motifs', 'pichwai-lotus-and-cows'],
    ],
  ],
  ['Contemporary', 'contemporary', [['Portraits', 'contemporary-portraits']]],
];

/**
 * Reserved, and therefore invisible: OQ-10's four future lines plus the five retired
 * canon-§4.1 L1 slugs and a spot-check of their retired leaves (AMENDMENT-02 §2/§4 —
 * deferred is not deleted; never reassign, never render).
 */
const RESERVED = [
  'jewellery',
  'stationery',
  'apparel',
  'kits-and-patterns',
  'paintings',
  'wool-crafts',
  'crochet',
  'toys',
  'home-decor',
  'canvas-paintings',
  'hand-knits',
  'amigurumi-toys',
  'cushions-and-throws',
];

describe('CATEGORY_TREE — AMENDMENT-02 §2', () => {
  it('given the tree, when the L1s are counted, then there are three traditions plus Contemporary', () => {
    expect(CATEGORY_TREE).toHaveLength(4);
  });

  it('given the tree, when the leaves are counted, then there are exactly ten', () => {
    const leaves = CATEGORY_TREE.flatMap((l1) => l1.children);
    expect(leaves).toHaveLength(10);
  });

  it('given the tree, when every label and slug is compared with AMENDMENT-02 §2, then they match exactly', () => {
    expect(
      CATEGORY_TREE.map((l1) => [l1.label, l1.slug, l1.children.map((l2) => [l2.label, l2.slug])]),
    ).toEqual(
      EXPECTED.map(([label, slug, children]) => [label, slug, children.map(([l, s]) => [l, s])]),
    );
  });

  it('given the tree, when the reserved and retired slugs are searched for, then none appears', () => {
    const slugs = CATEGORY_TREE.flatMap((l1) => [l1.slug, ...l1.children.map((l2) => l2.slug)]);
    for (const slug of RESERVED) {
      expect(slugs).not.toContain(slug);
    }
  });

  it('given the tree, when a href is built, then it is /shop/{l1} and /shop/{l1}/{l2}', () => {
    const gond = CATEGORY_TREE[1];
    expect(gond).toBeDefined();
    if (!gond) return;

    const narrative = gond.children[2];
    expect(narrative).toBeDefined();
    if (!narrative) return;

    expect(categoryHref(gond)).toBe('/shop/gond');
    expect(leafHref(gond, narrative)).toBe('/shop/gond/gond-narrative');
  });

  it('given every leaf, when the hrefs are collected, then all ten are distinct', () => {
    const hrefs = CATEGORY_TREE.flatMap((l1) => l1.children.map((l2) => leafHref(l1, l2)));
    expect(new Set(hrefs).size).toBe(10);
  });

  it('given the constant, when a mutation is attempted, then it is frozen', () => {
    expect(Object.isFrozen(CATEGORY_TREE)).toBe(true);
    for (const l1 of CATEGORY_TREE) {
      expect(Object.isFrozen(l1)).toBe(true);
      expect(Object.isFrozen(l1.children)).toBe(true);
    }
  });
});
