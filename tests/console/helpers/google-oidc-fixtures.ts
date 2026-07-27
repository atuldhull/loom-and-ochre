import { newId } from '@repo/core';
import { inArray, sql } from 'drizzle-orm';
import { SignJWT, exportJWK, generateKeyPair, type JWK } from 'jose';

import { adminSignInAttempt } from '@repo/db/schema';

import { consoleDatabase } from '../../../apps/console/src/server/database';
import {
  GOOGLE_ISSUER,
  GOOGLE_JWKS_URI,
  GOOGLE_TOKEN_ENDPOINT,
  OIDC_FLOW_COOKIE,
  openFlow,
  type OidcFlow,
} from '../../../apps/console/src/server/oidc';

import { CONFIGURED_CLIENT_ID, CONFIGURED_CLIENT_SECRET } from './configure-google-env';

/**
 * A STUBBED GOOGLE, and the database fixtures the phase-30e specs share (phase 30e §6).
 *
 * The stub replaces `globalThis.fetch` for exactly two URLs — Google's token endpoint and
 * Google's JWKS — and nothing else. **The ID tokens it issues are really signed and the
 * verification under test is really `jose`**: the specs generate an RS256 key pair, serve the
 * public half as a JWKS, and sign tokens with the private half. A "bad signature" case therefore
 * means a genuinely wrong signature over a real JWT, not a mocked-out boolean.
 *
 * Nothing about the ALLOWLIST, the GATE, the LIMITER, the SESSION or the LEDGER is stubbed. Those
 * run against the real modules and the real Postgres from `docker-compose.dev.yml`.
 */

/** The `aud` every issued token carries — the same value `configure-google-env` set as the client. */
export const TEST_CLIENT_ID = CONFIGURED_CLIENT_ID;
export const TEST_CLIENT_SECRET = CONFIGURED_CLIENT_SECRET;

const KEY_ID = 'phase-30e-test-key';

export type GoogleStub = {
  /** Signs a real RS256 ID token with the JWKS key. Every claim is overridable. */
  signIdToken(claims: {
    sub: string;
    nonce: string;
    issuer?: string;
    audience?: string;
    expiresInSeconds?: number;
  }): Promise<string>;
  /** Signs with a DIFFERENT key carrying the SAME `kid` — a genuinely invalid signature. */
  signWithWrongKey(claims: { sub: string; nonce: string }): Promise<string>;
  /** Signs an arbitrary claim set with the JWKS key — for the malformed-claims cases. */
  signCustomClaims(claims: Record<string, unknown>): Promise<string>;
  /** Makes the next token exchange fail, as Google does for a replayed or mismatched code. */
  failNextExchange(): void;
  /** The ID token the token endpoint will return. */
  setIdToken(idToken: string): void;
  /** The bodies the token endpoint received, so a spec can assert the PKCE verifier was sent. */
  exchanges: URLSearchParams[];
  restore(): void;
};

/** The URL a `fetch` call is aimed at, whichever of the three argument shapes it used. */
export function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** The form-encoded body of a `fetch` init, or an empty string. Never `[object Object]`. */
export function formBody(init: RequestInit | undefined): string {
  const body = init?.body;
  return typeof body === 'string' ? body : '';
}

export async function installGoogleStub(): Promise<GoogleStub> {
  const good = await generateKeyPair('RS256', { extractable: true });
  const wrong = await generateKeyPair('RS256', { extractable: true });
  const publicJwk: JWK = { ...(await exportJWK(good.publicKey)), kid: KEY_ID, alg: 'RS256' };

  const originalFetch = globalThis.fetch;
  const state = { idToken: '', failNext: false };
  const exchanges: URLSearchParams[] = [];

  async function sign(key: CryptoKey, claims: Record<string, unknown>, expiresAt: number) {
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: KEY_ID })
      .setIssuedAt()
      .setExpirationTime(expiresAt)
      .sign(key);
  }

  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = requestUrl(input);

    if (url === GOOGLE_JWKS_URI) {
      return Promise.resolve(
        new Response(JSON.stringify({ keys: [publicJwk] }), {
          status: 200,
          headers: { 'content-type': 'application/jwk-set+json' },
        }),
      );
    }

    if (url === GOOGLE_TOKEN_ENDPOINT) {
      exchanges.push(new URLSearchParams(formBody(init)));
      if (state.failNext) {
        state.failNext = false;
        return Promise.resolve(
          new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ id_token: state.idToken, token_type: 'Bearer' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    }

    // Anything else is a spec reaching the real internet, which is a bug in the spec.
    throw new Error(`unexpected fetch in a phase-30e spec: ${url}`);
  }) satisfies (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

  const nowSeconds = () => Math.floor(Date.now() / 1000);

  return {
    signIdToken: (claims) =>
      sign(
        good.privateKey,
        {
          iss: claims.issuer ?? GOOGLE_ISSUER,
          aud: claims.audience ?? TEST_CLIENT_ID,
          sub: claims.sub,
          nonce: claims.nonce,
        },
        nowSeconds() + (claims.expiresInSeconds ?? 600),
      ),
    signWithWrongKey: (claims) =>
      sign(
        wrong.privateKey,
        { iss: GOOGLE_ISSUER, aud: TEST_CLIENT_ID, sub: claims.sub, nonce: claims.nonce },
        nowSeconds() + 600,
      ),
    signCustomClaims: (claims) =>
      sign(
        good.privateKey,
        { iss: GOOGLE_ISSUER, aud: TEST_CLIENT_ID, ...claims },
        nowSeconds() + 600,
      ),
    failNextExchange: () => {
      state.failNext = true;
    },
    setIdToken: (idToken: string) => {
      state.idToken = idToken;
    },
    exchanges,
    restore: () => {
      globalThis.fetch = originalFetch;
    },
  };
}

