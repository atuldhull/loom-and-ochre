/**
 * core/media/alt-text — the domain-layer alt-text guard (PRD §16.6.3 G-2, ADM-095). Pure and
 * framework-free. Built in phase 8 unwired, for the phase-35 publish gate to call; phase 35b
 * widens its signature and raises the floor without dropping a rule.
 *
 * The DB `CHECK (length(trim("altText")) >= 15)` (raised 10 → 15 by phase 35a to match ADM-095)
 * is the last line of defence; THIS is the domain validator the gate calls. A bad alt in the seed
 * is a seed bug surfaced in a test, never an exception in a customer's face.
 *
 * FLOOR: ADM-095 raised the minimum from phase 8's 10 to 15 characters. The PRD outranks the older
 * phase brief, and 35a already raised the DB CHECK to match — so 15 it is, in both places.
 */

/** Why an alt text was refused — the publish gate maps these to plain-voice copy (SM-09). */
export type AltTextRejection =
  | 'EMPTY'
  | 'TOO_SHORT'
  | 'EQUALS_TITLE'
  | 'EQUALS_FILENAME'
  | 'PLACEHOLDER_WORD'
  | 'PLACEHOLDER_PREFIX';

/** What the validator compares the alt against. */
export type AltTextContext = {
  /** AT-3: `alt="Indigo Fields No. 7"` tells a blind buyer nothing the `<h1>` didn't. */
  readonly productTitle: string;
  /**
   * The original upload filename, when known. `Media.originalFilename` is nullable (35a §2.4e):
   * every seeded and pre-existing row has none. A MISSING filename SKIPS the `EQUALS_FILENAME`
   * check against it — it never FAILS on an absent filename, or 35c's publish gate (which
   * re-validates every Media row) would refuse to publish every seeded Product. Present ⇒ enforced.
   */
  readonly originalFilename?: string | null;
  /** AT-4: the Cloudinary public id is a weak signal pretending to be a description. */
  readonly cloudinaryPublicId?: string | null;
};

/** ADM-095's floor — the domain agrees with the DB CHECK, it does not invent a second number. */
const MIN_ALT_LENGTH = 15;

/** G-2's closed refusal list, verbatim (PRD §16.6.3). */
const PLACEHOLDER_WORDS: readonly string[] = [
  'image',
  'photo',
  'product',
  'picture',
  'img',
  'untitled',
  'n/a',
  '-',
];

/** AT-2: the assistive tech has already announced "graphic". */
const PLACEHOLDER_PREFIXES: readonly string[] = ['image of', 'photo of', 'picture of'];

/** Trim + lowercase — the comparison used for placeholder words, prefixes and filenames. */
function normalise(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Title comparison is case-, accent- AND whitespace-insensitive (phase 35b §2.1): strip
 * diacritics, collapse internal whitespace, lowercase. `Café  MOTIF` matches `cafe motif`.
 */
function foldForTitle(value: string): string {
  const decomposed = value.normalize('NFD');
  let stripped = '';
  for (const ch of decomposed) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x300 && code <= 0x36f) continue; // drop combining diacritical marks
    stripped += ch;
  }
  return stripped.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Every form a filename-ish string can take in an alt: whole, last path segment, ± extension. */
function filenameForms(value: string | null | undefined): string[] {
  if (value === null || value === undefined) return [];
  const whole = normalise(value);
  if (whole.length === 0) return [];
  const forms = new Set<string>([whole]);
  const lastSegment = whole.split('/').at(-1);
  if (lastSegment !== undefined && lastSegment.length > 0) forms.add(lastSegment);
  for (const form of [...forms]) {
    const withoutExtension = form.replace(/\.[a-z0-9]+$/, '');
    if (withoutExtension.length > 0) forms.add(withoutExtension);
  }
  return [...forms];
}

/**
 * The G-2 guard. `null` === valid. Checks run most-specific first so the refusal names the real
 * problem: every placeholder word — and many filenames — is also under 15 characters, and
 * "too short" would be a true but useless answer for `alt="untitled"` or `alt="img_4021"`.
 */
export function validateAltText(altText: string, context: AltTextContext): AltTextRejection | null {
  const alt = normalise(altText);

  if (alt.length === 0) return 'EMPTY';
  if (PLACEHOLDER_WORDS.includes(alt)) return 'PLACEHOLDER_WORD';
  if (PLACEHOLDER_PREFIXES.some((prefix) => alt.startsWith(prefix))) return 'PLACEHOLDER_PREFIX';
  if (foldForTitle(altText) === foldForTitle(context.productTitle)) return 'EQUALS_TITLE';

  // A missing filename contributes no forms — it can never MATCH, so it can never FAIL. The
  // cloudinaryPublicId is a separate signal that still fires when the filename is absent.
  const names = [
    ...filenameForms(context.cloudinaryPublicId),
    ...filenameForms(context.originalFilename),
  ];
  if (names.includes(alt)) return 'EQUALS_FILENAME';

  if (altText.trim().length < MIN_ALT_LENGTH) return 'TOO_SHORT';

  return null;
}

/** The pure predicate form (§16.6.3 G-2) for callers that only need yes/no. */
export function isAltTextValid(altText: string, context: AltTextContext): boolean {
  return validateAltText(altText, context) === null;
}
