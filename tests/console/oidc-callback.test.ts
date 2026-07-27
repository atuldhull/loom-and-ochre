// FIRST IMPORT, DELIBERATELY. `apps/console/src/env.ts` parses `process.env` once, at import;
// this side-effecting module is what hands it a configured Google client and a known allowlist,
// and it only works if it runs first. The first test below asserts that it did.
import './helpers/configure-google-env';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PERMISSIONS_POLICY_VALUE } from '@repo/core/security';

import { GET as unmatchedGet } from '../../apps/console/src/app/[...unmatched]/route';
import {
  DELETE as callbackDelete,
  GET as callbackGet,
  HEAD as callbackHead,
  PATCH as callbackPatch,
  POST as callbackPost,
  PUT as callbackPut,
} from '../../apps/console/src/app/api/admin/oidc/callback/route';
import { POST as startPost } from '../../apps/console/src/app/api/admin/oidc/start/route';
import { consoleAccess } from '../../apps/console/src/server/console-access';
import { env } from '../../apps/console/src/env';
import {
  ADMIN_SIGN_IN_ACTION,
  ADMIN_SIGN_IN_REJECTED_ACTION,
  NIL_UUID,
} from '../../apps/console/src/server/audit';
import { ADMIN_TIMING_FLOOR_MS } from '../../apps/console/src/server/not-found-response';
import { OIDC_FLOW_COOKIE } from '../../apps/console/src/server/oidc';
import {
  ADMIN_SESSION_COOKIE,
  hashAdminSessionToken,
  resolveAdminSession,
} from '../../apps/console/src/server/session';

import {
  closeConsolePools,
  countSessionsWithTokenHash,
  readSessionRows,
  snapshotResponse,
} from './helpers/admin-session-fixtures';
import {
  ALLOWLISTED_ACTIVE_SUB,
  ALLOWLISTED_INACTIVE_SUB,
  ALLOWLISTED_NO_ROW_SUB,
  CONFIGURED_CLIENT_ID,
} from './helpers/configure-google-env';
import {
  auditRowsForIp,
  callbackRequest,
  countAdminUsersForSub,
  deleteOidcFixtures,
  deleteTestSignInAttempts,
  flowCookieValueFrom,
  insertAdminUserFor,
  installGoogleStub,
  openFlowCookie,
  readAdminUser,
  startRequest,
  uniqueTestIp,
  type GoogleStub,
} from './helpers/google-oidc-fixtures';

/**
 * Phase 30e §6 — THE DOOR (`GET /api/admin/oidc/callback`).
 *
 * Google is stubbed; **nothing else is**. The allowlist, the two gates, the fail-closed limiter,
 * the session mint, the `AuditLog` ledger and the `AdminUser` lookup all run for real, against
 * the real Postgres from `docker-compose.dev.yml`. The ID tokens below are genuinely signed
 * RS256 JWTs verified by `jose` against a JWKS the stub serves, so "bad signature" and
 * "expired `exp`" are real cryptographic failures rather than mocked booleans.
 *
 * THE ONE PROPERTY EVERY CASE HERE ASSERTS: a denial — for any reason at all — is byte-identical
 * to `GET /a-random-nonexistent-path`, in status, in body, in the FULL header map (CSP included),
 * with **no `Set-Cookie` of any kind**, and never faster than `SEC-237`'s 400 ms floor.
 */

let google: GoogleStub;
const createdAdminUserIds: string[] = [];

/**
 * Every Google subject this file names. `START_PER_SUB` is ten an hour and its window survives
 * the process, so the fixed subjects have to be cleared around the run — and ONLY these, because
 * the spec files in this project run in parallel.
 */
const SUBS_USED = [
  ALLOWLISTED_ACTIVE_SUB,
  ALLOWLISTED_NO_ROW_SUB,
  ALLOWLISTED_INACTIVE_SUB,
  '30e-not-on-the-list',
  '30e-was-never-on-the-list',
];

