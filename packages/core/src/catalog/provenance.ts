/**
 * core/catalog/provenance — the typed reading of `Product.provenanceItemsJson`
 * (phase 10a §2.2; PRD §12.1.1's structured slots, §7.12.1's derived line).
 *
 * The stored jsonb has no schema migration behind it yet (the Console write path is a
 * later phase), so parsing is TOTAL and forgiving: a malformed document yields `null` or
 * skips the malformed slot — the render rule is "a missing value means a missing line",
 * never a placeholder and never a throw (phase 10a §4 Honesty).
 *
 * [ASSUMPTION — flagged in the 10a report] §7.12.1 sketches `provenanceItemsJson` as a
 * flat `{label, value}[]`; §12.1.1 specifies the structured slots (inspiration /
 * materials[] / technique[] / variance). The structured shape wins (it is the later,
 * checkable spec — "structured, not a paragraph") and the §7.12.1 `·`-separated line is
 * DERIVED from it. The per-object optional display fields the PDP needs but no column
 * carries (`surfaceMedium`, `fibreCompositionPct`, `fillMaterial`, `eyeType`,
 * `hangingDrop`, and §7.14's free-prose care ritual as `careRitual`) live on the same
 * document — the most reversible home short of a forbidden migration.
 */

export type ProvenanceMaterial = {
  readonly detail: string;
  readonly materialTagSlug: string | null;
  readonly sourceName: string | null;
  readonly materialLotId: string | null;
};

export type ProvenanceTechnique = {
  readonly detail: string;
  readonly techniqueTagSlug: string | null;
};

export type Provenance = {
  readonly inspiration: string | null;
  readonly materials: readonly ProvenanceMaterial[];
  readonly technique: readonly ProvenanceTechnique[];
  readonly variance: string | null;
  readonly surfaceMedium: string | null;
  readonly fibreCompositionPct: string | null;
  readonly fillMaterial: string | null;
  readonly eyeType: string | null;
  readonly hangingDrop: string | null;
  readonly careRitual: string | null;
};

function asTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function asMaterials(value: unknown): readonly ProvenanceMaterial[] {
  if (!Array.isArray(value)) return [];
  const out: ProvenanceMaterial[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;
    const detail = asTrimmedString(record['detail']);
    if (detail === null) continue; // a material with no detail has nothing to render
    out.push({
      detail,
      materialTagSlug: asTrimmedString(record['materialTagSlug']),
      sourceName: asTrimmedString(record['sourceName']),
      materialLotId: asTrimmedString(record['materialLotId']),
    });
  }
  return out;
}

function asTechnique(value: unknown): readonly ProvenanceTechnique[] {
  if (!Array.isArray(value)) return [];
  const out: ProvenanceTechnique[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;
    const detail = asTrimmedString(record['detail']);
    if (detail === null) continue;
    out.push({ detail, techniqueTagSlug: asTrimmedString(record['techniqueTagSlug']) });
  }
  return out;
}

/** Total: anything that is not a plain object (or holds nothing renderable) is `null`. */
export function parseProvenance(json: unknown): Provenance | null {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return null;
  const record = json as Record<string, unknown>;
  const parsed: Provenance = {
    inspiration: asTrimmedString(record['inspiration']),
    materials: asMaterials(record['materials']),
    technique: asTechnique(record['technique']),
    variance: asTrimmedString(record['variance']),
    surfaceMedium: asTrimmedString(record['surfaceMedium']),
    fibreCompositionPct: asTrimmedString(record['fibreCompositionPct']),
    fillMaterial: asTrimmedString(record['fillMaterial']),
    eyeType: asTrimmedString(record['eyeType']),
    hangingDrop: asTrimmedString(record['hangingDrop']),
    careRitual: asTrimmedString(record['careRitual']),
  };
  const empty =
    parsed.inspiration === null &&
    parsed.materials.length === 0 &&
    parsed.technique.length === 0 &&
    parsed.variance === null &&
    parsed.surfaceMedium === null &&
    parsed.fibreCompositionPct === null &&
    parsed.fillMaterial === null &&
    parsed.eyeType === null &&
    parsed.hangingDrop === null &&
    parsed.careRitual === null;
  return empty ? null : parsed;
}

/** §7.12.1's separator — the literal middle dot the badge copy also uses (U+00B7). */
const DOT = '·';

/**
 * The §7.12.1 provenance line, derived: material details, technique details, then the
 * hours phrase — `·`-separated. Null when there is nothing to say (no placeholder).
 */
export function provenanceLineOf(
  provenance: Provenance | null,
  hoursLineText: string | null,
): string | null {
  const parts = [
    ...(provenance?.materials.map((material) => material.detail) ?? []),
    ...(provenance?.technique.map((technique) => technique.detail) ?? []),
    ...(hoursLineText === null ? [] : [hoursLineText]),
  ];
  return parts.length === 0 ? null : parts.join(` ${DOT} `);
}
