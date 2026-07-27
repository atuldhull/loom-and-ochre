// FIRST IMPORT, DELIBERATELY — see `helpers/configure-google-env.ts`.
import './helpers/configure-google-env';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { env } from '../../apps/console/src/env';
import {
  ADMIN_OIDC_CALLBACK_PATH,
  adminRedirectUri,
  buildAuthorizationUrl,
  constantTimeEquals,
  exchangeCodeForIdToken,
  GOOGLE_AUTHORIZATION_ENDPOINT,
  GOOGLE_TOKEN_ENDPOINT,
  isGoogleConfigured,
  OIDC_FLOW_COOKIE,
  oidcFlowClearCookieHeader,
  oidcFlowSetCookieHeader,
  openFlow,
  pkceChallengeS256,
  randomFlowValue,
  readCookie,
  sealFlow,
  verifyGoogleIdToken,
} from '../../apps/console/src/server/oidc';

import {
  formBody,
  installGoogleStub,
  requestUrl,
  type GoogleStub,
} from './helpers/google-oidc-fixtures';

/**
 * Phase 30e — the OIDC mechanics, one function at a time.
 *
 * `tests/console/oidc-callback.test.ts` proves the door end to end; this file proves the pieces,
 * and above all the pieces' FAILURE branches. Everything below returns a value for a failure —
 * `null`, `false`, `undefined` — because on this path a failure is a business outcome and never
 * an exception (`_context.md`, Error handling).
 */

let google: GoogleStub;

beforeAll(async () => {
  google = await installGoogleStub();
});

afterAll(() => {
  google.restore();
});

describe('the configured client', () => {
  it('given a configured client id and secret, when asked, then Google is configured', () => {
    expect(isGoogleConfigured()).toBe(true);
  });

  it('given ADMIN_ORIGIN, when the redirect_uri is built, then it is exact and carries no query', () => {
    expect(adminRedirectUri()).toBe(`${env.ADMIN_ORIGIN}${ADMIN_OIDC_CALLBACK_PATH}`);
    expect(adminRedirectUri()).not.toContain('*');
    expect(adminRedirectUri()).not.toContain('?');
  });
});

describe('constantTimeEquals', () => {
  it('given equal strings, then true; given any difference — value, length, or both — then false', () => {
    expect(constantTimeEquals('abc', 'abc')).toBe(true);
    expect(constantTimeEquals('abc', 'abd')).toBe(false);
    expect(constantTimeEquals('abc', 'abcd')).toBe(false);
    expect(constantTimeEquals('', '')).toBe(true);
    expect(constantTimeEquals('', 'a')).toBe(false);
  });
});