/**
 * ONE stub, and therefore ONE key pair, for the whole file. This is not tidiness: `jose`'s
 * `createRemoteJWKSet` caches Google's keys per `kid` at module scope, so a spec that generated a
 * fresh key pair per test would have every case after the first fail on the SIGNATURE — which
 * looks exactly like a working denial and would have silently hollowed out every assertion below.
 */
beforeAll(async () => {
  await deleteTestSignInAttempts(SUBS_USED);
  google = await installGoogleStub();
});

afterAll(async () => {
  google.restore();
  await deleteOidcFixtures(createdAdminUserIds);
  await deleteTestSignInAttempts(SUBS_USED);
  await closeConsolePools();
});

/**
 * `ADM-021`'s two conditions, satisfied the shortest honest way (phase 31c §2.4). Enrolling two
 * real passkeys is `tests/actions/admin-auth.test.ts`'s job; here the point is only that the
 * SAME cookie that was walled a moment ago opens the locked room once the wall comes down.
 */
async function completeSetupFor(adminUserId: string): Promise<void> {
  const { consoleDatabase } = await import('../../apps/console/src/server/database');
  const { sql } = await import('drizzle-orm');
  const { newId } = await import('@repo/core');

  for (let index = 0; index < 2; index += 1) {
    await consoleDatabase.db.execute(sql`
      INSERT INTO "AdminCredential" ("id", "adminUserId", "credentialId", "publicKey", "signCount")
      VALUES (${newId()}, ${adminUserId}, ${`oidc-fixture-${newId()}`}, ${'fixture'}, ${0})
    `);
  }
  await consoleDatabase.db.execute(
    sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
  );
}

/** The reference 404: the catch-all's answer to a path that does not exist. */
async function referenceNotFound() {
  return snapshotResponse(await unmatchedGet());
}

async function expectTheGenericNotFound(response: Response, elapsedMs: number): Promise<void> {
  const actual = await snapshotResponse(response);
  const reference = await referenceNotFound();

  expect(actual.status).toBe(404);
  // Never a redirect, never a 429, never a different status.
  expect([302, 303, 307, 308, 429]).not.toContain(response.status);
  expect(actual.body).toBe(reference.body);
  expect(actual.headers).toStrictEqual(reference.headers);
  // SEC-213: not one `Set-Cookie`, of any name, on any denial.
  expect(response.headers.getSetCookie()).toStrictEqual([]);
  expect(response.headers.get('retry-after')).toBeNull();
  expect(elapsedMs).toBeGreaterThan(ADMIN_TIMING_FLOOR_MS);
}

/** Starts a flow the way `/signin`'s button does, and opens the cookie it set. */
async function startFlow(ip: string) {
  const started = await startPost(startRequest(ip));
  const flowCookie = flowCookieValueFrom(started);
  return { flowCookie, flow: await openFlowCookie(flowCookie) };
}

/**
 * A complete, honest round trip: start → Google signs an ID token for `sub` → callback.
 * `overrides` lets one case break exactly one thing and change nothing else.
 */
async function completeFlow(input: {
  sub: string;
  ip: string;
  state?: string | undefined;
  omitState?: boolean;
  nonce?: string;
  issuer?: string;
  audience?: string;
  expiresInSeconds?: number;
  wrongKey?: boolean;
  failExchange?: boolean;
  omitFlowCookie?: boolean;
}): Promise<{ response: Response; ms: number }> {
  const { flowCookie, flow } = await startFlow(input.ip);

  const claims = { sub: input.sub, nonce: input.nonce ?? flow.nonce };
  google.setIdToken(
    input.wrongKey === true
      ? await google.signWithWrongKey(claims)
      : await google.signIdToken({
          ...claims,
          ...(input.issuer === undefined ? {} : { issuer: input.issuer }),
          ...(input.audience === undefined ? {} : { audience: input.audience }),
          ...(input.expiresInSeconds === undefined
            ? {}
            : { expiresInSeconds: input.expiresInSeconds }),
        }),
  );
  if (input.failExchange === true) google.failNextExchange();

  const request = callbackRequest({
    code: 'authorization-code-from-google',
    state: input.omitState === true ? undefined : (input.state ?? flow.state),
    flowCookie: input.omitFlowCookie === true ? undefined : flowCookie,
    ip: input.ip,
  });

  const startedAt = Date.now();
  const response = await callbackGet(request);
  return { response, ms: Date.now() - startedAt };
}

