import {
  PROFILE_KEY_BY_NAME,
  PROFILE_KEY_NAMES,
  goLiveSummary,
  normaliseInstagramHandle,
  type ProfileKey,
} from '@repo/core/settings';
import { describe, expect, it } from 'vitest';

/**
 * Phase 34f §3 — the identity registry, the single source of truth for the form, the action's
 * validation and these tests. Pure: no DB, no network. Each key accepts a realistic value and
 * rejects the obvious bad one; the two normalising keys normalise rather than reject.
 */

function parse(key: ProfileKey, value: unknown) {
  return PROFILE_KEY_BY_NAME[key].schema.safeParse(value);
}

describe('the registry shape', () => {
  it('declares EXACTLY the fourteen keys (34f identity + 34g brand/business), each labelled and grouped', () => {
    expect(PROFILE_KEY_NAMES).toHaveLength(14);
    for (const key of PROFILE_KEY_NAMES) {
      const def = PROFILE_KEY_BY_NAME[key];
      expect(def.label.length).toBeGreaterThan(0);
      expect(def.help.length).toBeGreaterThan(0);
      expect(typeof def.requiredForGoLive).toBe('boolean');
      expect(['Brand', 'Business', 'Identity']).toContain(def.group);
    }
  });

  it('groups brandName/brandTagline under Brand and the legal keys under Business (34g §2.3)', () => {
    expect(PROFILE_KEY_BY_NAME.brandName.group).toBe('Brand');
    expect(PROFILE_KEY_BY_NAME.brandTagline.group).toBe('Brand');
    expect(PROFILE_KEY_BY_NAME.legalEntityName.group).toBe('Business');
    expect(PROFILE_KEY_BY_NAME.businessAddress.group).toBe('Business');
    expect(PROFILE_KEY_BY_NAME.taxId.group).toBe('Business');
  });

  it('marks the eight required-for-go-live keys and no others (34f five + 34g brand/legal/address)', () => {
    const required = PROFILE_KEY_NAMES.filter((key) => PROFILE_KEY_BY_NAME[key].requiredForGoLive);
    expect([...required].sort()).toStrictEqual(
      [
        'artisanName',
        'artisanOneLine',
        'brandName',
        'businessAddress',
        'legalEntityName',
        'studioEmail',
        'studioPostalAddress',
        'studioTown',
      ].sort(),
    );
  });
});

describe('brandName (34g — the wordmark, every page title, every JSON-LD name, the enquiry emails)', () => {
  it('accepts a real shop name and trims it', () => {
    expect(parse('brandName', '  Loom & Ochre  ')).toMatchObject({
      success: true,
      data: 'Loom & Ochre',
    });
  });
  it('rejects an empty string and a 61-character string (1..60)', () => {
    expect(parse('brandName', '').success).toBe(false);
    expect(parse('brandName', 'x'.repeat(61)).success).toBe(false);
    expect(parse('brandName', 'x'.repeat(60)).success).toBe(true);
  });
});

describe('brandTagline (34g — optional, <=120)', () => {
  it('accepts a realistic tagline and clears to null on empty', () => {
    expect(parse('brandTagline', 'Folk painting, made one at a time')).toMatchObject({
      success: true,
      data: 'Folk painting, made one at a time',
    });
    expect(parse('brandTagline', '')).toMatchObject({ success: true, data: null });
  });
  it('rejects a 121-character tagline', () => {
    expect(parse('brandTagline', 'x'.repeat(121)).success).toBe(false);
    expect(parse('brandTagline', 'x'.repeat(120)).success).toBe(true);
  });
});

describe('legalEntityName (34g — legally binding, optional but required for go-live)', () => {
  it('accepts a registered name and clears to null on empty', () => {
    expect(parse('legalEntityName', 'Loom & Ochre Studio (sole proprietorship)')).toMatchObject({
      success: true,
      data: 'Loom & Ochre Studio (sole proprietorship)',
    });
    expect(parse('legalEntityName', '')).toMatchObject({ success: true, data: null });
  });
  it('rejects a 161-character name (1..160)', () => {
    expect(parse('legalEntityName', 'x'.repeat(161)).success).toBe(false);
    expect(parse('legalEntityName', 'x'.repeat(160)).success).toBe(true);
  });
});

