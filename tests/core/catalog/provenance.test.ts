import { parseProvenance, provenanceLineOf } from '@repo/core';
import { describe, expect, it } from 'vitest';

/** Phase 10a §2.2 — the total parse of `provenanceItemsJson` and the derived §7.12.1 line. */

describe('parseProvenance — total, forgiving, no throw', () => {
  it('given null / a scalar / an array, when parsed, then null', () => {
    expect(parseProvenance(null)).toBeNull();
    expect(parseProvenance('a string')).toBeNull();
    expect(parseProvenance(42)).toBeNull();
    expect(parseProvenance([{ label: 'x', value: 'y' }])).toBeNull();
  });

  it('given an empty or all-blank document, when parsed, then null (nothing to render)', () => {
    expect(parseProvenance({})).toBeNull();
    expect(parseProvenance({ inspiration: '   ', materials: [] })).toBeNull();
  });

  it('given the structured §12.1.1 document, when parsed, then the slots come through trimmed', () => {
    const parsed = parseProvenance({
      inspiration: '  I painted this in April.  ',
      materials: [
        { materialTagSlug: 'ink', detail: 'lamp-black ink', sourceName: 'the bazaar' },
        { detail: '' }, // no detail ⇒ nothing to render ⇒ skipped
        'garbage',
      ],
      technique: [{ techniqueTagSlug: 'kachni-line-work', detail: 'nib line work' }],
      variance: 'No two ponds settle alike.',
      surfaceMedium: 'Ink on paper',
      careRitual: 'Dust it on Sundays.',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.inspiration).toBe('I painted this in April.');
    expect(parsed?.materials).toEqual([
      {
        detail: 'lamp-black ink',
        materialTagSlug: 'ink',
        sourceName: 'the bazaar',
        materialLotId: null,
      },
    ]);
    expect(parsed?.technique).toEqual([
      { detail: 'nib line work', techniqueTagSlug: 'kachni-line-work' },
    ]);
    expect(parsed?.variance).toBe('No two ponds settle alike.');
    expect(parsed?.surfaceMedium).toBe('Ink on paper');
    expect(parsed?.fillMaterial).toBeNull();
    expect(parsed?.eyeType).toBeNull();
    expect(parsed?.careRitual).toBe('Dust it on Sundays.');
  });

  it('given mistyped slots, when parsed, then they read as absent — never a crash, never a placeholder', () => {
    const parsed = parseProvenance({ inspiration: 42, materials: 'nope', surfaceMedium: {} });
    expect(parsed).toBeNull();
  });
});

describe('provenanceLineOf — the derived §7.12.1 line', () => {
  const provenance = parseProvenance({
    materials: [{ detail: 'natural indigo, two dye baths' }, { detail: 'handmade paper' }],
    technique: [{ detail: 'hand-spun' }],
  });

  it('given materials, technique and hours, when joined, then middot-separated in order', () => {
    expect(provenanceLineOf(provenance, '11 hours at the wheel')).toBe(
      'natural indigo, two dye baths · handmade paper · hand-spun · 11 hours at the wheel',
    );
  });

  it('given no hours, when joined, then the hours segment is simply absent', () => {
    expect(provenanceLineOf(provenance, null)).toBe(
      'natural indigo, two dye baths · handmade paper · hand-spun',
    );
  });

  it('given nothing at all, when joined, then null — no empty line renders', () => {
    expect(provenanceLineOf(null, null)).toBeNull();
  });
});
