import { money } from '@repo/core';
import {
  AuditPayloadNotSerialisableError,
  isRedactedFieldName,
  REDACTED,
  REDACTED_FIELD_NAMES,
  REDACTED_FIELD_SUFFIXES,
  redactAuditPayload,
} from '@repo/core/audit';
import { describe, expect, it } from 'vitest';

/**
 * Phase 32b §2.2 — the PURE payload rules. No database, no ORM, no clock: everything asserted
 * here is a property of the field policy itself, and it is the one place `SEC-248` is decided.
 */

describe('SEC-248 — the field policy denies secrets and credential material', () => {
  it('given a token, a session id or an OAuth value, then the field name is a redacted one', () => {
    for (const name of ['token', 'sessionToken', 'sessionId', 'idToken', 'cookie', 'nonce']) {
      expect(isRedactedFieldName(name)).toBe(true);
    }
  });

  it('given passkey material, then every blob the ceremony produces is a redacted field', () => {
    for (const name of [
      'passkey',
      'publicKey',
      'credentialPublicKey',
      'credentialId',
      'attestationObject',
      'clientDataJSON',
      'authenticatorData',
      'challenge',
    ]) {
      expect(isRedactedFieldName(name)).toBe(true);
    }
  });

  it('given a recovery code, a pepper, a salt or a password, then each is a redacted field', () => {
    for (const name of [
      'recoveryCode',
      'recoveryCodes',
      'codeHash',
      'pepper',
      'salt',
      'password',
    ]) {
      expect(isRedactedFieldName(name)).toBe(true);
    }
  });

  it('given a full PII payload, then it is redacted "where a reference will do"', () => {
    for (const name of [
      'email',
      'phone',
      'phoneNumber',
      'dateOfBirth',
      'addressLine1',
      'shippingAddressSnapshotJson',
    ]) {
      expect(isRedactedFieldName(name)).toBe(true);
    }
  });

  it('given a name that differs only by case, then it is still matched', () => {
    expect(isRedactedFieldName('SessionToken')).toBe(true);
    expect(isRedactedFieldName('EMAIL')).toBe(true);
  });

  it('given one of the four suffixes, then it is matched without being listed by name', () => {
    expect(REDACTED_FIELD_SUFFIXES).toHaveLength(4);
    for (const name of ['gatewayApiToken', 'webhookSecret', 'formHoneypotPepper', 'oldPassword']) {
      expect(isRedactedFieldName(name)).toBe(true);
    }
  });

  it('given an ordinary domain field, then it is NOT redacted — the ledger must stay readable', () => {
    for (const name of [
      'title',
      'slug',
      'status',
      'state',
      'code',
      'contentHash',
      'orderNumber',
      'priceMinor',
      'quantity',
      'reason',
      'authorization',
      'aaguid',
    ]) {
      expect(isRedactedFieldName(name)).toBe(false);
    }
  });

  it('given the policy list, then every entry is already lower case (it is matched lowercased)', () => {
    for (const name of [...REDACTED_FIELD_NAMES, ...REDACTED_FIELD_SUFFIXES]) {
      expect(name).toBe(name.toLowerCase());
    }
  });
});

describe('a redacted key is PRESENT, never dropped', () => {
  it('given a secret beside an ordinary field, then both keys survive and only one is masked', () => {
    const out = redactAuditPayload({ label: 'Aarti’s laptop', sessionToken: 'sess-abc' }) as Record<
      string,
      unknown
    >;

    expect(Object.keys(out).sort()).toEqual(['label', 'sessionToken']);
    expect(out.sessionToken).toBe(REDACTED);
    expect(out.label).toBe('Aarti’s laptop');
  });

  it('given a secret nested inside an array of objects, then it is masked at any depth', () => {
    const out = redactAuditPayload({
      credentials: [{ label: 'Phone', credentialPublicKey: 'pk-abc' }],
    });

    expect(JSON.stringify(out)).not.toContain('pk-abc');
    expect(JSON.stringify(out)).toContain(REDACTED);
  });

  it('given an undefined value, then the key is absent — absent and redacted mean different things', () => {
    const out = redactAuditPayload({ present: 1, missing: undefined }) as Record<string, unknown>;

    expect(Object.keys(out)).toEqual(['present']);
  });
});

