import { evaluateAdminGate, type AdminGateResult } from '@repo/core/admin-auth';
import { createAdminUserStore } from '@repo/db/repositories/admin-user';
import { z } from 'zod';

import { env } from '../../../../../env';
import { adminAudit, createAdminAuditWriter } from '../../../../../server/audit';
import { consoleDatabase } from '../../../../../server/database';
import { genericAdminNotFound } from '../../../../../server/not-found-response';
import {
  ADMIN_OIDC_CALLBACK_PATH,
  constantTimeEquals,
  exchangeCodeForIdToken,
  OIDC_FLOW_COOKIE,
  oidcFlowClearCookieHeader,
  openFlow,
  readCookie,
  verifyGoogleIdToken,
} from '../../../../../server/oidc';
import {
  checkAdminSignInLimit,
  recordFailedAdminLoginBurst,
} from '../../../../../server/rate-limit';
import { requestIdentity, type RequestIdentity } from '../../../../../server/request-identity';
import { adminSecurityHeaders } from '../../../../../server/security-headers';
import { adminSessionSetCookieHeader, mintAdminSession } from '../../../../../server/session';

/**
 * `GET /api/admin/oidc/callback` — THE DOOR (phase 30e §2.2, §2.3, §2.4).
 *
 * **THE ORDER OF OPERATIONS BELOW IS THE REQUIREMENT, not an implementation detail.** Read the
 * numbered comments as the specification they are, and do not reorder them:
 *
 *   1. `startedAt`, the first line, before any DB or network call (`SEC-237`).
 *   2. the limiter, BEFORE anything is written. If it ran after the gate, a stranger with any
 *      throwaway Google account could pump unbounded, unprunable rows into an append-only,
 *      retained-forever ledger (`SEC-228`). **A breached completion writes ZERO `AuditLog` rows.**
 *   3. `state` against the flow cookie.  4. the PKCE token exchange.  5. the ID token against
 *      Google's JWKS.  6. the `sub`.  7. the per-`sub` limiter — now, and not before, because
 *      there is no trustworthy `sub` earlier.  8. the `AdminUser` row.  9. the two gates of D5.
 *
 * **EVERY DENIAL, FOR EVERY REASON, IS `genericAdminNotFound(startedAt)`**: the same status, the
 * same body bytes, the same header bytes, the same 400 ms floor, and **no `Set-Cookie` at all**
 * (`SEC-213`, `SEC-204`, `SEC-236`). Not allowlisted, no row, deactivated, forged `state`, bad
 * signature, expired token, rate-limited, database on fire — one shape. Nothing branches on the
 * reason except the ledger, and the ledger never leaves the server.
 *
 * `SEC-226` / CVE-2025-29927: every check below happens HERE, in the handler, on every call.
 * `proxy.ts` authorises nothing and reads no cookie.
 *
 * **§2.3 asks for the flow cookie to be cleared on a denial, and it is NOT cleared** — because
 * AC 1 and AC 2 require that a denial carry **no `Set-Cookie` header at all**, and a clearing
 * header is a `Set-Cookie`. `SEC-213` wins over the tidier housekeeping; the flow cookie expires
 * by itself in ten minutes, holds no identity, and is worthless without a matching `code`. It
 * IS cleared on the ALLOW path, which is the only path that may set cookies. (Flagged in the
 * phase report, per `_context.md` §9.)
 */
export const dynamic = 'force-dynamic';

/** A redirect the browser must follow with GET. */
const SEE_OTHER = 303;

/** The locked room. `/` is a route handler, not a page (phase 30a §1.1 H). */
const CONSOLE_ROOT_PATH = '/';

/**
 * Zod at the trust boundary (`_context.md` §6 rule 12). The object is built from exactly two
 * named parameters, so an unknown query key is stripped by construction and can never reach the
 * exchange. **Never a client-supplied `sub`, email, role or mode** — the only identifier this
 * handler trusts arrives inside a JWKS-verified ID token.
 */
