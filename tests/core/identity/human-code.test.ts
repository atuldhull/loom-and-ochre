import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { formatHumanCode, MalformedHumanCodeError } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 5a §6 — the pure formatter (DM-03), no DB: shapes for all five kinds, padding,
 * no truncation, a non-LO prefix (D3: the prefix is data, not a constant), and the refusals.
 */

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe('formatHumanCode shapes (DM-03)', () => {
  it('given kind ORDER, when formatting 10042, then it is LO-10042 — unpadded', () => {
    expect(formatHumanCode('LO', 'ORDER', 10042)).toBe('LO-10042');
  });

  it('given kind PIECE, when formatting 7, then it is LO-P-0007', () => {
    expect(formatHumanCode('LO', 'PIECE', 7)).toBe('LO-P-0007');
  });

  it('given kind COMMISSION, when formatting 31, then it is LO-C-0031', () => {
    expect(formatHumanCode('LO', 'COMMISSION', 31)).toBe('LO-C-0031');
  });

  it('given kind COA, when formatting 7, then it is LO-COA-0007', () => {
    expect(formatHumanCode('LO', 'COA', 7)).toBe('LO-COA-0007');
  });

  it('given kind EDITION, when formatting 4, then it is LO-E-0004', () => {
    expect(formatHumanCode('LO', 'EDITION', 4)).toBe('LO-E-0004');
  });

  it('given a five-digit n, when formatting, then pad4 never truncates (12345 → 12345)', () => {
    expect(formatHumanCode('LO', 'PIECE', 12345)).toBe('LO-P-12345');
  });

  it('given a non-LO prefix, when formatting, then the prefix is data, not a constant (D3)', () => {
    expect(formatHumanCode('XX', 'ORDER', 10001)).toBe('XX-10001');
    expect(formatHumanCode('AMBER', 'COA', 12)).toBe('AMBER-COA-0012');
  });

  it('given every kind, when formatted, then the code matches /^[A-Z]{1,8}-/ and is never a UUID', () => {
    const codes = [
      formatHumanCode('LO', 'ORDER', 10001),
      formatHumanCode('LO', 'PIECE', 1),
      formatHumanCode('LO', 'COMMISSION', 1),
      formatHumanCode('LO', 'COA', 1),
      formatHumanCode('LO', 'EDITION', 1),
    ];
    for (const code of codes) {
      expect(code).toMatch(/^[A-Z]{1,8}-/);
      expect(code).not.toMatch(UUID_REGEX);
    }
  });
});

describe('formatHumanCode refusals — never a malformed customer-facing code', () => {
  it('given n = 0, when formatting, then it throws HUMAN_CODE_MALFORMED', () => {
    expect(() => formatHumanCode('LO', 'ORDER', 0)).toThrow(MalformedHumanCodeError);
  });

  it('given a negative n, when formatting, then it throws', () => {
    expect(() => formatHumanCode('LO', 'PIECE', -7)).toThrow(MalformedHumanCodeError);
  });

  it('given a non-integer n, when formatting, then it throws', () => {
    expect(() => formatHumanCode('LO', 'COA', 7.5)).toThrow(MalformedHumanCodeError);
    expect(() => formatHumanCode('LO', 'COA', Number.NaN)).toThrow(MalformedHumanCodeError);
    expect(() => formatHumanCode('LO', 'COA', Number.POSITIVE_INFINITY)).toThrow(
      MalformedHumanCodeError,
    );
  });

  it('given an n past Number.MAX_SAFE_INTEGER, when formatting, then it throws rather than print a lie', () => {
    expect(() => formatHumanCode('LO', 'ORDER', 2 ** 53)).toThrow(MalformedHumanCodeError);
  });

  it('given an empty prefix, when formatting, then it throws — no silent LO fallback (D3)', () => {
    expect(() => formatHumanCode('', 'ORDER', 10001)).toThrow(MalformedHumanCodeError);
  });

  it('given the error, when caught, then its code is HUMAN_CODE_MALFORMED', () => {
    try {
      formatHumanCode('LO', 'ORDER', 0);
      expect.unreachable('formatHumanCode(…, 0) must throw');
    } catch (error) {
      expect((error as MalformedHumanCodeError).code).toBe('HUMAN_CODE_MALFORMED');
    }
  });
});

describe('core purity (AC 12 — phase 5a §4.3)', () => {
  it('given core/identity/human-code.ts, when its imports are read, then every specifier is core-relative — no Drizzle, no pg, no Next', () => {
    const source = readFileSync(
      join(process.cwd(), 'packages', 'core', 'src', 'identity', 'human-code.ts'),
      'utf8',
    );
    const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]!);
    for (const specifier of specifiers) {
      expect(specifier.startsWith('./') || specifier.startsWith('../'), specifier).toBe(true);
    }
  });
});