describe('money crosses into the ledger as { minor: string, currency } (canon §6 rule 1)', () => {
  it('given a Money above 2^53, then it serialises exactly, as a decimal string', () => {
    const out = redactAuditPayload({ price: money(9007199254740993n, 'INR') }) as {
      price: { minor: string; currency: string };
    };

    expect(out.price).toEqual({ minor: '9007199254740993', currency: 'INR' });
    expect(typeof out.price.minor).toBe('string');
  });

  it('given a bare bigint, then it is refused — a bigint has lost the currency that made it money', () => {
    expect(() => redactAuditPayload({ priceMinor: 840000n })).toThrow(
      AuditPayloadNotSerialisableError,
    );
  });

  it('given a bare bigint, then the error names the path so a maintainer can find it', () => {
    try {
      redactAuditPayload({ after: { totalMinor: 1n } });
      expect.unreachable('a bare bigint must be refused');
    } catch (error) {
      expect(error).toBeInstanceOf(AuditPayloadNotSerialisableError);
      expect((error as AuditPayloadNotSerialisableError).code).toBe(
        'AUDIT_PAYLOAD_NOT_SERIALISABLE',
      );
      expect((error as AuditPayloadNotSerialisableError).path).toBe('root.after.totalMinor');
    }
  });
});

describe('everything else the ledger will not write down', () => {
  it('given null or undefined, then the payload is an honest SQL NULL', () => {
    expect(redactAuditPayload(null)).toBeNull();
    expect(redactAuditPayload(undefined)).toBeNull();
  });

  it('given a Date, then it becomes an ISO string', () => {
    expect(redactAuditPayload({ at: new Date('2026-07-22T09:30:00.000Z') })).toEqual({
      at: '2026-07-22T09:30:00.000Z',
    });
  });

  it('given an invalid Date, then it is refused rather than written as null', () => {
    expect(() => redactAuditPayload({ at: new Date('nonsense') })).toThrow(
      AuditPayloadNotSerialisableError,
    );
  });

  it('given NaN or Infinity, then it is refused — JSON.stringify would silently write null', () => {
    expect(() => redactAuditPayload({ n: Number.NaN })).toThrow(AuditPayloadNotSerialisableError);
    expect(() => redactAuditPayload({ n: Number.POSITIVE_INFINITY })).toThrow(
      AuditPayloadNotSerialisableError,
    );
  });

  it('given a function or a symbol, then it is refused', () => {
    expect(() => redactAuditPayload({ f: () => undefined })).toThrow(
      AuditPayloadNotSerialisableError,
    );
    expect(() => redactAuditPayload({ s: Symbol('x') })).toThrow(AuditPayloadNotSerialisableError);
  });

  it('given a circular reference, then it is refused rather than looping inside a transaction', () => {
    const cycle: Record<string, unknown> = { name: 'a' };
    cycle.self = cycle;

    expect(() => redactAuditPayload(cycle)).toThrow(AuditPayloadNotSerialisableError);
  });

  it('given the same object twice side by side, then it is NOT mistaken for a cycle', () => {
    const shared = { label: 'Phone' };

    expect(redactAuditPayload({ a: shared, b: shared })).toEqual({
      a: { label: 'Phone' },
      b: { label: 'Phone' },
    });
  });

  it('given a structure nested past the depth limit, then it is refused', () => {
    let deep: Record<string, unknown> = { end: true };
    for (let i = 0; i < 40; i++) deep = { deep };

    expect(() => redactAuditPayload(deep)).toThrow(AuditPayloadNotSerialisableError);
  });

  it('given scalars, arrays and booleans, then they pass through unchanged', () => {
    expect(redactAuditPayload({ a: 'x', b: 1, c: true, d: [1, 'two', false, null] })).toEqual({
      a: 'x',
      b: 1,
      c: true,
      d: [1, 'two', false, null],
    });
  });

  it('given a top-level string or array, then it is redacted and returned as-is', () => {
    expect(redactAuditPayload('plain')).toBe('plain');
    expect(redactAuditPayload([{ pepper: 'p' }])).toEqual([{ pepper: REDACTED }]);
  });
});
