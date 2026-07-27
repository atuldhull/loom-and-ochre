import { nodeCryptoHash } from '@repo/adapter-local/node-crypto';
import {
  createFormTokenService,
  FORM_TOKEN_MAX_AGE_MS,
  FORM_TOKEN_MIN_AGE_MS,
  FORM_TOKEN_VERSION,
  HONEYPOT_NAME_HEX_LENGTH,
  parseFormToken,
  timingSafeEqual,
  type HashPort,
} from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 14e §6 — `core/spam/form-token`. This is the auth-shaped surface of phase 14 (SEC-007,
 * FR-BRD-002), so the gate is ≥95% branches and every rejection reason is proven by name.
 *
 * Run against the REAL digest (`adapters/local/node-crypto`) rather than a fake: the honeypot's
 * whole property is that its name is unguessable, and a stub digest would prove nothing about
 * that. A fake `HashPort` is used only where a test needs to observe what was hashed.
 */

const PEPPER = 'test-pepper-not-a-real-secret';
const FORM_ID = 'contact';

const service = createFormTokenService(nodeCryptoHash, PEPPER);

/** A fixed instant well away from a day boundary, so "today" is unambiguous in every test. */
const NOON = new Date('2026-07-20T12:00:00.000Z');
const at = (offsetMs: number) => new Date(NOON.getTime() + offsetMs);

describe('the hashed honeypot (§2D, PRD §19.11.2)', () => {
  it('given the same form and day, when the name is derived twice, then it is stable and looks like nothing', () => {
    const first = service.issueFormToken(FORM_ID, NOON);
    const second = service.issueFormToken(FORM_ID, at(60_000));
    expect(second.fieldName).toBe(first.fieldName);
    // A leading letter plus truncated hex: a valid, unremarkable form field name.
    expect(first.fieldName).toMatch(new RegExp(`^f[0-9a-f]{${HONEYPOT_NAME_HEX_LENGTH}}$`));
  });

  it('given the next day bucket, when the name is derived, then it ROTATES (a bot cannot hard-code it)', () => {
    const today = service.issueFormToken(FORM_ID, NOON).fieldName;
    const tomorrow = service.issueFormToken(FORM_ID, at(24 * 60 * 60 * 1000)).fieldName;
    expect(tomorrow).not.toBe(today);
  });

  it('given a different formId on the same day, when the name is derived, then it differs', () => {
    expect(service.issueFormToken('commission', NOON).fieldName).not.toBe(
      service.issueFormToken(FORM_ID, NOON).fieldName,
    );
  });

  it('given a different pepper, when the name is derived, then it differs (the secret is load-bearing)', () => {
    const other = createFormTokenService(nodeCryptoHash, 'a-different-pepper-entirely');
    expect(other.issueFormToken(FORM_ID, NOON).fieldName).not.toBe(
      service.issueFormToken(FORM_ID, NOON).fieldName,
    );
  });

  it('given a filled honeypot, when verified, then HONEYPOT_FILLED — whatever else is wrong', () => {
    const { token } = service.issueFormToken(FORM_ID, NOON);
    expect(service.verifyFormToken(FORM_ID, token, 'https://buy-cheap.example', at(5_000))).toEqual(
      {
        ok: false,
        reason: 'HONEYPOT_FILLED',
      },
    );
    // Even with a token that is ALSO garbage: the drop is about the submitter, not the token.
    expect(service.verifyFormToken(FORM_ID, 'nonsense', 'anything', at(5_000))).toEqual({
      ok: false,
      reason: 'HONEYPOT_FILLED',
    });
  });

  it('given whitespace in the honeypot, when verified, then it is treated as EMPTY (a stray newline is not a bot)', () => {
    const { token } = service.issueFormToken(FORM_ID, NOON);
    expect(service.verifyFormToken(FORM_ID, token, '  \n\t ', at(5_000))).toEqual({ ok: true });
  });

  it('given a token issued just before a day boundary, when the name is looked up FOR THAT TOKEN, then it is the RENDERED name', () => {
    // The bug this exists to stop: a form rendered at 23:59:59 and submitted at 00:00:01 would
    // otherwise be looked up under tomorrow's field name and always read as empty.
    const lateNight = new Date('2026-07-20T23:59:59.000Z');
    const issued = service.issueFormToken(FORM_ID, lateNight);
    const afterMidnight = new Date('2026-07-21T00:00:03.000Z');
    expect(service.honeypotFieldName(FORM_ID, afterMidnight)).not.toBe(issued.fieldName);
    expect(service.honeypotFieldNameForToken(FORM_ID, issued.token)).toBe(issued.fieldName);
  });

  it('given an unreadable token, when the rendered name is looked up, then null (never a guess)', () => {
    expect(service.honeypotFieldNameForToken(FORM_ID, 'v1.notanumber.abc')).toBeNull();
  });
});

