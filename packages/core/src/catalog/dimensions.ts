import type { DimensionsMm } from './types';

/**
 * core/catalog/dimensions — the pure unit-conversion module (phase 10B §2.1; PRD §7.13;
 * §3.1.3 FR-PDP-007 "Dimensions and scale"). Framework-free: every function here is a
 * total, deterministic string formatter or classifier over millimetres and grams — the
 * canonical stored units (canon §8.2 #2). Nothing here is money; floats are the correct
 * arithmetic for physical measurements.
 *
 * §7.13.2 rounding, verbatim: cm → 1 decimal place; inches → the NEAREST ⅛ INCH, printed
 * as a fraction ("35½ in"), because that is how a person with a tape measure thinks —
 * never "35.43307 in". No output of the inch or weight formatters ever contains a ".".
 */

/** The unit toggle's closed pair (§7.13.2). */
export type Unit = 'cm' | 'in';

/** Canon §4.2's closed size-class slugs — the same five values as the derived Tag. */
export type SizeClass = 'mini' | 'small' | 'medium' | 'large' | 'statement';

const MM_PER_INCH = 25.4;
const GRAMS_PER_OUNCE = 28.349523125;
const OUNCES_PER_POUND = 16;

/** U+00D7 MULTIPLICATION SIGN — `90 × 120 × 4 cm`, never the letter "x" (§7.13.3). */
export const DIMENSION_SEPARATOR = ' × ';

/** Eighths 0–7 as vulgar-fraction glyphs; index 0 is the exact whole. */
const EIGHTH_GLYPHS = [
  '',
  '⅛', // 1/8
  '¼', // 1/4
  '⅜', // 3/8
  '½', // 1/2
  '⅝', // 5/8
  '¾', // 3/4
  '⅞', // 7/8
] as const;

/**
 * §7.13.2: cm at 1 decimal place — `35.4`; a whole number never drags a trailing `.0`.
 * 1 dp of a centimetre is a whole millimetre, so round in mm and divide once — `String`
 * prints a 1-dp value exactly, without any of the float formatters core/catalog bans.
 */
export function mmToCm(mm: number): string {
  return String(Math.round(mm) / 10);
}

/**
 * §7.13.2: the nearest ⅛ inch as a vulgar fraction — `35⅜`, `47¼`, `1½`.
 * The output NEVER contains a decimal point; a measurement that lands on a whole inch
 * prints bare (`36`), and one under an inch prints the bare fraction (`⅛`).
 */
export function mmToInchFraction(mm: number): string {
  const eighths = Math.round((mm / MM_PER_INCH) * 8);
  const whole = Math.floor(eighths / 8);
  const remainder = eighths % 8;
  const glyph = EIGHTH_GLYPHS[remainder] ?? '';
  if (whole === 0 && glyph === '') return '0';
  if (whole === 0) return glyph;
  return `${String(whole)}${glyph}`;
}

/**
 * §7.13.4's imperial weight — `5 lb 5 oz`, rounded to the nearest ounce, with zero parts
 * omitted (`13 oz`, `2 lb`). Shown ONLY while the toggle is on `in`.
 */
export function gramsToLbOz(grams: number): string {
  const totalOunces = Math.round(grams / GRAMS_PER_OUNCE);
  if (totalOunces <= 0) return '0 oz';
  const pounds = Math.floor(totalOunces / OUNCES_PER_POUND);
  const ounces = totalOunces % OUNCES_PER_POUND;
  if (pounds === 0) return `${String(ounces)} oz`;
  if (ounces === 0) return `${String(pounds)} lb`;
  return `${String(pounds)} lb ${String(ounces)} oz`;
}

/** §7.13.4's metric weight — `180 g` under a kilogram, `2.4 kg` at 1 dp above it. */
export function formatWeightMetric(grams: number): string {
  if (grams < 1000) return `${String(grams)} g`;
  return `${String(Math.round(grams / 100) / 10)} kg`;
}

/** The §7.13.4 weight VALUE for one unit mode: metric always; lb/oz only under `in`. */
export function formatWeight(grams: number, unit: Unit): string {
  const metric = formatWeightMetric(grams);
  return unit === 'in' ? `${metric} (${gramsToLbOz(grams)})` : metric;
}

/**
 * Canon §4.2's size-class bands over the LONGEST side, verbatim — boundaries inclusive at
 * the lower edge (200 mm is `small`, 400 `medium`, 800 `large`); 1,200 mm is the top of
 * `large` and `statement` begins strictly above it.
 */
