import {
  formatDimensions,
  formatLength,
  formatWeight,
  formatWeightMetric,
  gramsToLbOz,
  isFrameVariant,
  longestSideOf,
  mmToCm,
  mmToInchFraction,
  parseDimensionsMm,
  resolveUnits,
  SIZE_CLASS_LABELS,
  sizeClassFor,
} from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 10B §2.1 / AC 1 — the pure unit-conversion module. The size-class bands are canon
 * §4.2 VERBATIM, lower edge inclusive; inches round to the NEAREST ⅛ and never print a
 * decimal point (§7.13.2).
 *
 * [FLAG — Lead PM] The phase file's §6 pins `35½ in` for 900 mm, but 900 mm is
 * 35.433 in and the NEAREST eighth is 35⅜ (|35.433 − 35.375| = 0.058 <
 * |35.433 − 35.5| = 0.067). The mechanism both the PRD (§7.13.2) and the phase file's own
 * §2.1 specify — nearest ⅛ — wins over the hand-computed example, so this suite pins the
 * arithmetically-correct `35⅜`. Flagged in the 10B report.
 */

describe('sizeClassFor — canon §4.2 bands at every boundary, lower edge inclusive (AC 1)', () => {
  it('given 199 mm, when classified, then mini', () => {
    expect(sizeClassFor(199)).toBe('mini');
  });

  it('given 200 mm (the lower edge), when classified, then small — not mini', () => {
    expect(sizeClassFor(200)).toBe('small');
  });

  it('given 399 mm, when classified, then small', () => {
    expect(sizeClassFor(399)).toBe('small');
  });

  it('given 400 mm (the lower edge), when classified, then medium — not small', () => {
    expect(sizeClassFor(400)).toBe('medium');
  });

  it('given 799 mm, when classified, then medium', () => {
    expect(sizeClassFor(799)).toBe('medium');
  });

  it('given 800 mm (the lower edge), when classified, then large — not medium', () => {
    expect(sizeClassFor(800)).toBe('large');
  });

  it('given 1200 mm (the top of large), when classified, then large — not statement', () => {
    expect(sizeClassFor(1200)).toBe('large');
  });

  it('given 1201 mm, when classified, then statement', () => {
    expect(sizeClassFor(1201)).toBe('statement');
  });

  it('given the canon table labels, then they read verbatim with en-dash ranges', () => {
    expect(SIZE_CLASS_LABELS.mini).toBe('Mini (<20 cm)');
    expect(SIZE_CLASS_LABELS.small).toBe('Small (20–40 cm)');
    expect(SIZE_CLASS_LABELS.medium).toBe('Medium (40–80 cm)');
    expect(SIZE_CLASS_LABELS.large).toBe('Large (80–120 cm)');
    expect(SIZE_CLASS_LABELS.statement).toBe('Statement (>120 cm)');
  });
});

describe('mmToCm — 1 decimal place, no trailing .0 (§7.13.2)', () => {
  it('given 354 mm, when converted, then 35.4', () => {
    expect(mmToCm(354)).toBe('35.4');
  });

  it('given 900 mm (a whole number of cm), when converted, then 90 — never 90.0', () => {
    expect(mmToCm(900)).toBe('90');
  });

  it('given 4 mm, when converted, then 0.4', () => {
    expect(mmToCm(4)).toBe('0.4');
  });

  it('given 25 mm, when converted, then 2.5', () => {
    expect(mmToCm(25)).toBe('2.5');
  });
});