describe('businessAddress (34g — multiline, stored verbatim)', () => {
  it('preserves internal newlines exactly (a multi-line address round-trips verbatim)', () => {
    const address = 'Loom & Ochre Studio\nHouse 12, Dharamkot Road\nKangra, Himachal Pradesh 176219\nIndia';
    expect(parse('businessAddress', address)).toMatchObject({ success: true, data: address });
  });
  it('trims only the outer whitespace, keeping the inner lines', () => {
    expect(parse('businessAddress', '\n  Line one\nLine two  \n')).toMatchObject({
      success: true,
      data: 'Line one\nLine two',
    });
  });
  it('clears to null on empty and rejects over 500 characters', () => {
    expect(parse('businessAddress', '   ')).toMatchObject({ success: true, data: null });
    expect(parse('businessAddress', 'x'.repeat(501)).success).toBe(false);
  });
});

describe('taxId (34g — optional GSTIN / tax registration, <=32)', () => {
  it('accepts a syntactically-shaped GSTIN and clears to null on empty', () => {
    expect(parse('taxId', '02ABCDE1234F1Z5')).toMatchObject({ success: true, data: '02ABCDE1234F1Z5' });
    expect(parse('taxId', '')).toMatchObject({ success: true, data: null });
  });
  it('rejects a value over 32 characters', () => {
    expect(parse('taxId', 'x'.repeat(33)).success).toBe(false);
  });
});

describe('artisanName', () => {
  it('accepts a real name and trims it', () => {
    expect(parse('artisanName', '  Preeti  ')).toMatchObject({ success: true, data: 'Preeti' });
  });
  it('rejects an empty string and an 81-character string', () => {
    expect(parse('artisanName', '').success).toBe(false);
    expect(parse('artisanName', 'x'.repeat(81)).success).toBe(false);
    expect(parse('artisanName', 'x'.repeat(80)).success).toBe(true);
  });
});

describe('studioEmail (D2 — enquiries are sent here)', () => {
  it('accepts a real email', () => {
    expect(parse('studioEmail', 'hello@studio.example').success).toBe(true);
  });
  it('rejects not-an-email — never coerces', () => {
    expect(parse('studioEmail', 'not-an-email').success).toBe(false);
    expect(parse('studioEmail', 'a@').success).toBe(false);
    expect(parse('studioEmail', '').success).toBe(false);
  });
});

describe('whatsappNumber (stored E.164 only)', () => {
  it('accepts a full E.164 number', () => {
    expect(parse('whatsappNumber', '+919876543210')).toMatchObject({
      success: true,
      data: '+919876543210',
    });
  });
  it('rejects a number without the + and a wa.me URL', () => {
    expect(parse('whatsappNumber', '9876543210').success).toBe(false);
    expect(parse('whatsappNumber', 'https://wa.me/919876543210').success).toBe(false);
    expect(parse('whatsappNumber', 'wa.me/919876543210').success).toBe(false);
    expect(parse('whatsappNumber', '+91 98765 43210').success).toBe(false);
  });
  it('treats an empty value as cleared (null)', () => {
    expect(parse('whatsappNumber', '')).toMatchObject({ success: true, data: null });
  });
});

describe('instagramHandle (normalised, not rejected)', () => {
  it('normalises a leading @ to a bare handle', () => {
    expect(parse('instagramHandle', '@loomandochre')).toMatchObject({
      success: true,
      data: 'loomandochre',
    });
  });
  it('normalises a full profile URL to a bare handle', () => {
    expect(parse('instagramHandle', 'https://www.instagram.com/loomandochre/')).toMatchObject({
      success: true,
      data: 'loomandochre',
    });
  });
  it('the normaliser is exported and idempotent', () => {
    expect(normaliseInstagramHandle('@x')).toBe('x');
    expect(normaliseInstagramHandle('')).toBeNull();
  });
});

