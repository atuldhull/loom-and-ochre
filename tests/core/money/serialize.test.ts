import { deserializeMoney, money, serializeMoney } from '@repo/core';
import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';

describe('money serialization — bigint does not survive JSON', () => {
  it('given a Money, when serialized and deserialized, then it round-trips exactly', () => {
    const original = money(9007199254740993n, 'INR');
    expect(deserializeMoney(serializeMoney(original))).toEqual(original);
  });

  it('given a negative Money, when round-tripped, then the sign survives', () => {
    const refund = money(-84000n, 'GBP');
    expect(deserializeMoney(serializeMoney(refund))).toEqual(refund);
  });

  it('given serializeMoney output, when inspected, then minor is a decimal string', () => {
    expect(serializeMoney(money(840000n, 'INR'))).toEqual({ minor: '840000', currency: 'INR' });
  });

  it('given a raw Money, when JSON.stringify is attempted, then it throws — the envelope is not optional', () => {
    expect(() => JSON.stringify(money(840000n, 'INR'))).toThrowError(TypeError);
  });

  it('given a float minor ({minor: 8400.5}), when deserialized, then it is refused, never rounded', () => {
    expect(() => deserializeMoney({ minor: 8400.5, currency: 'INR' })).toThrowError(ZodError);
  });

  it('given a decimal string minor ("8400.5"), when deserialized, then it is refused', () => {
    expect(() => deserializeMoney({ minor: '8400.5', currency: 'INR' })).toThrowError(ZodError);
  });

  it('given an unsupported currency (JPY), when deserialized, then it is refused by name', () => {
    expect(() => deserializeMoney({ minor: '100', currency: 'JPY' })).toThrowError(ZodError);
  });

  it('given junk, when deserialized, then it is refused', () => {
    expect(() => deserializeMoney(null)).toThrowError(ZodError);
    expect(() => deserializeMoney('₹8,400')).toThrowError(ZodError);
  });
});
