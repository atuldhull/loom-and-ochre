import { describe, expect, it } from 'vitest';

import {
  EmptyAdminAllowlistError,
  isAllowlisted,
  parseAllowlist,
} from '../../../packages/core/src/admin-auth/allowlist';

/**
 * Phase 30b acceptance criteria 2 and 3 — gate 1 of D5 (`SEC-210` … `SEC-212`).
 *
 * A real Google `sub` is a 21-digit numeric string. The fixtures look like one because a test
 * that used `'alice'` would not catch a rule that accidentally treated a `sub` like an email.
 */
const OWNER_SUB = '104729384756102938475';
const SECOND_SUB = '118273645500192837465';

describe('parseAllowlist', () => {
  it('given a comma-separated list with padding, when parsed, then every entry is trimmed', () => {
    expect(parseAllowlist(` ${OWNER_SUB} , ${SECOND_SUB} `)).toEqual([OWNER_SUB, SECOND_SUB]);
  });

  it('given a trailing comma and a blank entry, when parsed, then the empties are dropped', () => {
    expect(parseAllowlist(`${OWNER_SUB},, ,${SECOND_SUB},`)).toEqual([OWNER_SUB, SECOND_SUB]);
  });

  it('given a single entry, when parsed, then it is a one-element list', () => {
    expect(parseAllowlist(OWNER_SUB)).toEqual([OWNER_SUB]);
  });

  it('given mixed case, when parsed, then case is PRESERVED — a sub is opaque and is never normalised', () => {
    expect(parseAllowlist('AbC123, dEf456')).toEqual(['AbC123', 'dEf456']);
  });

  it('given an empty string, when parsed, then it throws EmptyAdminAllowlistError', () => {
    expect(() => parseAllowlist('')).toThrow(EmptyAdminAllowlistError);
    expect(() => parseAllowlist('   ,  , ')).toThrow(EmptyAdminAllowlistError);
  });

  it('given a parsed list, when a caller tries to push onto it, then it is frozen', () => {
    const list = parseAllowlist(OWNER_SUB);
    expect(Object.isFrozen(list)).toBe(true);
  });
});

describe('isAllowlisted is an EXACT match on the sub (SEC-211)', () => {
  const allowlist = parseAllowlist(`${OWNER_SUB},${SECOND_SUB}`);

  it('given an allowlisted sub, when checked, then it is allowed', () => {
    expect(isAllowlisted(OWNER_SUB, allowlist)).toBe(true);
    expect(isAllowlisted(SECOND_SUB, allowlist)).toBe(true);
  });

  it('given a PREFIX of an allowlisted sub, when checked, then it is denied', () => {
    expect(isAllowlisted(OWNER_SUB.slice(0, -1), allowlist)).toBe(false);
  });

  it('given a SUFFIX of an allowlisted sub, when checked, then it is denied', () => {
    expect(isAllowlisted(OWNER_SUB.slice(1), allowlist)).toBe(false);
  });

  it('given a superstring of an allowlisted sub, when checked, then it is denied', () => {
    expect(isAllowlisted(`${OWNER_SUB}0`, allowlist)).toBe(false);
  });

  it('given an email, when checked, then it is denied — the allowlist is never an email', () => {
    expect(isAllowlisted('aarti@example.com', allowlist)).toBe(false);
    expect(isAllowlisted('aarti@example.com', parseAllowlist('aarti@example.co'))).toBe(false);
  });

  it('given a domain, when checked, then it is denied — a domain check is FORBIDDEN', () => {
    expect(isAllowlisted('@example.com', allowlist)).toBe(false);
    expect(isAllowlisted('example.com', parseAllowlist('@example.com'))).toBe(false);
  });

  it('given a wildcard, when checked, then it is denied — the list expands nothing', () => {
    expect(isAllowlisted(OWNER_SUB, parseAllowlist('*'))).toBe(false);
    expect(isAllowlisted('*', allowlist)).toBe(false);
  });

  it('given an empty sub, when checked, then it is denied even against a hand-built list holding an empty entry', () => {
    expect(isAllowlisted('', allowlist)).toBe(false);
    expect(isAllowlisted('', [])).toBe(false);
    // `parseAllowlist` can never produce this list; a caller building one by hand can.
    expect(isAllowlisted('', [''])).toBe(false);
  });

  it('given a case-different sub, when checked, then it is denied — the comparison is case-sensitive', () => {
    expect(isAllowlisted('abc123', parseAllowlist('ABC123'))).toBe(false);
  });

  it('given an empty allowlist, when checked, then everything is denied', () => {
    expect(isAllowlisted(OWNER_SUB, [])).toBe(false);
  });
});

describe('isAllowlisted does not short-circuit', () => {
  /**
   * The comparison must look at EVERY entry, whether the match is first, last or absent — no
   * `Array.includes`, no `some`, no early `return`. A getter-backed list counts the reads: a
   * short-circuiting implementation would stop at the match and the count would drop.
   */
  function countingList(entries: readonly string[]): {
    list: readonly string[];
    reads: () => number;
  } {
    let reads = 0;
    const proxied = new Proxy([...entries], {
      get(target, property, receiver) {
        if (typeof property === 'string' && /^\d+$/.test(property)) reads += 1;
        return Reflect.get(target, property, receiver) as unknown;
      },
    });
    return { list: proxied, reads: () => reads };
  }

  it('given a match in the FIRST position, when checked, then every entry is still read', () => {
    const { list, reads } = countingList(['a', 'b', 'c', 'd']);
    expect(isAllowlisted('a', list)).toBe(true);
    expect(reads()).toBe(4);
  });

  it('given no match at all, when checked, then every entry is read exactly once', () => {
    const { list, reads } = countingList(['a', 'b', 'c', 'd']);
    expect(isAllowlisted('z', list)).toBe(false);
    expect(reads()).toBe(4);
  });

  it('given entries of DIFFERENT lengths, when checked, then a length difference does not end the comparison', () => {
    // If a length mismatch returned early, the long entry after the short one would go unread.
    const { list, reads } = countingList(['x', 'xxxxxxxxxxxxxxxxxxxx']);
    expect(isAllowlisted('xxxxxxxxxxxxxxxxxxxx', list)).toBe(true);
    expect(reads()).toBe(2);
  });
});