const CallbackQuerySchema = z.object({
  code: z.string().min(1),
  state: z.string().min(1),
});

/**
 * The one denial. It increments `SEC-239`'s `FAILED_ADMIN_LOGIN_BURST` counter — a COUNTER and
 * nothing else in this phase; **phase 33** owns the owner alert that reads it, and no
 * `AlertEvent` row, email or alert pipeline exists here — and then returns the generic 404.
 *
 * It never writes an `AuditLog` row. The three gate rejections are the only completions that
 * earn one, and they write it themselves, above, before calling this.
 */
async function denyQuietly(startedAt: number, ip: string): Promise<Response> {
  await recordFailedAdminLoginBurst(ip);
  return genericAdminNotFound(startedAt);
}

export async function GET(request: Request): Promise<Response> {
  // 1. FIRST LINE, before any database or network call.
  const startedAt = Date.now();
  const identity = requestIdentity(request);

  // 2. The limiter, BEFORE anything is written (`SEC-228`). It fails closed (phase 30b).
  if ((await checkAdminSignInLimit('REJECTED_COMPLETION_PER_IP', identity.ip)) === 'DENY') {
    return denyQuietly(startedAt, identity.ip);
  }

  // 3. The query, then `state` against the flow cookie. An absent, malformed, unsigned or
  //    mismatched `state` is a completion nobody started — and, being unauthenticated, it
  //    writes no ledger row (`SEC-228`).
  const url = new URL(request.url);
  const query = CallbackQuerySchema.safeParse({
    code: url.searchParams.get('code'),
    state: url.searchParams.get('state'),
  });
  if (!query.success) return denyQuietly(startedAt, identity.ip);

  const flow = await openFlow(readCookie(request.headers.get('cookie'), OIDC_FLOW_COOKIE));
  if (flow === null) return denyQuietly(startedAt, identity.ip);
  if (!constantTimeEquals(flow.state, query.data.state)) {
    return denyQuietly(startedAt, identity.ip);
  }

  // 4. The token exchange, with the PKCE verifier from the flow cookie. A replayed `code` is
  //    refused by Google here, which is why this build needs no replay table of its own.
  const idToken = await exchangeCodeForIdToken({
    code: query.data.code,
    codeVerifier: flow.codeVerifier,
  });
  if (idToken === null) return denyQuietly(startedAt, identity.ip);

  // 5 + 6. Signature, `iss`, `aud`, `exp` and `nonce` — then, and only then, the `sub`.
  const sub = await verifyGoogleIdToken(idToken, { nonce: flow.nonce });
  if (sub === null) return denyQuietly(startedAt, identity.ip);

  // 7. Now the per-`sub` bucket: 10 / hour (`SEC-235`). Still no ledger row.
  if ((await checkAdminSignInLimit('START_PER_SUB', sub)) === 'DENY') {
    return denyQuietly(startedAt, identity.ip);
  }

  return decide(startedAt, identity, sub);
}

/**
 * 8, 9 and 10 — the `AdminUser` row, the two gates of D5, and the branch.
 *
 * The whole of it fails CLOSED: a database that cannot answer is not permission to enter, and a
 * 500 on this origin would be a second response shape, which is itself the oracle `SEC-236`
 * forbids.
 */
