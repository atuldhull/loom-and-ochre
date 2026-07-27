import {
  generateRecoveryCodes,
  hashNewRecoveryCode,
  hashRecoveryCode,
  isWellFormedRecoveryCode,
  normalizeRecoveryCode,
  RECOVERY_CODE_COUNT,
  RECOVERY_CODE_ENTROPY_BITS,
  RECOVERY_CODE_SET_ENTROPY_BITS,
  RECOVERY_SALT_BYTES,
  verifyRecoveryCode,
} from '@repo/core/authz';
import { nodeScrypt } from '@repo/adapter-local/node-scrypt';
import { describe, expect, it } from 'vitest';

/**
 * Phase 31a §6 — the ten codes that are the only way back in (canon §8.2 #43, §13.4).
 *
 * The REAL `node:crypto` implementation is used, not a fake: "constant-time" and "a slow KDF"
 * are properties of that code, and a stub that returned `a === b` would pass every assertion
 * below while proving nothing. `core/authz` itself names no Node module — the primitives arrive
 * through `RecoveryCodeCryptoPort`, exactly as `core/spam`'s `HashPort` does (phase 14e §2D).
 *
 * scrypt at N=16384 costs tens of milliseconds per call ON PURPOSE, so this file deliberately
 * hashes a handful of codes rather than all ten in a loop.
 */

const PEPPER = 'phase-31a-test-pepper-not-a-real-secret-0123456789';
const OTHER_PEPPER = 'phase-31a-other-pepper-not-a-real-secret-987654321';

describe('generateRecoveryCodes (AC 8)', () => {
  const codes = generateRecoveryCodes(nodeScrypt);

  it('given a generation, then there are exactly ten codes and they are all unique', () => {
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(new Set(codes).size).toBe(RECOVERY_CODE_COUNT);
  });

  it('given a generation, then every code is XXXX-XXXX-XXXX in Crockford base32', () => {
    for (const code of codes) {
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
      expect(isWellFormedRecoveryCode(code)).toBe(true);
    }
  });

  it('given the declared entropy, then one code is 60 bits and the SET is 600 — comfortably over the required 100', () => {
    // Twelve base32 characters is exactly 60 bits, and the format is fixed by the phase file;
    // "≥ 100 bits" is therefore a statement about the SET of ten independent draws.
    expect(RECOVERY_CODE_ENTROPY_BITS).toBe(60);
    expect(RECOVERY_CODE_SET_ENTROPY_BITS).toBe(600);
    expect(RECOVERY_CODE_SET_ENTROPY_BITS).toBeGreaterThanOrEqual(100);
  });

  it('given two generations, then they share no code — the draw is from a CSPRNG, not a sequence', () => {
    const second = generateRecoveryCodes(nodeScrypt);
    const overlap = codes.filter((code) => second.includes(code));
    expect(overlap).toEqual([]);
  });

  it('given the alphabet, then the confusable letters I, L, O and U never appear', () => {
    for (const code of codes) {
      expect(code).not.toMatch(/[ILOU]/);
    }
  });

  it('given a port that counts its draws, then ten unique codes cost at least ten CSPRNG draws — every code comes from randomBytes, none from a sequence', () => {
    // The port is the seam. A generator that derived code n+1 from code n — or that padded the
    // set out of a counter after one draw — would show up here as fewer than ten draws, and
    // nowhere else. The real CSPRNG is kept underneath: this counts, it does not fake.
    let drawn = 0;
    const counting = {
      ...nodeScrypt,
      randomBytes(byteLength: number): Uint8Array {
        drawn += 1;
        return nodeScrypt.randomBytes(byteLength);
      },
    };
    expect(generateRecoveryCodes(counting)).toHaveLength(RECOVERY_CODE_COUNT);
    expect(drawn).toBeGreaterThanOrEqual(RECOVERY_CODE_COUNT);
  });
});

describe('normalizeRecoveryCode and isWellFormedRecoveryCode', () => {
  it('given a code typed in lower case with spaces instead of dashes, then it normalizes to the same twelve characters', () => {
    expect(normalizeRecoveryCode('a1b2 c3d4 e5f6')).toBe('A1B2C3D4E5F6');
  });

  it('given Crockford confusables, then O becomes 0 and I and L become 1', () => {
    expect(normalizeRecoveryCode('OILO-1234-5678')).toBe('011012345678');
  });

  it.each(['', 'ABC', 'ABCD-ABCD-ABCD-ABCD', 'ABCD-ABCD-ABC'])(
    'given the malformed input "%s", then it is not well formed',
    (input) => {
      expect(isWellFormedRecoveryCode(input)).toBe(false);
    },
  );

  it('given a normalized string of the right length containing U, then it is not well formed — U is not in the alphabet', () => {
    expect(isWellFormedRecoveryCode('UUUU-UUUU-UUUU')).toBe(false);
  });
});

