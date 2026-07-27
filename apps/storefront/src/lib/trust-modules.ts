import {
  AGE_ROW_SAFE,
  AGE_ROW_WARNING,
  hoursLine,
  parseProvenance,
  provenanceLineOf,
  requiresUnderThreeWarning,
  type Provenance,
  type Tag,
} from '@repo/core';
import type { MaterialsRow, ProvenanceBlock } from '@repo/ui';

/**
 * The PDP trust modules' view-model builder (phase 10a §2.2/§2.6): pure functions over
 * the page's ONE existing read (the `CatalogProduct` graph + `PdpView`) — no query of its
 * own, no fetch in a component. The no-placeholder rule is enforced HERE: a missing value
 * produces NO row and NO block (§4 Honesty — a missing value means a missing line).
 */

export type TrustFacts = {
  readonly tags: readonly Tag[];
  readonly provenanceItemsJson: unknown;
  readonly hoursToMake: number | null;
  readonly categorySlug: string;
  // Phase 35a: customs is NULL-able now (a DRAFT has none); the "Made in" row renders
  // present-only. A PUBLISHED product always carries it (the 35c publish gate).
  readonly countryOfOrigin: string | null;
  readonly ageSuitabilityMonths: number | null;
  readonly hasLoosePartsDeclaration: boolean | null;
  /** `Piece.uniqueNotes` for a one-of-one — §12.1.1's "what makes it itself" source. */
  readonly pieceUniqueNotes: string | null;
  /** The `studioTown` Setting when the artisan card resolved; null renders country only. */
  readonly studioTown: string | null;
};

function labelsOf(tags: readonly Tag[], type: Tag['type']): readonly string[] {
  return tags.filter((tag) => tag.type === type).map((tag) => tag.label);
}

export function careSlugsOf(tags: readonly Tag[]): readonly string[] {
  return tags.filter((tag) => tag.type === 'care').map((tag) => tag.slug);
}

export function colourFamilyLabelsOf(tags: readonly Tag[]): readonly string[] {
  return labelsOf(tags, 'colour-family');
}

/** §7.14's free-prose ritual paragraph — carried on the provenance document (no column). */
export function careRitualOf(provenanceItemsJson: unknown): string | null {
  return parseProvenance(provenanceItemsJson)?.careRitual ?? null;
}

/** ISO-3166 alpha-2 → the English name; the bare code if the runtime cannot name it. */
function regionName(countryOfOrigin: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(countryOfOrigin) ?? countryOfOrigin;
  } catch {
    return countryOfOrigin;
  }
}

/**
 * §7.12.2's "Made in" — `countryOfOrigin` + the studio's town ("Kangra Valley, India").
 * [ASSUMPTION, flagged]: `studioTown` stores the fuller "Town, State"; the row uses the
 * town segment alone, per the PRD's own example.
 */
export function madeInValue(countryOfOrigin: string, studioTown: string | null): string {
  const country = regionName(countryOfOrigin);
  const town = studioTown?.split(',')[0]?.trim() ?? '';
  return town === '' ? country : `${town}, ${country}`;
}

/**
 * The four labelled §12.1.2 blocks, present-only. FR-PDP-602 (the publish gate that
 * guarantees all four on a published Product) is a later phase — until then a partial
 * document renders partially, never with a placeholder.
 */
export function buildProvenanceBlocks(facts: TrustFacts): readonly ProvenanceBlock[] {
  const provenance = parseProvenance(facts.provenanceItemsJson);
  const hours = hoursLine(facts.hoursToMake, facts.categorySlug);
  const itself = facts.pieceUniqueNotes ?? provenance?.variance ?? null;
  const blocks: ProvenanceBlock[] = [];
  if (provenance?.inspiration != null) {
    blocks.push({ label: 'Why I made it', body: provenance.inspiration });
  }
  if (provenance !== null && provenance.materials.length > 0) {
    blocks.push({
      label: "What it's made of",
      body: provenance.materials.map((material) => material.detail).join(' '),
    });
  }
  if (hours !== null) {
    blocks.push({ label: 'How long it took', body: hours });
  }
  if (itself !== null && itself.trim() !== '') {
    blocks.push({ label: 'What makes it itself', body: itself.trim() });
  }
  return blocks;
}

/** The §7.12.1 `·`-separated provenance line, derived from the same document. */
export function buildProvenanceLine(facts: TrustFacts): string | null {
  return provenanceLineOf(
    parseProvenance(facts.provenanceItemsJson),
    hoursLine(facts.hoursToMake, facts.categorySlug),
  );
}

/**
 * The §7.12.2 materials table, rows in the PRD's order, present-only. The age row is
 * DERIVED (safety.ts, TSG-03) — the withdrawn under-3 care Tag is not an input, in
 * either direction. The EU-responsible-person row renders NOWHERE ([BLOCKED: OQ-04]).
 */
export function buildMaterialsRows(facts: TrustFacts): readonly MaterialsRow[] {
  const provenance: Provenance | null = parseProvenance(facts.provenanceItemsJson);
  const rows: MaterialsRow[] = [];

  const materials = labelsOf(facts.tags, 'material');
  if (materials.length > 0) {
    const fibre = provenance?.fibreCompositionPct;
    rows.push({
      label: 'Material',
      value: fibre == null ? materials.join(', ') : `${materials.join(', ')} — ${fibre}`,
    });
  }
  const techniques = labelsOf(facts.tags, 'technique');
  if (techniques.length > 0) rows.push({ label: 'Technique', value: techniques.join(', ') });
  const colours = colourFamilyLabelsOf(facts.tags);
  if (colours.length > 0) rows.push({ label: 'Colour family', value: colours.join(', ') });
  if (provenance?.surfaceMedium != null) {
    rows.push({ label: 'Surface / medium', value: provenance.surfaceMedium });
  }
  const hours = hoursLine(facts.hoursToMake, facts.categorySlug);
  if (hours !== null) rows.push({ label: 'Hours to make', value: hours });
  // Present-only (§4 Honesty): a Product with no recorded origin (a DRAFT, 35a) gets no row.
  if (facts.countryOfOrigin !== null) {
    rows.push({ label: 'Made in', value: madeInValue(facts.countryOfOrigin, facts.studioTown) });
  }
  if (provenance?.fillMaterial != null) {
    rows.push({ label: 'Fill', value: provenance.fillMaterial });
  }
  if (provenance?.eyeType != null) rows.push({ label: 'Eyes', value: provenance.eyeType });

  // Age suitability (§2.1): the warning row whenever the DERIVED warning holds; the safe
  // row only when an age grading was actually recorded ([ASSUMPTION, flagged]: a painting
  // with no recorded facts gets NO row — "Suitable from birth" without facts is a claim).
  const warning = requiresUnderThreeWarning({
    ageSuitabilityMonths: facts.ageSuitabilityMonths,
    hasLoosePartsDeclaration: facts.hasLoosePartsDeclaration,
  });
  if (warning) {
    rows.push({ label: 'Age suitability', value: AGE_ROW_WARNING });
  } else if (facts.ageSuitabilityMonths !== null) {
    rows.push({ label: 'Age suitability', value: AGE_ROW_SAFE });
  }
  return rows;
}
