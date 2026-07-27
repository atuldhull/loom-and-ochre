import {
  clampIntroWords,
  COLLECTION_CLOSED_LINE,
  collectionMadeBetweenLine,
  collectionMetaStrip,
  collectionOpensLine,
  money,
} from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 13a — the collection page's computed sentences (PRD §5.1.6 §§2–3, §6.7.1).
 * Words, never a countdown (NN-01/NN-02); every number true (DM-10); IST named.
 */

const DOT = '·';

describe('collectionMetaStrip (§5.1.6 §3)', () => {
  it('given members, availability and a from-price, then the three clauses join on U+00B7', () => {
    const strip = collectionMetaStrip({
      memberCount: 14,
      availableCount: 9,
      fromPrice: money(180000n, 'INR'),
    });
    expect(strip).toBe(`14 pieces ${DOT} 9 still available ${DOT} from ₹1,800`);
  });

  it('given zero available, then the line reads "all sold" — never "0 still available"', () => {
    const strip = collectionMetaStrip({ memberCount: 5, availableCount: 0, fromPrice: null });
    expect(strip).toBe(`5 pieces ${DOT} all sold`);
    expect(strip).not.toContain('0 still available');
  });

  it('given a null fromPrice, then the price clause is omitted, never zeroed', () => {
    const strip = collectionMetaStrip({ memberCount: 3, availableCount: 3, fromPrice: null });
    expect(strip).toBe(`3 pieces ${DOT} 3 still available`);
    expect(strip).not.toContain('from');
  });

  it('given one member, then the singular reads "1 piece"', () => {
    expect(collectionMetaStrip({ memberCount: 1, availableCount: 1, fromPrice: null })).toBe(
      `1 piece ${DOT} 1 still available`,
    );
  });

  it('given a lakh-scale from-price, then INR lakh grouping renders (core/money, DM-01)', () => {
    const strip = collectionMetaStrip({
      memberCount: 2,
      availableCount: 2,
      fromPrice: money(12000000n, 'INR'),
    });
    expect(strip).toContain('from ₹1,20,000');
  });
});

describe('collectionMadeBetweenLine (§5.1.6 §2 — the dated line, in words, IST)', () => {
  it('given both ends in one year, then the year is named once', () => {
    // 1 Oct 2026 and 15 Dec 2026, IST.
    const line = collectionMadeBetweenLine(
      new Date('2026-10-01T00:00:00+05:30'),
      new Date('2026-12-15T00:00:00+05:30'),
    );
    expect(line).toBe('Made between October and December 2026.');
  });

  it('given ends in different years, then both years are named', () => {
    const line = collectionMadeBetweenLine(
      new Date('2026-11-01T00:00:00+05:30'),
      new Date('2027-02-01T00:00:00+05:30'),
    );
    expect(line).toBe('Made between November 2026 and February 2027.');
  });

  it('reads the month in Asia/Kolkata, not UTC (a UTC-evening date is the next IST day)', () => {
    // 30 Sep 2026 20:00 UTC = 1 Oct 2026 01:30 IST.
    const line = collectionMadeBetweenLine(
      new Date('2026-09-30T20:00:00Z'),
      new Date('2026-12-15T00:00:00+05:30'),
    );
    expect(line).toBe('Made between October and December 2026.');
  });

  it('never contains a countdown token (NN-01/NN-02)', () => {
    const line = collectionMadeBetweenLine(new Date(), new Date());
    expect(line).not.toMatch(/countdown|days left|hurry|ends in|[0-9]+:[0-9]{2}:[0-9]{2}/i);
  });
});

describe('collectionOpensLine (§2.4 — the pre-open sentence, timezone named)', () => {
  const now = new Date('2026-07-18T12:00:00+05:30');

  it('renders the phase file’s exact shape for a same-year 7 pm IST opening', () => {
    // Friday 14 August 2026, 19:00 IST.
    const line = collectionOpensLine(new Date('2026-08-14T19:00:00+05:30'), now);
    expect(line).toBe('Opens Friday 14 August, 7 pm IST.');
  });

  it('names the year when the opening is not this IST year', () => {
    const line = collectionOpensLine(new Date('2027-01-08T11:00:00+05:30'), now);
    expect(line).toBe('Opens Friday 8 January 2027, 11 am IST.');
  });

  it('keeps non-zero minutes and renders 12-hour with lowercase meridiem', () => {
    const line = collectionOpensLine(new Date('2026-08-14T07:30:00+05:30'), now);
    expect(line).toBe('Opens Friday 14 August, 7:30 am IST.');
  });

  it('renders midnight and noon totally (12 am / 12 pm)', () => {
    expect(collectionOpensLine(new Date('2026-08-14T00:00:00+05:30'), now)).toContain('12 am IST');
    expect(collectionOpensLine(new Date('2026-08-14T12:00:00+05:30'), now)).toContain('12 pm IST');
  });

  it('never contains a countdown token in any state (AC 10)', () => {
    const line = collectionOpensLine(new Date('2026-08-14T19:00:00+05:30'), now);
    expect(line).not.toMatch(/countdown|days left|hurry|ends in|[0-9]+:[0-9]{2}:[0-9]{2}/i);
  });
});

describe('COLLECTION_CLOSED_LINE (§6.7.1 — the page stays live)', () => {
  it('is the one quiet sentence, with no invented sold-through claim', () => {
    expect(COLLECTION_CLOSED_LINE).toBe('This collection has closed.');
  });
});

describe('clampIntroWords (§2.2 — render defensively at 60 words)', () => {
  it('given 60 words or fewer, then the text passes through unclamped', () => {
    const sixty = Array.from({ length: 60 }, (_, i) => `w${String(i)}`).join(' ');
    expect(clampIntroWords(sixty)).toEqual({ text: sixty, clamped: false });
  });

  it('given 61 words, then exactly 60 survive, cut on a word boundary', () => {
    const words = Array.from({ length: 61 }, (_, i) => `w${String(i)}`);
    const result = clampIntroWords(words.join(' '));
    expect(result.clamped).toBe(true);
    expect(result.text.split(' ')).toHaveLength(60);
    expect(result.text.endsWith('w59')).toBe(true);
  });

  it('normalises interior whitespace and never throws on empty input', () => {
    expect(clampIntroWords('  ')).toEqual({ text: '', clamped: false });
    expect(clampIntroWords('a\n b\t c').text).toBe('a b c');
  });
});
