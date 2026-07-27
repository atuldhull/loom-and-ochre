// FIRST IMPORT, DELIBERATELY. `apps/console/src/env.ts` parses `process.env` once, at import;
// this side-effecting module is what hands it a configured Google client, and it only works if
// it runs first. The first test below asserts that it did.
import './helpers/configure-google-env';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PERMISSIONS_POLICY_VALUE } from '@repo/core/security';

import { GET as unmatchedGet } from '../../apps/console/src/app/[...unmatched]/route';
import {
  GET as startGet,
  POST as startPost,
  PUT as startPut,
} from '../../apps/console/src/app/api/admin/oidc/start/route';
import { env } from '../../apps/console/src/env';
import { ADMIN_TIMING_FLOOR_MS } from '../../apps/console/src/server/not-found-response';
import {
  GOOGLE_AUTHORIZATION_ENDPOINT,
  OIDC_FLOW_COOKIE,
  OIDC_FLOW_TTL_SECONDS,
  OIDC_SCOPE,
  pkceChallengeS256,
} from '../../apps/console/src/server/oidc';
import { ADMIN_SESSION_COOKIE } from '../../apps/console/src/server/session';

import { closeConsolePools, snapshotResponse } from './helpers/admin-session-fixtures';
import {
  TEST_CLIENT_ID,
  TEST_CLIENT_SECRET,
  deleteTestSignInAttempts,
  flowCookieValueFrom,
  openFlowCookie,
  startRequest,
  uniqueTestIp,
} from './helpers/google-oidc-fixtures';

/**
 * Phase 30e §6 — `POST /api/admin/oidc/start`, the door's handle.
 *
 * The limiter behind this route is REAL: the counter tiers are the console's own Upstash (absent
 * locally, so it falls through) and the real Postgres `AdminSignInAttempt` table. Every case
 * below therefore uses a fresh client address, or it would be measuring `SEC-235` instead of the
 * redirect.
 */

beforeAll(async () => {
  await deleteTestSignInAttempts();
});

afterAll(async () => {
  await deleteTestSignInAttempts();
  await closeConsolePools();
});

describe('the environment this spec runs in', () => {
  it('given the first import, when the console env is parsed, then Google is configured', () => {
    expect(env.GOOGLE_CLIENT_ID).toBe(TEST_CLIENT_ID);
    expect(env.GOOGLE_CLIENT_SECRET).toBe(TEST_CLIENT_SECRET);
  });
});