describe('PKCE', () => {
  it('given RFC 7636 appendix B, when the verifier is hashed, then the published challenge comes back', async () => {
    // The RFC's own worked example — a pinned vector, so an "improvement" to the encoding
    // cannot silently change what we send Google.
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    expect(await pkceChallengeS256(verifier)).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('given two draws, when the random flow values are compared, then they are 43-character base64url and never equal', () => {
    const a = randomFlowValue();
    const b = randomFlowValue();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });
});

describe('the authorisation URL', () => {
  it('given a flow, when the URL is built, then it names Google, PKCE and prompt=select_account and carries no secret', () => {
    const url = new URL(buildAuthorizationUrl({ state: 's', nonce: 'n', codeChallenge: 'c' }));
    expect(`${url.origin}${url.pathname}`).toBe(GOOGLE_AUTHORIZATION_ENDPOINT);
    expect(url.searchParams.get('prompt')).toBe('select_account');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.toString()).not.toContain(env.GOOGLE_CLIENT_SECRET);
    expect(url.toString()).not.toContain(env.AUTH_SECRET);
  });
});

describe('the flow cookie', () => {
  const flow = { state: 'the-state', nonce: 'the-nonce', codeVerifier: 'the-verifier' };

  it('given a sealed flow, when it is opened, then the three values come back unchanged', async () => {
    expect(await openFlow(await sealFlow(flow))).toStrictEqual(flow);
  });

  it('given no cookie, when it is opened, then null', async () => {
    expect(await openFlow(undefined)).toBeNull();
  });

  it('given a value with no signature separator, when it is opened, then null', async () => {
    expect(await openFlow('no-separator-here')).toBeNull();
    expect(await openFlow('.only-a-signature')).toBeNull();
  });

  it('given a tampered signature, when it is opened, then null', async () => {
    const sealed = await sealFlow(flow);
    expect(await openFlow(`${sealed}x`)).toBeNull();
  });

  it('given a tampered payload, when it is opened, then null — the signature no longer matches', async () => {
    const sealed = await sealFlow(flow);
    const [payload, signature] = sealed.split('.');
    expect(await openFlow(`${String(payload)}A.${String(signature)}`)).toBeNull();
  });

  it('given a correctly signed payload that is not the flow shape, when it is opened, then null', async () => {
    // Signed by us, so the HMAC passes — and it is STILL refused, because Zod is the second gate.
    const emptyFieldFlow = await sealFlow({ state: '', nonce: 'y', codeVerifier: 'z' });
    expect(await openFlow(emptyFieldFlow)).toBeNull();
  });

  it('given the set and clear headers, then they agree on every attribute but the lifetime', () => {
    const set = oidcFlowSetCookieHeader('value');
    const clear = oidcFlowClearCookieHeader();
    for (const attribute of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) {
      expect(set).toContain(attribute);
      expect(clear).toContain(attribute);
    }
    expect(set).toContain('Max-Age=600');
    expect(clear).toContain('Max-Age=0');
    expect(set).not.toContain('Domain');
    expect(clear).not.toContain('Domain');
  });
});

describe('readCookie', () => {
  it('given no header, a missing name, a look-alike prefix or the exact name, then only the exact name matches', () => {
    expect(readCookie(null, OIDC_FLOW_COOKIE)).toBeUndefined();
    expect(readCookie('other=1', OIDC_FLOW_COOKIE)).toBeUndefined();
    expect(readCookie(`x${OIDC_FLOW_COOKIE}=1`, OIDC_FLOW_COOKIE)).toBeUndefined();
    expect(readCookie(`a=1; ${OIDC_FLOW_COOKIE}=abc; b=2`, OIDC_FLOW_COOKIE)).toBe('abc');
  });
});

describe('the token exchange', () => {
  // No `afterAll` restore here, deliberately: `withFetch` puts the previous `fetch` back after
  // every case, and a describe-scoped restore would put the REAL fetch back — silently breaking
  // the JWKS stub for the block below and making its "then null" cases pass for the wrong reason.
  async function withFetch(
    handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
    run: () => Promise<unknown>,
  ) {
    const previous = globalThis.fetch;
    globalThis.fetch = handler;
    try {
      await run();
    } finally {
      globalThis.fetch = previous;
    }
  }

  it('given a 400 from Google, then null — a replayed or mismatched code is not an admission', async () => {
    await withFetch(
      () => Promise.resolve(new Response('{"error":"invalid_grant"}', { status: 400 })),
      async () => {
        expect(await exchangeCodeForIdToken({ code: 'c', codeVerifier: 'v' })).toBeNull();
      },
    );
  });

  it('given a 200 whose body has no id_token, then null — Zod is the boundary', async () => {
    await withFetch(
      () => Promise.resolve(new Response('{"access_token":"a"}', { status: 200 })),
      async () => {
        expect(await exchangeCodeForIdToken({ code: 'c', codeVerifier: 'v' })).toBeNull();
      },
    );
  });

  it('given Google unreachable, then null — never a throw out of the door', async () => {
    await withFetch(
      () => Promise.reject(new Error('ECONNREFUSED')),
      async () => {
        expect(await exchangeCodeForIdToken({ code: 'c', codeVerifier: 'v' })).toBeNull();
      },
    );
  });

  it('given a good response, then the id_token, and the request carried the PKCE verifier and no other field leaked out', async () => {
    let seen: URLSearchParams | null = null;
    await withFetch(
      (input, init) => {
        expect(requestUrl(input)).toBe(GOOGLE_TOKEN_ENDPOINT);
        seen = new URLSearchParams(formBody(init));
        return Promise.resolve(
          new Response('{"id_token":"the-token","refresh_token":"never-read"}', { status: 200 }),
        );
      },
      async () => {
        expect(await exchangeCodeForIdToken({ code: 'the-code', codeVerifier: 'v' })).toBe(
          'the-token',
        );
      },
    );
    const body = seen as URLSearchParams | null;
    expect(body?.get('grant_type')).toBe('authorization_code');
    expect(body?.get('code_verifier')).toBe('v');
    expect(body?.get('redirect_uri')).toBe(adminRedirectUri());
  });
});

describe('the ID token', () => {
  it('given a token with no nonce claim at all, then null', async () => {
    const token = await google.signCustomClaims({ sub: 'someone' });
    expect(await verifyGoogleIdToken(token, { nonce: 'expected' })).toBeNull();
  });

  it('given a token whose nonce is not a string, then null', async () => {
    const token = await google.signCustomClaims({ sub: 'someone', nonce: 7 });
    expect(await verifyGoogleIdToken(token, { nonce: 'expected' })).toBeNull();
  });

  it('given a token with the right nonce but an empty sub, then null', async () => {
    const token = await google.signCustomClaims({ sub: '', nonce: 'expected' });
    expect(await verifyGoogleIdToken(token, { nonce: 'expected' })).toBeNull();
  });

  it('given a token that is not a JWT at all, then null', async () => {
    expect(await verifyGoogleIdToken('not.a.jwt', { nonce: 'expected' })).toBeNull();
  });

  it('given a well-formed, correctly signed token, then the sub', async () => {
    const token = await google.signIdToken({ sub: 'the-subject', nonce: 'expected' });
    expect(await verifyGoogleIdToken(token, { nonce: 'expected' })).toBe('the-subject');
  });
});