async function decide(
  startedAt: number,
  identity: RequestIdentity,
  sub: string,
): Promise<Response> {
  let gate: AdminGateResult;
  let adminUserId: string | null;

  try {
    // 8. BY `googleSubject` — the column, and it is UNIQUE. **No row is ever created here, on
    //    any path** (phase 30e §3): the store this file uses cannot insert one.
    const record = await createAdminUserStore(consoleDatabase.db).findByGoogleSubject(sub);
    adminUserId = record?.id ?? null;
    // 9. D5's two independent gates, decided by the one pure function in `core/`. The env
    //    allowlist is already a parsed, frozen list (`apps/console/src/env.ts` splits it once,
    //    at boot, so no authorisation decision has to split a string in the middle of itself).
    gate = evaluateAdminGate({
      sub,
      allowlist: env.ADMIN_GOOGLE_SUBJECT_ALLOWLIST,
      adminUser: record,
    });
  } catch {
    return denyQuietly(startedAt, identity.ip);
  }

  // 10a. DENY. Google authenticated this person, so the completion earns exactly one ledger row
  //      — `{ sub, reason }`, and **no email, ever**. A ledger we cannot write must not become a
  //      different response shape, so a failed write is swallowed: the answer was already 404.
  if (gate.outcome === 'DENY') {
    await adminAudit
      .writeAdminSignInRejected({
        sub,
        reason: gate.reason,
        adminUserId,
        ip: identity.ip,
        userAgent: identity.userAgent,
      })
      .catch(() => undefined);
    return denyQuietly(startedAt, identity.ip);
  }

  return admit(startedAt, identity, gate.adminUserId);
}

/**
 * 10b. ALLOW — the only path in this application that sets a session cookie (§2.4).
 *
 * **THE LEDGER IS WRITTEN BEFORE THE SESSION EXISTS.** `_context.md` §6 rule 8 says that if the
 * audit write fails, the mutation fails; §2.4 asks for one transaction around minting, auditing
 * and the `lastSignIn*` update. One transaction covering all three is not achievable without a
 * second session path, which §3 forbids: `mintAdminSession` (phase 30d) is bound to the
 * console's pool and takes no executor. So the order is inverted instead — audit row and
 * `lastSignIn*` update in ONE transaction, then the mint, then the cookie. A failure anywhere is
 * the generic 404, and the outcome is strictly stronger than the phase asked for: **no session
 * can exist that the ledger does not record**, and the cookie is only ever handed out after the
 * row is durable. The worst case is a recorded sign-in that never got a session — evidence of an
 * attempt, which is the safe side of canon §6 rule 8. (Flagged in the phase report.)
 *
 * `factorsJson.passkey` is `false` and that is correct (§1.1 A, `FLOW-ADM-01`): this session can
 * do nothing but read the locked room and sign out. Phase 31 upgrades the row.
 */
async function admit(
  startedAt: number,
  identity: RequestIdentity,
  adminUserId: string,
): Promise<Response> {
  try {
    await consoleDatabase.db.transaction(async (tx) => {
      await createAdminAuditWriter(tx).writeAdminSignIn({
        adminUserId,
        ip: identity.ip,
        userAgent: identity.userAgent,
      });
      await createAdminUserStore(tx).recordSignIn({
        adminUserId,
        at: new Date(),
        ip: identity.ip,
      });
    });

    // Phase 31b §2.1: the mint now also records the coarse city for `SEC-230`'s device list and
    // writes the `AlertEvent(NEW_DEVICE_SIGNIN)` row when the device is new. Both live inside
    // `mintAdminSession`, so there is still exactly ONE mint path and this handler is unchanged
    // in every other respect.
    const { rawToken } = await mintAdminSession({
      adminUserId,
      ip: identity.ip,
      userAgent: identity.userAgent,
      city: identity.city,
    });

    const headers = new Headers({
      // AC 11: the full 30a header set, on this response too.
      ...adminSecurityHeaders({ pathname: ADMIN_OIDC_CALLBACK_PATH, nonce: null }),
      location: CONSOLE_ROOT_PATH,
    });
    // Two cookies on one response: the session, and the spent flow cookie cleared.
    headers.append('set-cookie', adminSessionSetCookieHeader(rawToken));
    headers.append('set-cookie', oidcFlowClearCookieHeader());

    return new Response(null, { status: SEE_OTHER, headers });
  } catch {
    // The audit write failed, or the mint did. Either way the sign-in failed — and a failed
    // sign-in here is `genericAdminNotFound`, like everything else (§2.4).
    return denyQuietly(startedAt, identity.ip);
  }
}

/** Every other method is the generic 404. The callback is a browser redirect target: GET only. */
export async function POST(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}

export async function HEAD(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}

export async function PUT(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}

export async function PATCH(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}

export async function DELETE(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}