describe('the environment this spec runs in', () => {
  it('given the first import, when the console env is parsed, then Google is configured and the allowlist is known', () => {
    expect(env.GOOGLE_CLIENT_ID).toBe(CONFIGURED_CLIENT_ID);
    expect([...env.ADMIN_GOOGLE_SUBJECT_ALLOWLIST]).toContain(ALLOWLISTED_ACTIVE_SUB);
    expect([...env.ADMIN_GOOGLE_SUBJECT_ALLOWLIST]).not.toContain('30e-not-on-the-list');
  });
});

describe('a Google account that is not on the allowlist (AC 1, AC 6)', () => {
  it('given a complete, honest OAuth flow, when the sub is not allowlisted, then the answer is the generic 404 — no cookie, no AdminUser row, one audit row carrying { sub, reason } and no email', async () => {
    const ip = uniqueTestIp();
    const { response, ms } = await completeFlow({ sub: '30e-not-on-the-list', ip });

    await expectTheGenericNotFound(response, ms);
    expect(await countAdminUsersForSub('30e-not-on-the-list')).toBe(0);

    const rows = await auditRowsForIp(ip);
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row?.action).toBe(ADMIN_SIGN_IN_REJECTED_ACTION);
    expect(row?.actorType).toBe('SYSTEM');
    expect(row?.actorId).toBeNull();
    expect(row?.mode).toBe('SYSTEM');
    expect(row?.entityType).toBe('AdminUser');
    // No AdminUser exists for this sub, so canon entity 35's `uuid NOT NULL` takes the nil UUID.
    expect(row?.entityId).toBe(NIL_UUID);
    expect(row?.afterJson).toStrictEqual({ sub: '30e-not-on-the-list', reason: 'NOT_ALLOWLISTED' });
    expect(row?.beforeJson).toBeNull();
    // The whole row, serialised: no email, no token, no state, no code, anywhere in it.
    const serialised = JSON.stringify(row).toLowerCase();
    expect(serialised).not.toContain('@');
    expect(serialised).not.toContain('email');
    expect(serialised).not.toContain('authorization-code-from-google');
  });
});

describe('an allowlisted sub with no AdminUser row (AC 2)', () => {
  it('given gate 1 passes and gate 2 has nothing to find, then the same 404, no row is created, and one audit row says NO_ADMIN_USER', async () => {
    const ip = uniqueTestIp();
    const { response, ms } = await completeFlow({ sub: ALLOWLISTED_NO_ROW_SUB, ip });

    await expectTheGenericNotFound(response, ms);
    // §3: no AdminUser row is created on ANY path — least of all this "helpful" one.
    expect(await countAdminUsersForSub(ALLOWLISTED_NO_ROW_SUB)).toBe(0);

    const rows = await auditRowsForIp(ip);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.afterJson).toStrictEqual({
      sub: ALLOWLISTED_NO_ROW_SUB,
      reason: 'NO_ADMIN_USER',
    });
    expect(rows[0]?.entityId).toBe(NIL_UUID);
  });
});