/**
 * A unique client address per request. Every bucket in the sign-in limiter is keyed on the IP,
 * and the phase's numbers are small (3 rejected completions an hour), so a spec that reused one
 * address would start measuring the limiter instead of the thing it came to measure.
 */
const usedTestIps: string[] = [];

export function uniqueTestIp(): string {
  const bytes = new Uint8Array(3);
  crypto.getRandomValues(bytes);
  // 10.0.0.0/8 — private, never routable, and 16 million of them, which is enough that no two
  // samples in a run collide.
  const ip = `10.${String(bytes[0] ?? 0)}.${String(bytes[1] ?? 0)}.${String(bytes[2] ?? 0)}`;
  usedTestIps.push(ip);
  return ip;
}

/** Builds the request a browser would send back from Google. */
export function callbackRequest(input: {
  code: string;
  state?: string | undefined;
  flowCookie?: string | undefined;
  ip: string;
  userAgent?: string;
}): Request {
  const url = new URL('http://localhost:3001/api/admin/oidc/callback');
  url.searchParams.set('code', input.code);
  if (input.state !== undefined) url.searchParams.set('state', input.state);

  const headers = new Headers({
    'x-vercel-forwarded-for': input.ip,
    'user-agent': input.userAgent ?? 'phase-30e-spec',
  });
  if (input.flowCookie !== undefined) {
    headers.set('cookie', `${OIDC_FLOW_COOKIE}=${input.flowCookie}`);
  }
  return new Request(url, { method: 'GET', headers });
}

/** Builds the request `/signin`'s button sends. */
export function startRequest(ip: string): Request {
  return new Request('http://localhost:3001/api/admin/oidc/start', {
    method: 'POST',
    headers: { 'x-vercel-forwarded-for': ip },
  });
}

/** The flow cookie value out of a `Set-Cookie` header, plus what it actually contains. */
export function flowCookieValueFrom(response: Response): string {
  const header = response.headers.getSetCookie().find((c) => c.startsWith(`${OIDC_FLOW_COOKIE}=`));
  if (header === undefined) throw new Error('no flow cookie on the start response');
  return header.slice(OIDC_FLOW_COOKIE.length + 1).split(';')[0] ?? '';
}

export async function openFlowCookie(value: string): Promise<OidcFlow> {
  const flow = await openFlow(value);
  if (flow === null) throw new Error('the flow cookie did not open');
  return flow;
}

// -----------------------------------------------------------------------------------------------
// Database fixtures
// -----------------------------------------------------------------------------------------------

/** An `AdminUser` row, inserted the way a human would (phase 30e §3: nothing in the app does). */
export async function insertAdminUserFor(
  googleSubject: string,
  isActive: boolean,
): Promise<string> {
  // `googleSubject` is UNIQUE; a run that died before its cleanup must not poison the next one.
  await consoleDatabase.dbUnpooled.execute(
    sql`DELETE FROM "Session" WHERE "subjectId" IN
        (SELECT "id" FROM "AdminUser" WHERE "googleSubject" = ${googleSubject})`,
  );
  await consoleDatabase.dbUnpooled.execute(
    sql`DELETE FROM "AdminUser" WHERE "googleSubject" = ${googleSubject}`,
  );

  const adminUserId = newId();
  await consoleDatabase.db.execute(sql`
    INSERT INTO "AdminUser" ("id", "googleSubject", "email", "displayName", "isActive")
    VALUES (${adminUserId}, ${googleSubject}, ${`${adminUserId}@example.test`},
            ${'Phase 30e fixture'}, ${isActive})
  `);
  return adminUserId;
}