describe('mmToInchFraction — nearest ⅛, printed as a fraction, never a decimal (§7.13.2)', () => {
  it('given 900 mm (35.433 in), when rounded to the nearest eighth, then 35⅜ [FLAG: the phase file example says 35½ — see header]', () => {
    expect(mmToInchFraction(900)).toBe('35⅜');
  });

  it('given 1200 mm (47.244 in), when converted, then 47¼ — the PRD example agrees', () => {
    expect(mmToInchFraction(1200)).toBe('47¼');
  });

  it('given 25.4 mm (exactly one inch), when converted, then a bare 1 with no fraction', () => {
    expect(mmToInchFraction(25.4)).toBe('1');
  });

  it('given 3 mm (under an eighth of an inch rounds up), when converted, then the bare ⅛', () => {
    expect(mmToInchFraction(3)).toBe('⅛');
  });

  it('given 1 mm (rounds to zero eighths), when converted, then 0 — never 0.04', () => {
    expect(mmToInchFraction(1)).toBe('0');
  });

  it('given a sweep of measurements, then NO output ever contains a decimal point', () => {
    for (let mm = 1; mm <= 2500; mm += 7) {
      expect(mmToInchFraction(mm)).not.toContain('.');
    }
  });

  it('given every eighth in an inch, then each vulgar-fraction glyph prints', () => {
    // 0/8 … 7/8 above 2 inches: 2, 2⅛, 2¼, 2⅜, 2½, 2⅝, 2¾, 2⅞ (25.4 mm × the fraction).
    const eighthsOfAnInch = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => 25.4 * 2 + (25.4 * n) / 8);
    expect(eighthsOfAnInch.map(mmToInchFraction)).toEqual([
      '2',
      '2⅛',
      '2¼',
      '2⅜',
      '2½',
      '2⅝',
      '2¾',
      '2⅞',
    ]);
  });
});

describe('gramsToLbOz — §7.13.4, shown only under the in toggle', () => {
  it('given 2400 g (the PRD example), when converted, then 5 lb 5 oz', () => {
    expect(gramsToLbOz(2400)).toBe('5 lb 5 oz');
  });

  it('given 180 g (under a pound), when converted, then 6 oz with no lb part', () => {
    expect(gramsToLbOz(180)).toBe('6 oz');
  });

  it('given 453 g (rounds to exactly a pound), when converted, then 1 lb with no oz part', () => {
    expect(gramsToLbOz(453)).toBe('1 lb');
  });

  it('given 0 g, when converted, then 0 oz — never blank', () => {
    expect(gramsToLbOz(0)).toBe('0 oz');
  });

  it('given a sweep of weights, then NO output ever contains a decimal point', () => {
    for (let g = 1; g <= 5000; g += 13) {
      expect(gramsToLbOz(g)).not.toContain('.');
    }
  });
});

describe('formatWeightMetric / formatWeight — the §7.13.4 weight line value', () => {
  it('given 180 g, when formatted, then 180 g', () => {
    expect(formatWeightMetric(180)).toBe('180 g');
  });

  it('given 2400 g, when formatted, then 2.4 kg', () => {
    expect(formatWeightMetric(2400)).toBe('2.4 kg');
  });

  it('given 1000 g, when formatted, then 1 kg — never 1.0 kg', () => {
    expect(formatWeightMetric(1000)).toBe('1 kg');
  });

  it('given the cm toggle, when the weight renders, then metric only — no lb/oz', () => {
    expect(formatWeight(2400, 'cm')).toBe('2.4 kg');
  });

  it('given the in toggle, when the weight renders, then the lb/oz conversion appears', () => {
    expect(formatWeight(2400, 'in')).toBe('2.4 kg (5 lb 5 oz)');
  });
});

describe('formatDimensions / formatLength — the §7.13.3 row values', () => {
  it('given 900 × 1200 × 40 mm in cm, when formatted, then 90 × 120 × 4 cm', () => {
    expect(formatDimensions({ w: 900, h: 1200, d: 40 }, 'cm')).toBe('90 × 120 × 4 cm');
  });

  it('given 900 × 1200 × 40 mm in inches, when formatted, then fractions with one unit at the end', () => {
    expect(formatDimensions({ w: 900, h: 1200, d: 40 }, 'in')).toBe('35⅜ × 47¼ × 1⅝ in');
  });

  it('given a depth under 5 mm, when formatted, then the depth is omitted in BOTH units', () => {
    expect(formatDimensions({ w: 300, h: 400, d: 4 }, 'cm')).toBe('30 × 40 cm');
    expect(formatDimensions({ w: 300, h: 400, d: 4 }, 'in')).toBe('11¾ × 15¾ in');
  });

  it('given a depth of exactly 5 mm, when formatted, then the depth renders (the omission is < 5)', () => {
    expect(formatDimensions({ w: 300, h: 400, d: 5 }, 'cm')).toBe('30 × 40 × 0.5 cm');
  });

  it('given the longest side, when formatted, then 120 cm / 47¼ in', () => {
    expect(longestSideOf({ w: 900, h: 1200, d: 40 })).toBe(1200);
    expect(formatLength(1200, 'cm')).toBe('120 cm');
    expect(formatLength(1200, 'in')).toBe('47¼ in');
  });
});