describe('an allowlisted sub whose AdminUser row is deactivated (AC 2, AC 4)', () => {
  it('given isActive = false, then the same 404, and the audit row names the matched row', async () => {
    const ip = uniqueTestIp();
    const adminUserId = await insertAdminUserFor(ALLOWLISTED_INACTIVE_SUB, false);
    createdAdminUserIds.push(adminUserId);

    const { response, ms } = await completeFlow({ sub: ALLOWLISTED_INACTIVE_SUB, ip });

    await expectTheGenericNotFound(response, ms);
    // Still exactly the one row a human inserted — the door created nothing.
    expect(await countAdminUsersForSub(ALLOWLISTED_INACTIVE_SUB)).toBe(1);

    const rows = await auditRowsForIp(ip);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.afterJson).toStrictEqual({
      sub: ALLOWLISTED_INACTIVE_SUB,
      reason: 'INACTIVE_ADMIN_USER',
    });
    // The row EXISTS here, so `entityId` points at it rather than at the nil UUID.
    expect(rows[0]?.entityId).toBe(adminUserId);
  });
});

describe('the unauthenticated failures — nobody proved who they were (AC 5, SEC-228)', () => {
  it('given a forged state, then the generic 404 and NO audit row', async () => {
    const ip = uniqueTestIp();
    const { response, ms } = await completeFlow({
      sub: ALLOWLISTED_ACTIVE_SUB,
      ip,
      state: 'a-state-nobody-issued',
    });
    await expectTheGenericNotFound(response, ms);
    expect(await auditRowsForIp(ip)).toHaveLength(0);
  });

  it('given no state parameter at all, then the generic 404 and NO audit row', async () => {
    const ip = uniqueTestIp();
    const { response, ms } = await completeFlow({
      sub: ALLOWLISTED_ACTIVE_SUB,
      ip,
      omitState: true,
    });
    await expectTheGenericNotFound(response, ms);
    expect(await auditRowsForIp(ip)).toHaveLength(0);
  });

  it('given no flow cookie, then the generic 404 and NO audit row', async () => {
    const ip = uniqueTestIp();
    const { response, ms } = await completeFlow({
      sub: ALLOWLISTED_ACTIVE_SUB,
      ip,
      omitFlowCookie: true,
    });
    await expectTheGenericNotFound(response, ms);
    expect(await auditRowsForIp(ip)).toHaveLength(0);
  });

  it('given a flow cookie whose signature has been tampered with, then the generic 404', async () => {
    const ip = uniqueTestIp();
    const { flowCookie, flow } = await startFlow(ip);
    google.setIdToken(await google.signIdToken({ sub: ALLOWLISTED_ACTIVE_SUB, nonce: flow.nonce }));

    const tampered = `${flowCookie.slice(0, -1)}${flowCookie.endsWith('A') ? 'B' : 'A'}`;
    const startedAt = Date.now();
    const response = await callbackGet(
      callbackRequest({ code: 'c', state: flow.state, flowCookie: tampered, ip }),
    );
    await expectTheGenericNotFound(response, Date.now() - startedAt);
    expect(await auditRowsForIp(ip)).toHaveLength(0);
  });

  it('given a code Google refuses to exchange (a replay), then the generic 404 and NO audit row', async () => {
    const ip = uniqueTestIp();
    const { response, ms } = await completeFlow({
      sub: ALLOWLISTED_ACTIVE_SUB,
      ip,
      failExchange: true,
    });
    await expectTheGenericNotFound(response, ms);
    expect(await auditRowsForIp(ip)).toHaveLength(0);
  });

  it('given a bad nonce, then the generic 404 and NO audit row', async () => {
    const ip = uniqueTestIp();
    const { response, ms } = await completeFlow({
      sub: ALLOWLISTED_ACTIVE_SUB,
      ip,
      nonce: 'a-nonce-from-another-flow',
    });
    await expectTheGenericNotFound(response, ms);
    expect(await auditRowsForIp(ip)).toHaveLength(0);
  });

  it('given a bad signature, then the generic 404 and NO audit row', async () => {
    const ip = uniqueTestIp();
    const { response, ms } = await completeFlow({
      sub: ALLOWLISTED_ACTIVE_SUB,
      ip,
      wrongKey: true,
    });
    await expectTheGenericNotFound(response, ms);
    expect(await auditRowsForIp(ip)).toHaveLength(0);
  });

  it('given an expired exp, then the generic 404 and NO audit row', async () => {
    const ip = uniqueTestIp();
    const { response, ms } = await completeFlow({
      sub: ALLOWLISTED_ACTIVE_SUB,
      ip,
      expiresInSeconds: -60,
    });
    await expectTheGenericNotFound(response, ms);
    expect(await auditRowsForIp(ip)).toHaveLength(0);
  });

  it('given a wrong issuer, then the generic 404', async () => {
    const ip = uniqueTestIp();
    const { response, ms } = await completeFlow({
      sub: ALLOWLISTED_ACTIVE_SUB,
      ip,
      issuer: 'https://accounts.evil.test',
    });
    await expectTheGenericNotFound(response, ms);
    expect(await auditRowsForIp(ip)).toHaveLength(0);
  });

  it('given a token minted for another OAuth client, then the generic 404', async () => {
    const ip = uniqueTestIp();
    const { response, ms } = await completeFlow({
      sub: ALLOWLISTED_ACTIVE_SUB,
      ip,
      audience: 'someone-elses-client-id.apps.googleusercontent.com',
    });
    await expectTheGenericNotFound(response, ms);
    expect(await auditRowsForIp(ip)).toHaveLength(0);
  });
});