/**
 * How many `AdminUser` rows exist for one Google subject. **Not a global count**: the spec files
 * in this project run in parallel and each inserts its own fixtures, so a global count is a
 * flake. Per-subject is also the sharper claim — "signing in created no row for THIS person".
 */
export async function countAdminUsersForSub(googleSubject: string): Promise<number> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT count(*)::int AS "count" FROM "AdminUser" WHERE "googleSubject" = ${googleSubject}`,
  );
  return (result.rows[0] as { count: number }).count;
}

export type AuditRow = {
  action: string;
  actorType: string;
  actorId: string | null;
  mode: string;
  entityType: string;
  entityId: string;
  beforeJson: unknown;
  afterJson: unknown;
  reason: string | null;
  ip: string | null;
  userAgent: string | null;
};

/**
 * Every `AuditLog` row written from one client address. Keying on the IP is what lets a spec say
 * "exactly one row" without caring what else is in a shared development database.
 *
 * **These rows are never deleted, by this helper or by anything else.** `AuditLog` is append-only
 * at the database (migration 0003 revokes UPDATE and DELETE from every role and a trigger stops
 * the owner), so a spec that writes one has written it forever. That is the point of the table.
 */
export async function auditRowsForIp(ip: string): Promise<AuditRow[]> {
  const result = await consoleDatabase.db.execute(sql`
    SELECT "action", "actorType", "actorId", "mode", "entityType", "entityId",
           "beforeJson", "afterJson", "reason", "ip", "userAgent"
    FROM "AuditLog" WHERE "ip" = ${ip} ORDER BY "at"
  `);
  return result.rows as unknown as AuditRow[];
}

/** Sessions, `AdminSignInAttempt` counters and the `AdminUser` rows a spec created. */
export async function deleteOidcFixtures(adminUserIds: readonly string[]): Promise<void> {
  for (const adminUserId of adminUserIds) {
    await consoleDatabase.dbUnpooled.execute(
      sql`DELETE FROM "Session" WHERE "subjectId" = ${adminUserId}`,
    );
    // Phase 31c: `/` is behind `ADM-021`'s wall now, so one spec enrols two credentials to prove
    // the wall comes down. `AdminCredential.adminUserId` carries a real FK — children first.
    await consoleDatabase.dbUnpooled.execute(
      sql`DELETE FROM "AdminCredential" WHERE "adminUserId" = ${adminUserId}`,
    );
    await consoleDatabase.dbUnpooled.execute(
      sql`DELETE FROM "AdminUser" WHERE "id" = ${adminUserId}`,
    );
  }
}

/**
 * Removes ONLY the counter windows this run created — the buckets for every address
 * `uniqueTestIp()` handed out, plus the per-`sub` buckets for the fixed subject ids a spec names.
 *
 * **Never `DELETE … LIKE 'admin:signin:%'`.** These spec files run in parallel inside one Vitest
 * project, and a blanket delete wipes a sibling's half-exhausted bucket mid-assertion — which is
 * exactly how the "a breached completion writes no audit row" case first went green-then-red.
 */
export async function deleteTestSignInAttempts(subs: readonly string[] = []): Promise<void> {
  const keys = [
    ...usedTestIps.flatMap((ip) => [
      `admin:signin:START_PER_IP:${ip}`,
      `admin:signin:REJECTED_COMPLETION_PER_IP:${ip}`,
      `admin:signin:FAILED_ADMIN_LOGIN_BURST:${ip}`,
    ]),
    ...subs.map((sub) => `admin:signin:START_PER_SUB:${sub}`),
  ];
  if (keys.length === 0) return;

  // The query builder, not raw SQL: drizzle expands an interpolated array into a parameter LIST
  // (`($1, $2, …)`), which `= ANY(…)` will not accept. `inArray` emits the `IN` this wants.
  await consoleDatabase.dbUnpooled
    .delete(adminSignInAttempt)
    .where(inArray(adminSignInAttempt.bucketKey, keys));
}

export async function readAdminUser(
  adminUserId: string,
): Promise<{ lastSignInAt: string | null; lastSignInIp: string | null; isActive: boolean }> {
  const result = await consoleDatabase.db.execute(sql`
    SELECT "lastSignInAt", "lastSignInIp", "isActive" FROM "AdminUser" WHERE "id" = ${adminUserId}
  `);
  return result.rows[0] as unknown as {
    lastSignInAt: string | null;
    lastSignInIp: string | null;
    isActive: boolean;
  };
}