describe('artisanYearsPractising', () => {
  it('accepts a plausible count as a string or a number', () => {
    expect(parse('artisanYearsPractising', '14')).toMatchObject({ success: true, data: 14 });
    expect(parse('artisanYearsPractising', 14)).toMatchObject({ success: true, data: 14 });
  });
  it('clears to null on empty, and rejects 0, 81 and non-numbers', () => {
    expect(parse('artisanYearsPractising', '')).toMatchObject({ success: true, data: null });
    expect(parse('artisanYearsPractising', 0).success).toBe(false);
    expect(parse('artisanYearsPractising', 81).success).toBe(false);
    expect(parse('artisanYearsPractising', 'abc').success).toBe(false);
  });
});

describe('artisanPortraitMediaId', () => {
  it('accepts a uuid and clears to null on empty', () => {
    expect(parse('artisanPortraitMediaId', '11111111-1111-4111-8111-111111111111').success).toBe(
      true,
    );
    expect(parse('artisanPortraitMediaId', '')).toMatchObject({ success: true, data: null });
    expect(parse('artisanPortraitMediaId', 'not-a-uuid').success).toBe(false);
  });
});

describe('studioPostalAddress (structured — matches the storefront storage)', () => {
  it('accepts a partial address and drops the empty parts to null', () => {
    const result = parse('studioPostalAddress', {
      addressLocality: 'Kangra Valley',
      addressRegion: 'Himachal Pradesh',
      addressCountry: 'India',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toMatchObject({
        streetAddress: null,
        addressLocality: 'Kangra Valley',
        addressRegion: 'Himachal Pradesh',
        postalCode: null,
        addressCountry: 'India',
      });
    }
  });
  it('an entirely empty address stores as null (the surface then omits it)', () => {
    expect(parse('studioPostalAddress', { addressLocality: '  ' })).toMatchObject({
      success: true,
      data: null,
    });
  });
});

describe('goLiveSummary', () => {
  it('counts the eight required details still missing and reads honestly (34g added brand/legal/address)', () => {
    const summary = goLiveSummary({
      brandName: 'Loom & Ochre',
      legalEntityName: 'Loom & Ochre Studio',
      businessAddress: 'Kangra, Himachal Pradesh',
      artisanName: 'Preeti',
      studioTown: 'Kangra',
      artisanOneLine: 'I paint.',
      studioEmail: '',
      studioPostalAddress: null,
    });
    expect(summary.requiredTotal).toBe(8);
    expect(summary.missing).toContain('studioEmail');
    expect(summary.missing).toContain('studioPostalAddress');
    expect(summary.ready).toBe(false);
    expect(summary.sentence).toContain('before the site can go live');
  });

  it('counts a missing brandName / legalEntityName / businessAddress as go-live blockers', () => {
    const summary = goLiveSummary({
      artisanName: 'Preeti',
      studioTown: 'Kangra',
      artisanOneLine: 'I paint.',
      studioEmail: 'hello@studio.example',
      studioPostalAddress: { addressLocality: 'Kangra' },
      // brandName / legalEntityName / businessAddress all absent
    });
    expect(summary.ready).toBe(false);
    expect(summary.missing).toContain('brandName');
    expect(summary.missing).toContain('legalEntityName');
    expect(summary.missing).toContain('businessAddress');
  });

  it('reports ready when every required detail is present', () => {
    const summary = goLiveSummary({
      brandName: 'Loom & Ochre',
      legalEntityName: 'Loom & Ochre Studio',
      businessAddress: 'Kangra, Himachal Pradesh',
      artisanName: 'Preeti',
      studioTown: 'Kangra',
      artisanOneLine: 'I paint.',
      studioEmail: 'hello@studio.example',
      studioPostalAddress: { addressLocality: 'Kangra' },
    });
    expect(summary.ready).toBe(true);
    expect(summary.missing).toHaveLength(0);
  });
});
