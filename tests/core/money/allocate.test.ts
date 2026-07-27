import { AllocationError, allocate, money } from '@repo/core';
import { describe, expect, it } from 'vitest';

const minors = (parts: ReturnType<typeof allocate>) => parts.map((p) => p.minor);
const sum = (parts: ReturnType<typeof allocate>) => parts.reduce((n, p) => n + p.minor, 0n);

describe('allocate — largest remainder, parts sum EXACTLY to the whole (R2)', () => {
  it('given 100 across [1,1,1], when allocated, then [34,33,33] and the sum is exact', () => {
    const parts = allocate(money(100n, 'INR'), [1n, 1n, 1n]);
    expect(minors(parts)).toEqual([34n, 33n, 33n]);
    expect(sum(parts)).toBe(100n);
  });

  it('given 1 minor unit across 3 weights, when allocated, then the sum is still exactly 1', () => {
    const parts = allocate(money(1n, 'INR'), [1n, 1n, 1n]);
    expect(sum(parts)).toBe(1n);
    expect(minors(parts)).toEqual([1n, 0n, 0n]); // tie broken by lowest index
  });

  it('given a NEGATIVE total, when allocated, then the sum is exactly the negative total', () => {
    const parts = allocate(money(-100n, 'INR'), [1n, 1n, 1n]);
    expect(sum(parts)).toBe(-100n);
  });

  it('given a zero total, when allocated, then every part is zero', () => {
    expect(minors(allocate(money(0n, 'INR'), [1n, 1n]))).toEqual([0n, 0n]);
  });

  it('given uneven weights, when allocated, then distribution is deterministic and order-stable', () => {
    const parts = allocate(money(1000n, 'USD'), [3n, 1n, 1n]);
    expect(minors(parts)).toEqual([600n, 200n, 200n]);
    expect(sum(parts)).toBe(1000n);
  });

  it('given a weight of zero among others, when allocated, then that part can still absorb only remainders it earns', () => {
    const parts = allocate(money(100n, 'INR'), [1n, 0n]);
    expect(minors(parts)).toEqual([100n, 0n]);
  });

  describe('refusals (code INVALID_ALLOCATION)', () => {
    it.each([
      ['empty weights', [] as bigint[]],
      ['weights summing to zero', [0n, 0n]],
      ['a negative weight', [2n, -1n]],
    ])('given %s, when allocated, then AllocationError', (_case, weights) => {
      expect(() => allocate(money(100n, 'INR'), weights)).toThrowError(AllocationError);
    });
  });

  it('given a large prime total across 7 weights, when allocated, then the sum never drifts', () => {
    const parts = allocate(money(9007199254740993n, 'INR'), [1n, 2n, 3n, 4n, 5n, 6n, 7n]);
    expect(sum(parts)).toBe(9007199254740993n);
  });
});
