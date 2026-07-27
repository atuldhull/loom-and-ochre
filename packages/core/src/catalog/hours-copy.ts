/**
 * core/catalog/hours-copy — the Category's true unit-of-work verb behind `hoursToMake`
 * (phase 10a §2.2; §3.1.3 FR-PDP-009: "11.5 hours at the loom", or the Category's true
 * verb). A CLOSED map over the live AMENDMENT-02 leaf slugs, phrased for how each
 * tradition is actually worked — never generated, never guessed. Unknown category ⇒ the
 * plain "11.5 hours". `hoursToMake` null ⇒ NO line at all (a "0 hours" would be a lie).
 */

/** leaf categorySlug → the suffix after "{n} hours". Closed; extend only with a real leaf. */
export const HOURS_UNIT_PHRASES: Readonly<Record<string, string>> = {
  // Mithila is drawn first in fine nib line work, then filled (kachni/bharni).
  'mithila-tree-of-life': 'with nib and brush',
  'mithila-kohbar-ritual': 'with nib and brush',
  'mithila-figures-folklore': 'with nib and brush',
  'mithila-small-works': 'with nib and brush',
  // Gond's signature infill is the dot-and-dash pattern (AMENDMENT-02 §3).
  'gond-birds-and-beasts': 'of dot-and-dash brushwork',
  'gond-trees-and-forest': 'of dot-and-dash brushwork',
  'gond-narrative': 'of dot-and-dash brushwork',
  // Pichwai is painted on starched cloth; Kalamkari is drawn with the kalam pen.
  'pichwai-devotional': 'at the cloth',
  'pichwai-lotus-and-cows': 'at the cloth',
  'kalamkari-narrative': 'with the kalam pen',
};

/**
 * numeric(5,1) hours as prose: 90 → "90", 11.5 → "11.5" — never "90.0". `String` prints
 * the shortest round-trip, which for a one-decimal numeric is exactly the stored digits
 * (no float formatter method — the core float ban grep keeps catalog/ clean of them).
 */
export function formatHours(hours: number): string {
  return String(hours);
}

/**
 * The rendered hours line ("90 hours with nib and brush"), or null when `hoursToMake` is
 * null — the line is then absent (FR-PDP-009: no provenance line without a value).
 */
export function hoursLine(hours: number | null, categorySlug: string): string | null {
  if (hours === null) return null;
  const phrase = HOURS_UNIT_PHRASES[categorySlug];
  const base = `${formatHours(hours)} hours`;
  return phrase === undefined ? base : `${base} ${phrase}`;
}
