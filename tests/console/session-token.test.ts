import { readFileSync } from 'node:fs';

import { afterAll, describe, expect, it } from 'vitest';

import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_MODE,
  adminSessionClearCookieHeader,
  adminSessionSetCookieHeader,
  hashAdminSessionToken,
  mintAdminSession,
  readAdminSessionCookie,
  resolveAdminSession,
} from '../../apps/console/src/server/session';

import {
  closeConsolePools,
  countSessionsWithTokenHash,
  deleteAdminFixtures,
  insertAdminUser,
  readSessionRows,
} from './helpers/admin-session-fixtures';

/**
 * Phase 30d §6 — the token itself, and the cookie that carries it.
 *
 * The properties under test are the ones that make the cookie a bearer credential rather than a
 * statement: 32 bytes of CSPRNG, base64url, hashed before it ever reaches Postgres, and a
 * resolve that returns `null` — never a throw — for anything it does not recognise.
 */

const SESSION_SOURCE = readFileSync('apps/console/src/server/session.ts', 'utf8');

afterAll(async () => {
  await closeConsolePools();
});

describe('the admin session token', () => {
  it('given a minted session, when the raw token is decoded, then it is 32 bytes of base64url', async () => {
    const adminUserId = await insertAdminUser();
    try {
      const { rawToken } = await mintAdminSession({ adminUserId, ip: null, userAgent: null });

      // base64url: no `+`, no `/`, no `=` padding — safe as a cookie value with no escaping.
      expect(rawToken).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(Buffer.from(rawToken, 'base64url')).toHaveLength(32);
      // 32 bytes is 43 base64 characters unpadded. A UUID would be 36 with dashes.
      expect(rawToken).toHaveLength(43);
    } finally {
      await deleteAdminFixtures(adminUserId);
    }
  });

  it('given two mints, when the tokens are compared, then they share nothing', async () => {
    const adminUserId = await insertAdminUser();
    try {
      const first = await mintAdminSession({ adminUserId, ip: null, userAgent: null });
      const second = await mintAdminSession({ adminUserId, ip: null, userAgent: null });
      expect(first.rawToken).not.toBe(second.rawToken);
    } finally {
      await deleteAdminFixtures(adminUserId);
    }
  });

  it('given the session module source, when it is read, then the token comes from the CSPRNG and not from Math.random or a UUID', () => {
    // Phase 30d AC 9, as an assertion rather than a grep a human has to remember to run.
    expect(SESSION_SOURCE).toContain('crypto.getRandomValues');
    expect(SESSION_SOURCE).not.toContain('Math.random');
    expect(SESSION_SOURCE).not.toContain('randomUUID');
  });

  it('given a minted session, when the table is searched for the RAW token, then there are zero rows', async () => {
    const adminUserId = await insertAdminUser();
    try {
      const { rawToken } = await mintAdminSession({
        adminUserId,
        ip: '203.0.113.7',
        userAgent: 'curl/8',
      });

      // AC 4: the raw value is not in the database. Only its SHA-256 is.
      expect(await countSessionsWithTokenHash(rawToken)).toBe(0);
      expect(await countSessionsWithTokenHash(await hashAdminSessionToken(rawToken))).toBe(1);

      const [row] = await readSessionRows(adminUserId);
      expect(row?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(row?.tokenHash).not.toBe(rawToken);
      expect(row?.mode).toBe(ADMIN_SESSION_MODE);
      expect(row?.ip).toBe('203.0.113.7');
      expect(row?.userAgent).toBe('curl/8');
    } finally {
      await deleteAdminFixtures(adminUserId);
    }
  });

  it('given a request that carried no ip or user agent, when the row is read, then both are recorded honestly', async () => {
    const adminUserId = await insertAdminUser();
    try {
      await mintAdminSession({ adminUserId, ip: null, userAgent: null });
      const [row] = await readSessionRows(adminUserId);
      // The columns are NOT NULL; "we did not get one" is written down, not faked.
      expect(row?.ip).toBe('unknown');
      expect(row?.userAgent).toBe('unknown');
    } finally {
      await deleteAdminFixtures(adminUserId);
    }
  });

  it('given a known input, when it is hashed, then it is the SHA-256 hex digest and nothing else', async () => {
    // The published SHA-256 of "abc" — a hash whose value can be checked away from this codebase.
    expect(await hashAdminSessionToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('resolveAdminSession, given something it does not recognise', () => {
  it('given undefined, then it returns null without throwing', async () => {
    await expect(resolveAdminSession(undefined)).resolves.toBeNull();
  });

  it('given an empty string, then it returns null without throwing', async () => {
    await expect(resolveAdminSession('')).resolves.toBeNull();
  });

  it('given nonsense, then it returns null without throwing and no database error escapes', async () => {
    await expect(resolveAdminSession('nonsense')).resolves.toBeNull();
    await expect(resolveAdminSession('\'; DROP TABLE "Session"; --')).resolves.toBeNull();
  });
});

describe('the admin session cookie', () => {
  it('given a raw token, when the Set-Cookie header is built, then it is HttpOnly, Secure, SameSite=Strict, Path=/ and has no Domain', () => {
    const header = adminSessionSetCookieHeader('a-token');

    expect(header.startsWith(`${ADMIN_SESSION_COOKIE}=a-token;`)).toBe(true);
    expect(header).toContain('HttpOnly');
    expect(header).toContain('Secure');
    expect(header).toContain('SameSite=Strict');
    expect(header).toContain('Path=/');
    // SEC-ADM-03 / SEC-220: host-only, so a `www.` XSS can neither read it nor send it.
    expect(header).not.toContain('Domain');
    expect(ADMIN_SESSION_COOKIE).toBe('__Host-admin_session');
    // The absolute TTL, in seconds. The authority is still `Session.expiresAt`.
    expect(header).toContain('Max-Age=28800');
  });

  it('given sign-out, when the clearing header is built, then it is the same cookie with the same attributes, already dead', () => {
    const header = adminSessionClearCookieHeader();
    expect(header.startsWith(`${ADMIN_SESSION_COOKIE}=;`)).toBe(true);
    expect(header).toContain('Max-Age=0');
    expect(header).toContain('HttpOnly');
    expect(header).toContain('Secure');
    expect(header).toContain('SameSite=Strict');
    expect(header).toContain('Path=/');
    expect(header).not.toContain('Domain');
  });

  it('given a Cookie header, when the session cookie is read, then only an exact name match is returned', () => {
    expect(readAdminSessionCookie(null)).toBeUndefined();
    expect(readAdminSessionCookie('')).toBeUndefined();
    expect(readAdminSessionCookie('other=1; another=2')).toBeUndefined();
    expect(readAdminSessionCookie(`${ADMIN_SESSION_COOKIE}=abc`)).toBe('abc');
    expect(readAdminSessionCookie(`other=1; ${ADMIN_SESSION_COOKIE}=abc; last=2`)).toBe('abc');
    // A look-alike name is not the cookie.
    expect(readAdminSessionCookie('admin_session=abc')).toBeUndefined();
  });
});
