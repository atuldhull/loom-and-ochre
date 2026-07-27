import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CurrencyMismatchError, formatPriceRange, formatShortDate, money } from '@repo/core';
import { formatMoney } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 7A §2.6 / AC 10 — presentment formatting. `formatMoney` is core/money's (phase 3),
 * REUSED, never forked; the range separator is the EN DASH (U+2013), never a hyphen; and no
 * float exists anywhere in core/catalog outside price-format.ts (which itself has none).
 */

const EN_DASH = '–';
const RUPEE = '₹';

describe('formatMoney — lakh grouping, reused from core/money (AC 10)', () => {
  it('given 8400000n paise, when formatted, then ₹84,000', () => {
    expect(formatMoney(money(8_400_000n, 'INR'))).toBe(`${RUPEE}84,000`);
  });

  it('given 12000000n paise, when formatted, then ₹1,20,000 with lakh grouping', () => {
    expect(formatMoney(money(12_000_000n, 'INR'))).toBe(`${RUPEE}1,20,000`);
  });
});

describe('formatPriceRange — the en-dash range (AC 10)', () => {
  it('given ₹3,200 and ₹4,800, when formatted, then "₹3,200 – ₹4,800" with an EN DASH, not a hyphen', () => {
    const rendered = formatPriceRange(money(320_000n, 'INR'), money(480_000n, 'INR'));
    expect(rendered).toBe(`${RUPEE}3,200 ${EN_DASH} ${RUPEE}4,800`);
    expect(rendered).not.toContain(' - '); // never a spaced ASCII hyphen
  });

  it('given equal min and max, when formatted, then it collapses to a single price', () => {
    expect(formatPriceRange(money(320_000n, 'INR'), money(320_000n, 'INR'))).toBe(`${RUPEE}3,200`);
  });

  it('given inverted bounds, when formatted, then they are ordered — the range never reads backwards', () => {
    expect(formatPriceRange(money(480_000n, 'INR'), money(320_000n, 'INR'))).toBe(
      `${RUPEE}3,200 ${EN_DASH} ${RUPEE}4,800`,
    );
  });

  it('given mixed currencies, when formatted, then CurrencyMismatchError (DM-01) — a cross-currency range is not a range', () => {
    expect(() => formatPriceRange(money(100n, 'INR'), money(100n, 'USD'))).toThrow(
      CurrencyMismatchError,
    );
  });
});

describe('formatShortDate — "14 Aug", en-IN, UTC-stable (canon §5.1)', () => {
  it('given 2026-08-14, when formatted, then "14 Aug"', () => {
    expect(formatShortDate(new Date(Date.UTC(2026, 7, 14)))).toBe('14 Aug');
  });

  it('given 2026-01-02, when formatted, then "2 Jan" (no zero padding)', () => {
    expect(formatShortDate(new Date(Date.UTC(2026, 0, 2)))).toBe('2 Jan');
  });

  it('given 2026-09-12, when formatted, then "12 Sep" — CLDR\'s en-IN "Sept" is normalised to the PRD §7.5/§7.6 three-letter shape (phase 9b)', () => {
    expect(formatShortDate(new Date(Date.UTC(2026, 8, 12)))).toBe('12 Sep');
  });
});

describe('core/catalog float ban (AC 10) — greps run as a test so CI keeps them honest', () => {
  const CATALOG_SRC = fileURLToPath(new URL('../../../packages/core/src/catalog', import.meta.url));

  const files = fs
    .readdirSync(CATALOG_SRC, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => path.join(CATALOG_SRC, entry.name));

  it('given every file in core/catalog, when searched, then parseFloat and toFixed appear nowhere', () => {
    const banned = ['parse' + 'Float', 'to' + 'Fixed'];
    const violations: string[] = [];
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      for (const token of banned) {
        if (text.includes(token)) violations.push(`${path.basename(file)} contains ${token}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('given every file outside price-format.ts, when searched, then no `Number(` touches a *Minor value', () => {
    const violations: string[] = [];
    for (const file of files) {
      if (path.basename(file) === 'price-format.ts') continue;
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, index) => {
        if (/Number\([^)]*Minor/.test(line)) {
          violations.push(`${path.basename(file)}:${index + 1} — ${line.trim()}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });
});