describe('parseDimensionsMm — the AC 7 honesty gate: null or zero means NO table, NO diagram', () => {
  it('given a valid {w, h, d}, when parsed, then it passes through', () => {
    expect(parseDimensionsMm({ w: 300, h: 400, d: 2 })).toEqual({ w: 300, h: 400, d: 2 });
  });

  it('given a zero depth, when parsed, then it is still valid — flat sheets exist', () => {
    expect(parseDimensionsMm({ w: 300, h: 400, d: 0 })).toEqual({ w: 300, h: 400, d: 0 });
  });

  it('given null (a jsonb null slips the NOT NULL column), when parsed, then null', () => {
    expect(parseDimensionsMm(null)).toBeNull();
  });

  it('given a zero width or height, when parsed, then null — a zero-size drawing is a lie', () => {
    expect(parseDimensionsMm({ w: 0, h: 400, d: 2 })).toBeNull();
    expect(parseDimensionsMm({ w: 300, h: 0, d: 2 })).toBeNull();
  });

  it('given malformed shapes, when parsed, then null — never a throw on a render path', () => {
    expect(parseDimensionsMm('300x400')).toBeNull();
    expect(parseDimensionsMm({ w: '300', h: 400, d: 2 })).toBeNull();
    expect(parseDimensionsMm({ w: 300, h: 400 })).toBeNull();
    expect(parseDimensionsMm({ w: Number.NaN, h: 400, d: 2 })).toBeNull();
    expect(parseDimensionsMm({ w: 300, h: 400, d: -1 })).toBeNull();
    expect(parseDimensionsMm(undefined)).toBeNull();
  });
});

describe('resolveUnits — the §2.2 default order: cookie > US/GB geo header > cm', () => {
  it('given a valid cookie, when resolved, then the cookie wins over any geo header', () => {
    expect(resolveUnits('in', 'IN')).toBe('in');
    expect(resolveUnits('cm', 'US')).toBe('cm');
  });

  it('given no cookie and a US or GB geo header, when resolved, then in', () => {
    expect(resolveUnits(null, 'US')).toBe('in');
    expect(resolveUnits(undefined, 'GB')).toBe('in');
    expect(resolveUnits(null, 'us')).toBe('in'); // header case is not ours to trust
  });

  it('given no cookie and any other (or no) geo header, when resolved, then cm — India-first (D1)', () => {
    expect(resolveUnits(null, 'IN')).toBe('cm');
    expect(resolveUnits(null, 'DE')).toBe('cm');
    expect(resolveUnits(null, null)).toBe('cm');
    expect(resolveUnits(null, '')).toBe('cm');
  });

  it('given a junk cookie value, when resolved, then it is ignored and the rule continues', () => {
    expect(resolveUnits('yards', 'US')).toBe('in');
    expect(resolveUnits('yards', 'IN')).toBe('cm');
  });
});

describe('isFrameVariant — §7.13.3: the framed row renders only on a frame variant', () => {
  it('given a frame axis value, when checked, then true', () => {
    expect(isFrameVariant({ size: '30 x 40 cm', frame: 'Oak frame' })).toBe(true);
  });

  it('given the Unframed option of a frame axis, when checked, then false — unframed is not a frame', () => {
    expect(isFrameVariant({ size: '30 x 40 cm', frame: 'Unframed' })).toBe(false);
  });

  it('given no frame axis at all, when checked, then false', () => {
    expect(isFrameVariant({ size: '56 x 76 cm' })).toBe(false);
    expect(isFrameVariant(null)).toBe(false);
    expect(isFrameVariant(undefined)).toBe(false);
  });
});