describe('the timing check (§2D, PRD §19.11.2)', () => {
  it('given a submission under 1.5 s after render, when verified, then TOO_FAST', () => {
    const { token } = service.issueFormToken(FORM_ID, NOON);
    expect(service.verifyFormToken(FORM_ID, token, '', at(FORM_TOKEN_MIN_AGE_MS - 1))).toEqual({
      ok: false,
      reason: 'TOO_FAST',
    });
  });

  it('given a submission exactly at the 1.5 s floor, when verified, then it passes (the boundary is inclusive)', () => {
    const { token } = service.issueFormToken(FORM_ID, NOON);
    expect(service.verifyFormToken(FORM_ID, token, '', at(FORM_TOKEN_MIN_AGE_MS))).toEqual({
      ok: true,
    });
  });

  it('given a token older than 24 h, when verified, then TOKEN_EXPIRED (a stale tab, not an accusation)', () => {
    const { token } = service.issueFormToken(FORM_ID, NOON);
    expect(service.verifyFormToken(FORM_ID, token, '', at(FORM_TOKEN_MAX_AGE_MS + 1))).toEqual({
      ok: false,
      reason: 'TOKEN_EXPIRED',
    });
  });

  it('given a token exactly 24 h old, when verified, then it still passes (the boundary is inclusive)', () => {
    const { token } = service.issueFormToken(FORM_ID, NOON);
    expect(service.verifyFormToken(FORM_ID, token, '', at(FORM_TOKEN_MAX_AGE_MS))).toEqual({
      ok: true,
    });
  });

  it('given a token dated in the future, when verified, then TOKEN_INVALID (a forgery or a broken clock)', () => {
    const { token } = service.issueFormToken(FORM_ID, at(60_000));
    expect(service.verifyFormToken(FORM_ID, token, '', NOON)).toEqual({
      ok: false,
      reason: 'TOKEN_INVALID',
    });
  });
});

describe('token forgery (§2D)', () => {
  const validAt = (token: string) => service.verifyFormToken(FORM_ID, token, '', at(5_000));

  it('given an edited timestamp, when verified, then TOKEN_INVALID (the timestamp is signed)', () => {
    const { token } = service.issueFormToken(FORM_ID, NOON);
    const parsed = parseFormToken(token);
    expect(parsed).not.toBeNull();
    const forged = `${FORM_TOKEN_VERSION}.${(parsed?.issuedAtMs ?? 0) - 60_000}.${parsed?.signature ?? ''}`;
    expect(validAt(forged)).toEqual({ ok: false, reason: 'TOKEN_INVALID' });
  });

  it('given an edited signature, when verified, then TOKEN_INVALID', () => {
    const { token } = service.issueFormToken(FORM_ID, NOON);
    expect(validAt(`${token.slice(0, -1)}${token.endsWith('0') ? '1' : '0'}`)).toEqual({
      ok: false,
      reason: 'TOKEN_INVALID',
    });
  });

  it('given a token issued for ANOTHER form, when verified here, then TOKEN_INVALID (the formId is signed)', () => {
    const { token } = service.issueFormToken('commission', NOON);
    expect(validAt(token)).toEqual({ ok: false, reason: 'TOKEN_INVALID' });
  });

  it('given a token signed with another pepper, when verified, then TOKEN_INVALID', () => {
    const other = createFormTokenService(nodeCryptoHash, 'a-different-pepper-entirely');
    expect(validAt(other.issueFormToken(FORM_ID, NOON).token)).toEqual({
      ok: false,
      reason: 'TOKEN_INVALID',
    });
  });

  it.each([
    ['empty', ''],
    ['too few parts', 'v1.123'],
    ['too many parts', 'v1.123.abc.def'],
    ['unknown version', `v2.${NOON.getTime()}.abcdef`],
    ['non-numeric timestamp', 'v1.notanumber.abcdef'],
    ['exponent-shaped timestamp', 'v1.1e15.abcdef'],
    ['padded timestamp', 'v1. 123 .abcdef'],
    ['unsafe integer timestamp', `v1.${'9'.repeat(20)}.abcdef`],
  ])('given a malformed token (%s), when verified, then TOKEN_INVALID', (_label, token) => {
    expect(validAt(token)).toEqual({ ok: false, reason: 'TOKEN_INVALID' });
  });

  it('given a malformed token, when parsed, then null rather than a throw', () => {
    expect(parseFormToken('v1.123')).toBeNull();
    expect(parseFormToken('')).toBeNull();
  });
});

describe('timingSafeEqual', () => {
  it('given equal strings, then true; given any difference, then false', () => {
    expect(timingSafeEqual('abc', 'abc')).toBe(true);
    expect(timingSafeEqual('abc', 'abd')).toBe(false);
    expect(timingSafeEqual('abc', 'abcd')).toBe(false);
    expect(timingSafeEqual('', '')).toBe(true);
    expect(timingSafeEqual('a', '')).toBe(false);
  });
});

describe('the HashPort seam (canon §3 — core/ never imports a vendor SDK, or node:crypto)', () => {
  it('given a fake HashPort, when a token is issued, then core/spam asked it for exactly the payloads it documents', () => {
    const seen: string[] = [];
    const fake: HashPort = {
      hmacSha256Hex: (key, message) => {
        seen.push(`${key}|${message}`);
        return 'deadbeef'.repeat(8);
      },
      sha256Hex: () => 'cafebabe'.repeat(8),
    };
    const fakeService = createFormTokenService(fake, PEPPER);
    fakeService.issueFormToken(FORM_ID, NOON);
    expect(seen).toEqual([
      `${PEPPER}|honeypot:v1:contact:${Math.floor(NOON.getTime() / (24 * 60 * 60 * 1000))}`,
      `${PEPPER}|formtoken:v1:contact:${NOON.getTime()}`,
    ]);
  });
});