describe('hashRecoveryCode (AC 8)', () => {
  const [code] = generateRecoveryCodes(nodeScrypt);
  const salt = nodeScrypt.randomBytes(RECOVERY_SALT_BYTES);
  const stored = hashRecoveryCode(code ?? '', salt, PEPPER, nodeScrypt);

  it('given a hash, then it is self-describing: scheme, cost parameters, salt and digest', () => {
    expect(stored).toMatch(/^scrypt\$N=16384,r=8,p=1\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
  });

  it('given a hash, then it neither equals nor CONTAINS the plaintext code', () => {
    expect(stored).not.toBe(code);
    expect(stored).not.toContain(code);
    expect(stored).not.toContain(normalizeRecoveryCode(code ?? ''));
  });

  it('given a hash, then it does not contain the pepper either', () => {
    expect(stored).not.toContain(PEPPER);
  });

  it('given the SAME code hashed with TWO DIFFERENT salts, then the two hashes differ', () => {
    const other = hashRecoveryCode(
      code ?? '',
      nodeScrypt.randomBytes(RECOVERY_SALT_BYTES),
      PEPPER,
      nodeScrypt,
    );
    expect(other).not.toBe(stored);
    // …and both still verify: the salt is carried inside the string, so neither needs a column.
    expect(verifyRecoveryCode(code ?? '', stored, PEPPER, nodeScrypt)).toBe(true);
    expect(verifyRecoveryCode(code ?? '', other, PEPPER, nodeScrypt)).toBe(true);
  });

  it('given the same code and salt hashed twice, then the hash is deterministic', () => {
    expect(hashRecoveryCode(code ?? '', salt, PEPPER, nodeScrypt)).toBe(stored);
  });

  it('given hashNewRecoveryCode, then it draws its own salt and still verifies', () => {
    const minted = hashNewRecoveryCode(code ?? '', PEPPER, nodeScrypt);
    expect(minted).not.toBe(stored);
    expect(verifyRecoveryCode(code ?? '', minted, PEPPER, nodeScrypt)).toBe(true);
  });
});

describe('verifyRecoveryCode (AC 8)', () => {
  const [right, wrong] = generateRecoveryCodes(nodeScrypt);
  const stored = hashNewRecoveryCode(right ?? '', PEPPER, nodeScrypt);

  it('given the right code, then it verifies', () => {
    expect(verifyRecoveryCode(right ?? '', stored, PEPPER, nodeScrypt)).toBe(true);
  });

  it('given the right code typed in lower case with no dashes, then it still verifies', () => {
    expect(
      verifyRecoveryCode((right ?? '').replace(/-/g, '').toLowerCase(), stored, PEPPER, nodeScrypt),
    ).toBe(true);
  });

  it('given a DIFFERENT live code, then it does not verify', () => {
    expect(verifyRecoveryCode(wrong ?? '', stored, PEPPER, nodeScrypt)).toBe(false);
  });

  it('given the right code but the WRONG pepper, then it does not verify — the pepper is not in the database', () => {
    expect(verifyRecoveryCode(right ?? '', stored, OTHER_PEPPER, nodeScrypt)).toBe(false);
  });

  it('given a one-character mutation of the right code, then it does not verify', () => {
    const first = (right ?? '').charAt(0);
    const mutated = (first === '0' ? '1' : '0') + (right ?? '').slice(1);
    expect(verifyRecoveryCode(mutated, stored, PEPPER, nodeScrypt)).toBe(false);
  });

  it.each([
    ['empty', ''],
    ['plaintext, not a hash', 'ABCD-ABCD-ABCD'],
    ['unknown scheme', 'argon2$N=16384,r=8,p=1$aabb$ccdd'],
    ['missing the digest', 'scrypt$N=16384,r=8,p=1$aabb'],
    ['non-hex salt', 'scrypt$N=16384,r=8,p=1$zzzz$aabb'],
    ['empty salt', 'scrypt$N=16384,r=8,p=1$$aabb'],
    ['empty digest', 'scrypt$N=16384,r=8,p=1$aabb$'],
    ['upper-case hex digest', 'scrypt$N=16384,r=8,p=1$aabb$AABB'],
    ['odd-length hex digest', 'scrypt$N=16384,r=8,p=1$aabb$abc'],
  ])(
    'given a %s stored hash, then verification returns false rather than throwing',
    (_label, badHash) => {
      expect(() => verifyRecoveryCode(right ?? '', badHash, PEPPER, nodeScrypt)).not.toThrow();
      expect(verifyRecoveryCode(right ?? '', badHash, PEPPER, nodeScrypt)).toBe(false);
    },
  );

  it('given the comparison, then it goes through timingSafeEqual and never `===`', () => {
    // The port is the seam: a comparison that bypassed it would not show up here.
    const calls: Array<[number, number]> = [];
    const spying = {
      ...nodeScrypt,
      timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
        calls.push([a.length, b.length]);
        return nodeScrypt.timingSafeEqual(a, b);
      },
    };
    expect(verifyRecoveryCode(right ?? '', stored, PEPPER, spying)).toBe(true);
    expect(calls).toEqual([[64, 64]]);
  });

  it('given two byte arrays of different lengths, then the port answers false rather than throwing (node throws)', () => {
    expect(nodeScrypt.timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(
      false,
    );
    expect(nodeScrypt.timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
  });
});
