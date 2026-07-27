import { AGE_ROW_SAFE, AGE_ROW_WARNING, type Tag } from '@repo/core';
import { describe, expect, it } from 'vitest';

import {
  buildMaterialsRows,
  buildProvenanceBlocks,
  buildProvenanceLine,
  careRitualOf,
  careSlugsOf,
  colourFamilyLabelsOf,
  madeInValue,
  type TrustFacts,
} from '../../apps/storefront/src/lib/trust-modules';

/** Phase 10a — the PDP trust view models: present-only rows, TSG-03, no placeholder. */

function tag(type: Tag['type'], slug: string, label: string): Tag {
  return { id: `id-${type}-${slug}`, type, slug, label, isDerived: false };
}

const paintingTags: readonly Tag[] = [
  tag('material', 'natural-pigment', 'Natural pigment'),
  tag('material', 'handmade-paper', 'Handmade paper'),
  tag('technique', 'kachni-line-work', 'Kachni line work'),
  tag('colour-family', 'ochre', 'Ochre'),
  tag('care', 'keep-out-of-direct-sun', 'Keep out of direct sun'),
];

function facts(overrides: Partial<TrustFacts> = {}): TrustFacts {
  return {
    tags: paintingTags,
    provenanceItemsJson: {
      inspiration: 'The rains broke over the terrace.',
      materials: [{ materialTagSlug: 'natural-pigment', detail: 'pigments I grind myself' }],
      technique: [{ techniqueTagSlug: 'kachni-line-work', detail: 'nine days of nib line' }],
      surfaceMedium: 'Natural pigment on handmade paper',
      careRitual: 'Dust it on Sundays.',
    },
    hoursToMake: 90,
    categorySlug: 'mithila-tree-of-life',
    countryOfOrigin: 'IN',
    ageSuitabilityMonths: null,
    hasLoosePartsDeclaration: false,
    pieceUniqueNotes: 'A faint ochre run below the lowest branch.',
    studioTown: 'Kangra Valley, Himachal Pradesh',
    ...overrides,
  };
}

describe('buildMaterialsRows — §7.12.2, present-only', () => {
  it('given full facts, when built, then the rows come in the PRD order with real values', () => {
    const rows = buildMaterialsRows(facts());
    expect(rows.map((row) => row.label)).toEqual([
      'Material',
      'Technique',
      'Colour family',
      'Surface / medium',
      'Hours to make',
      'Made in',
    ]);
    expect(rows.find((row) => row.label === 'Hours to make')?.value).toBe(
      '90 hours with nib and brush',
    );
    expect(rows.find((row) => row.label === 'Made in')?.value).toBe('Kangra Valley, India');
  });

  it('given null surfaceMedium and materialLotId, when built, then NO row renders for them (AC 5)', () => {
    const rows = buildMaterialsRows(
      facts({
        provenanceItemsJson: {
          materials: [{ detail: 'lamp-black ink' }],
        },
      }),
    );
    expect(rows.some((row) => row.label === 'Surface / medium')).toBe(false);
    for (const row of rows) {
      expect(row.value.trim()).not.toBe('');
      expect(row.value).not.toBe('N/A');
    }
  });

  it('given the EU responsible person ([BLOCKED: OQ-04]), when built, then the row renders NOWHERE', () => {
    expect(buildMaterialsRows(facts()).some((row) => /responsible person/i.test(row.label))).toBe(
      false,
    );
  });

  it('given warning facts, when built, then the age row is the DERIVED warning (TSG-03)', () => {
    const rows = buildMaterialsRows(facts({ hasLoosePartsDeclaration: true }));
    expect(rows.find((row) => row.label === 'Age suitability')?.value).toBe(AGE_ROW_WARNING);
  });

  it('given a recorded SAFE age grading (< 36), when built, then the safe row; a 36-month grade is the WARNING; NO facts ⇒ NO age row', () => {
    // 35b direction: `>= 36` is not-under-3 (the warning). An 18-month grade is suitable under 3.
    const safeRows = buildMaterialsRows(facts({ ageSuitabilityMonths: 18 }));
    expect(safeRows.find((row) => row.label === 'Age suitability')?.value).toBe(AGE_ROW_SAFE);
    const warnRows = buildMaterialsRows(facts({ ageSuitabilityMonths: 36 }));
    expect(warnRows.find((row) => row.label === 'Age suitability')?.value).toBe(AGE_ROW_WARNING);
    const noFacts = buildMaterialsRows(
      facts({ ageSuitabilityMonths: null, hasLoosePartsDeclaration: null }),
    );
    expect(noFacts.some((row) => row.label === 'Age suitability')).toBe(false);
  });

  it('given the care:not-suitable-under-3 Tag with genuinely safe facts, when built, then the Tag changes NOTHING (the materials row is facts-only)', () => {
    const tagged = facts({
      ageSuitabilityMonths: 18,
      hasLoosePartsDeclaration: false,
      tags: [...paintingTags, tag('care', 'not-suitable-under-3', 'Not suitable under 3')],
    });
    const rows = buildMaterialsRows(tagged);
    expect(rows.find((row) => row.label === 'Age suitability')?.value).toBe(AGE_ROW_SAFE);
  });
});

describe('buildProvenanceBlocks — the four §12.1.2 blocks, present-only', () => {
  it('given full facts with a Piece, when built, then all four blocks; "itself" prefers uniqueNotes', () => {
    const blocks = buildProvenanceBlocks(facts());
    expect(blocks.map((block) => block.label)).toEqual([
      'Why I made it',
      "What it's made of",
      'How long it took',
      'What makes it itself',
    ]);
    expect(blocks.at(-1)?.body).toBe('A faint ochre run below the lowest branch.');
  });

  it('given no Piece, when built, then "itself" falls back to provenance.variance', () => {
    const blocks = buildProvenanceBlocks(
      facts({
        pieceUniqueNotes: null,
        provenanceItemsJson: { variance: 'No two ponds settle alike.' },
      }),
    );
    expect(blocks.find((block) => block.label === 'What makes it itself')?.body).toBe(
      'No two ponds settle alike.',
    );
  });

  it('given empty provenance and no hours, when built, then NO blocks — no placeholder', () => {
    expect(
      buildProvenanceBlocks(
        facts({ provenanceItemsJson: null, hoursToMake: null, pieceUniqueNotes: null }),
      ),
    ).toEqual([]);
  });
});

describe('the small helpers', () => {
  it('careSlugsOf / colourFamilyLabelsOf / careRitualOf read the right slices', () => {
    expect(careSlugsOf(paintingTags)).toEqual(['keep-out-of-direct-sun']);
    expect(colourFamilyLabelsOf(paintingTags)).toEqual(['Ochre']);
    expect(careRitualOf({ careRitual: ' Dust it. ' })).toBe('Dust it.');
    expect(careRitualOf(null)).toBeNull();
  });

  it('madeInValue uses the town segment + the country name; country alone without a town', () => {
    expect(madeInValue('IN', 'Kangra Valley, Himachal Pradesh')).toBe('Kangra Valley, India');
    expect(madeInValue('IN', null)).toBe('India');
  });

  it('buildProvenanceLine joins materials, technique and hours with the §7.12.1 middot', () => {
    expect(buildProvenanceLine(facts())).toBe(
      'pigments I grind myself · nine days of nib line · 90 hours with nib and brush',
    );
  });
});