export function sizeClassFor(longestSideMm: number): SizeClass {
  if (longestSideMm < 200) return 'mini';
  if (longestSideMm < 400) return 'small';
  if (longestSideMm < 800) return 'medium';
  if (longestSideMm <= 1200) return 'large';
  return 'statement';
}

/** Canon §4.2's table labels, verbatim (EN DASH ranges, U+2013). */
export const SIZE_CLASS_LABELS: Readonly<Record<SizeClass, string>> = {
  mini: 'Mini (<20 cm)',
  small: 'Small (20–40 cm)',
  medium: 'Medium (40–80 cm)',
  large: 'Large (80–120 cm)',
  statement: 'Statement (>120 cm)',
};

/** The same bands in inches (20/40/80/120 cm ≈ 8/16/31/47 in), for the inch side of the toggle. */
export const SIZE_CLASS_LABELS_IN: Readonly<Record<SizeClass, string>> = {
  mini: 'Mini (<8 in)',
  small: 'Small (8–16 in)',
  medium: 'Medium (16–31 in)',
  large: 'Large (31–47 in)',
  statement: 'Statement (>47 in)',
};

/** §7.13.3: the longest side is what decides whether it fits. */
export function longestSideOf(dims: DimensionsMm): number {
  return Math.max(dims.w, dims.h, dims.d);
}

/**
 * The §2.3 honesty gate: `dimensionsMmJson` null, malformed or zero ⇒ NO diagram and NO
 * table — never a zero-size box, never a "—" (phase 10B AC 7). The column is NOT NULL at
 * the DB, but a jsonb `null` (or a hand-broken row) is representable, and a read
 * repository trusts its database — so the presentation layer verifies the shape once,
 * here. Width and height must be positive finite numbers; depth may be 0 but not
 * negative.
 */
export function parseDimensionsMm(value: unknown): DimensionsMm | null {
  if (value === null || typeof value !== 'object') return null;
  const { w, h, d } = value as Record<string, unknown>;
  if (typeof w !== 'number' || typeof h !== 'number' || typeof d !== 'number') return null;
  if (!Number.isFinite(w) || !Number.isFinite(h) || !Number.isFinite(d)) return null;
  if (w <= 0 || h <= 0 || d < 0) return null;
  return { w, h, d };
}

/** §7.13.3: depth is omitted from the W × H × D row when under 5 mm. */
export const DEPTH_TRIVIAL_UNDER_MM = 5;

/**
 * The W × H × D value for one unit mode — `90 × 120 × 4 cm` / `35⅜ × 47¼ in`,
 * depth omitted when < 5 mm (§7.13.3 row 1).
 */
export function formatDimensions(dims: DimensionsMm, unit: Unit): string {
  const sides = dims.d >= DEPTH_TRIVIAL_UNDER_MM ? [dims.w, dims.h, dims.d] : [dims.w, dims.h];
  const convert = unit === 'cm' ? mmToCm : mmToInchFraction;
  return `${sides.map(convert).join(DIMENSION_SEPARATOR)} ${unit}`;
}

/** One length with its unit — the Longest-side row's value (`120 cm` / `47¼ in`). */
export function formatLength(mm: number, unit: Unit): string {
  return unit === 'cm' ? `${mmToCm(mm)} cm` : `${mmToInchFraction(mm)} in`;
}

/**
 * §7.13.3's Framed-dimensions row renders only when the RESOLVED variant is a `frame`
 * variant — detected from the closed §7.7.2 axis, never from the slug or title. A frame
 * value of "Unframed" is the unframed option of a frame axis, not a frame.
 */
export function isFrameVariant(optionValuesJson: unknown): boolean {
  if (optionValuesJson === null || typeof optionValuesJson !== 'object') return false;
  const frame = (optionValuesJson as Record<string, unknown>)['frame'];
  return typeof frame === 'string' && frame !== '' && frame.toLowerCase() !== 'unframed';
}

/**
 * §7.13.2's default, resolved in phase 10B's exact order and no other: (1) a valid `units`
 * cookie wins; else (2) `in` when the edge geo country is US or GB; else (3) `cm`
 * (India-first, D1). There is no destination resolution in this repo until phase 21 —
 * this rule is the whole rule.
 */
export function resolveUnits(
  cookieValue: string | null | undefined,
  geoCountry: string | null | undefined,
  fallback: Unit = 'cm',
): Unit {
  if (cookieValue === 'cm' || cookieValue === 'in') return cookieValue;
  const country = geoCountry?.trim().toUpperCase() ?? '';
  if (country === 'US' || country === 'GB') return 'in';
  if (country === 'IN') return 'cm';
  return fallback;
}