describe('POST /api/admin/oidc/start', () => {
  it('given a fresh IP, when the button is posted, then it 303s to Google with PKCE, state, nonce, an exact redirect_uri and prompt=select_account', async () => {
    const response = await startPost(startRequest(uniqueTestIp()));

    expect(response.status).toBe(303);

    const location = new URL(response.headers.get('location') ?? '');
    expect(`${location.origin}${location.pathname}`).toBe(GOOGLE_AUTHORIZATION_ENDPOINT);
    expect(location.searchParams.get('client_id')).toBe(TEST_CLIENT_ID);
    expect(location.searchParams.get('response_type')).toBe('code');
    expect(location.searchParams.get('scope')).toBe(OIDC_SCOPE);
    expect(location.searchParams.get('prompt')).toBe('select_account');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');

    // SEC-214: an EXACT redirect_uri built from ADMIN_ORIGIN. No wildcard, nothing from the
    // request, no `?next=`.
    expect(location.searchParams.get('redirect_uri')).toBe(
      `${env.ADMIN_ORIGIN}/api/admin/oidc/callback`,
    );

    const flow = await openFlowCookie(flowCookieValueFrom(response));
    expect(location.searchParams.get('state')).toBe(flow.state);
    expect(location.searchParams.get('nonce')).toBe(flow.nonce);
    // The VERIFIER never leaves us; only its S256 hash goes to Google (RFC 7636).
    expect(location.searchParams.get('code_challenge')).toBe(
      await pkceChallengeS256(flow.codeVerifier),
    );
    expect(location.searchParams.get('code_verifier')).toBeNull();
  });

  it('given a start, when the flow cookie is set, then it is __Host-, HttpOnly, Secure, SameSite=Lax and ten minutes', async () => {
    const response = await startPost(startRequest(uniqueTestIp()));
    const cookies = response.headers.getSetCookie();

    expect(cookies).toHaveLength(1);
    const cookie = cookies[0] ?? '';
    expect(cookie.startsWith(`${OIDC_FLOW_COOKIE}=`)).toBe(true);
    expect(OIDC_FLOW_COOKIE.startsWith('__Host-')).toBe(true);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain(`Max-Age=${String(OIDC_FLOW_TTL_SECONDS)}`);
    expect(OIDC_FLOW_TTL_SECONDS).toBe(600);
    // `__Host-` forbids a Domain attribute, and so does this cookie.
    expect(cookie).not.toContain('Domain');
    // The start route mints NO session. That is the callback's job, and only on ALLOW.
    expect(cookie).not.toContain(ADMIN_SESSION_COOKIE);
  });

  it('given a start, when the flow cookie is opened, then it carries three random values and NO identity', async () => {
    const response = await startPost(startRequest(uniqueTestIp()));
    const value = flowCookieValueFrom(response);
    const flow = await openFlowCookie(value);

    expect(Object.keys(flow).sort()).toStrictEqual(['codeVerifier', 'nonce', 'state']);
    // No sub, no email, no adminUserId, no role, no mode — it is not a session and cannot
    // become one. The three values are independent 32-byte CSPRNG draws.
    const serialised = JSON.stringify(flow).toLowerCase();
    for (const forbidden of ['sub', 'email', 'adminuser', 'role', 'mode', 'session']) {
      expect(serialised).not.toContain(forbidden);
    }
    expect(new Set([flow.state, flow.nonce, flow.codeVerifier]).size).toBe(3);
  });

  it('given two starts, when their flow cookies are compared, then nothing is reused', async () => {
    const first = await openFlowCookie(
      flowCookieValueFrom(await startPost(startRequest(uniqueTestIp()))),
    );
    const second = await openFlowCookie(
      flowCookieValueFrom(await startPost(startRequest(uniqueTestIp()))),
    );

    expect(first.state).not.toBe(second.state);
    expect(first.nonce).not.toBe(second.nonce);
    expect(first.codeVerifier).not.toBe(second.codeVerifier);
  });

  it('given the start route, when the response headers are read, then the full 30a header set is present and there is no CORS header', async () => {
    const response = await startPost(startRequest(uniqueTestIp()));
    const headers = response.headers;

    expect(headers.get('cache-control')).toBe('private, no-store');
    expect(headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(headers.get('permissions-policy')).toBe(PERMISSIONS_POLICY_VALUE);
    expect(headers.get('strict-transport-security')).toContain('max-age=');
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('every other method on the start route', () => {
  it('given a GET, when the route answers, then it is the generic 404 — same bytes, same headers, no cookie, past the floor', async () => {
    const startedAt = Date.now();
    const response = await startGet();
    const elapsed = Date.now() - startedAt;

    const actual = await snapshotResponse(response);
    const reference = await snapshotResponse(await unmatchedGet());

    expect(actual.status).toBe(404);
    expect(actual.body).toBe(reference.body);
    expect(actual.headers).toStrictEqual(reference.headers);
    expect(response.headers.getSetCookie()).toStrictEqual([]);
    expect(elapsed).toBeGreaterThan(ADMIN_TIMING_FLOOR_MS);
  });

  it('given a PUT, when the route answers, then it is the same 404', async () => {
    const actual = await snapshotResponse(await startPut());
    const reference = await snapshotResponse(await unmatchedGet());
    expect(actual.status).toBe(404);
    expect(actual.body).toBe(reference.body);
    expect(actual.headers).toStrictEqual(reference.headers);
  });
});