describe('the allowlisted, active owner (AC 3, AC 6)', () => {
  it('given both gates pass, then a session is minted, one admin.signIn row is written, the cookie is set and the browser is sent to /', async () => {
    const ip = uniqueTestIp();
    const adminUserId = await insertAdminUserFor(ALLOWLISTED_ACTIVE_SUB, true);
    createdAdminUserIds.push(adminUserId);

    const { response } = await completeFlow({ sub: ALLOWLISTED_ACTIVE_SUB, ip });

    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/');

    // AC 11: the full 30a header set rides on this response too — the ALLOW redirect is the one
    // console response that is neither the frozen 404 nor the start route's 303, so nothing else
    // in the suite would notice if it lost them.
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(response.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(response.headers.get('permissions-policy')).toBe(PERMISSIONS_POLICY_VALUE);
    expect(response.headers.get('strict-transport-security')).toContain('max-age=');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    // SEC-223 / SEC-265: no CORS header on the admin origin, on any response.
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    // Even on ALLOW, no row is created — the one that exists is the one a human inserted.
    expect(await countAdminUsersForSub(ALLOWLISTED_ACTIVE_SUB)).toBe(1);

    // The cookie: `__Host-`, HttpOnly, Secure, SameSite=Strict, Path=/, and NO Domain.
    const cookies = response.headers.getSetCookie();
    const sessionCookie = cookies.find((c) => c.startsWith(`${ADMIN_SESSION_COOKIE}=`)) ?? '';
    expect(sessionCookie).toContain('HttpOnly');
    expect(sessionCookie).toContain('Secure');
    expect(sessionCookie).toContain('SameSite=Strict');
    expect(sessionCookie).toContain('Path=/');
    expect(sessionCookie).not.toContain('Domain');
    // The spent flow cookie is cleared on this path — the only path allowed to set cookies.
    expect(cookies.some((c) => c.startsWith(`${OIDC_FLOW_COOKIE}=;`))).toBe(true);

    const rawToken = sessionCookie.slice(ADMIN_SESSION_COOKIE.length + 1).split(';')[0] ?? '';
    // The raw token is NOT in the table — only its SHA-256 is.
    expect(await countSessionsWithTokenHash(rawToken)).toBe(0);
    expect(await countSessionsWithTokenHash(await hashAdminSessionToken(rawToken))).toBe(1);

    const rows = await readSessionRows(adminUserId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.subjectType).toBe('ADMIN');
    expect(rows[0]?.mode).toBe('OWNER_CONSOLE');
    // §1.1 A / FLOW-ADM-01: Google has passed, the passkey has not. Phase 31 upgrades this row.
    // Phase 31b: `stepUpAt` is `core/authz`'s PER-CLASS map and starts EMPTY. The sign-in
    // assertion writes no step-up entry at all (`SEC-231`) — only `admin.stepUp(actionClass)`
    // ever does, in 31c.
    expect(rows[0]?.factorsJson).toStrictEqual({ google: true, passkey: false, stepUpAt: {} });
    const expiresAt = Date.parse(rows[0]?.expiresAt ?? '');
    const ttlMinutes = (expiresAt - Date.now()) / 60_000;
    expect(ttlMinutes).toBeGreaterThan(env.ADMIN_SESSION_TTL_MINUTES - 5);
    expect(ttlMinutes).toBeLessThanOrEqual(env.ADMIN_SESSION_TTL_MINUTES);

    // Exactly one ledger row, and it is the sign-in.
    const audit = await auditRowsForIp(ip);
    expect(audit).toHaveLength(1);
    expect(audit[0]?.action).toBe(ADMIN_SIGN_IN_ACTION);
    expect(audit[0]?.actorType).toBe('OWNER');
    expect(audit[0]?.actorId).toBe(adminUserId);
    expect(audit[0]?.mode).toBe('CONSOLE');
    expect(audit[0]?.entityId).toBe(adminUserId);
    expect(audit[0]?.afterJson).toBeNull();
    expect(JSON.stringify(audit[0]).toLowerCase()).not.toContain('@');

    // SEC-ADM-06: the owner can see when and from where she last signed in.
    const adminUser = await readAdminUser(adminUserId);
    expect(adminUser.lastSignInIp).toBe(ip);
    expect(adminUser.lastSignInAt).not.toBeNull();

    // And the cookie really works — but phase 31c put `ADM-021`'s wall in front of the Console,
    // and phase 34a moved that wall into the `(console)` gate. A brand-new owner has no passkey
    // and no acknowledged codes, so the gate answers `setup`, which is exactly AC-02.1. The cookie
    // IS valid — the gate is not `not-found`.
    const walled = await consoleAccess(rawToken);
    expect(walled.kind).toBe('setup');
    if (walled.kind === 'setup') expect(walled.path).toBe('/setup');

    // With setup complete, the same cookie is a live, valid session — but this is a GOOGLE-ONLY
    // session (the callback minted `passkey: false`), so `deriveMode` makes it a VISITOR and the
    // shell is not open to it. She asserts her passkey (phase 31c) to lift the factor; until then
    // the gate is `forbidden`, not the shell. That the cookie itself resolves proves it works.
    await completeSetupFor(adminUserId);
    expect(await resolveAdminSession(rawToken)).not.toBeNull();
    const afterSetup = await consoleAccess(rawToken);
    expect(afterSetup.kind).toBe('forbidden');
  });

  it('given the sub is then removed from the allowlist, when the same account signs in again, then the door is a 404 (AC 4 — either gate alone revokes)', async () => {
    const ip = uniqueTestIp();
    // Gate 1 alone: the row stays active; the sub is simply not on the list this time.
    const { response, ms } = await completeFlow({ sub: '30e-was-never-on-the-list', ip });
    await expectTheGenericNotFound(response, ms);
    const rows = await auditRowsForIp(ip);
    expect(rows[0]?.afterJson).toStrictEqual({
      sub: '30e-was-never-on-the-list',
      reason: 'NOT_ALLOWLISTED',
    });
  });
});

describe('every other method on the callback route', () => {
  it.each([
    ['POST', callbackPost],
    ['HEAD', callbackHead],
    ['PUT', callbackPut],
    ['PATCH', callbackPatch],
    ['DELETE', callbackDelete],
  ])('given a %s, then the generic 404', async (_method, handler) => {
    const startedAt = Date.now();
    const response = await handler();
    await expectTheGenericNotFound(response, Date.now() - startedAt);
  });

  it('given the reference path itself, then two catch-all 404s are byte-identical', async () => {
    const a = await referenceNotFound();
    const b = await referenceNotFound();
    expect(a.body).toBe(b.body);
    expect(a.headers).toStrictEqual(b.headers);
  });
});
