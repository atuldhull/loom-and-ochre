// FIRST IMPORT, DELIBERATELY — see `helpers/configure-google-env.ts`.
import './helpers/configure-google-env';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { GET as unmatchedGet } from '../../apps/console/src/app/[...unmatched]/route';
import { GET as callbackGet } from '../../apps/console/src/app/api/admin/oidc/callback/route';
import { POST as startPost } from '../../apps/console/src/app/api/admin/oidc/start/route';
import { ADMIN_LIMITS } from '../../apps/console/src/server/rate-limit';

import { closeConsolePools, snapshotResponse } from './helpers/admin-session-fixtures';
import {
  auditRowsForIp,
  callbackRequest,
  deleteTestSignInAttempts,
  flowCookieValueFrom,
  installGoogleStub,
  openFlowCookie,
  startRequest,
  uniqueTestIp,
  type GoogleStub,
} from './helpers/google-oidc-fixtures';

/**
 * Phase 30e §6, the two ROUTE-LEVEL limiter cases (AC 7, AC 8).
 *
 * §6 asks for these to be added to `tests/console/rate-limit.test.ts`, phase 30b's file. They are
 * here instead, in a sibling, for one reason: **30b's file runs in the `admin-console` Vitest
 * project, which has no database and is the project CI's unit job runs on every PR.** These two
 * cases need the real Postgres counter and the real route, so they belong to the `console-db`
 * project. Splitting them keeps 30b's pure limiter unit tests running in CI's fast, database-free
 * job instead of moving them somewhere CI never reaches. Nothing was removed from 30b's file.
 *
 * The refusal asserted here is the WHOLE POINT: a breached limit answers with the byte-identical
 * generic 404 — **not a 429, not a `Retry-After`, not a different body** (`SEC-236`).
 */

let google: GoogleStub;

beforeAll(async () => {
  await deleteTestSignInAttempts(['30e-breached-completion', '30e-per-sub-bucket']);
  google = await installGoogleStub();
});

afterAll(async () => {
  google.restore();
  await deleteTestSignInAttempts(['30e-breached-completion', '30e-per-sub-bucket']);
  await closeConsolePools();
});

async function referenceNotFound() {
  return snapshotResponse(await unmatchedGet());
}

describe('the sixth sign-in start in fifteen minutes from one IP (AC 8)', () => {
  it('given five starts have been accepted, when a sixth arrives, then it is the generic 404 — same body, same headers, never a 429', async () => {
    const ip = uniqueTestIp();
    expect(ADMIN_LIMITS.START_PER_IP).toStrictEqual({ limit: 5, windowMs: 15 * 60 * 1000 });

    for (let attempt = 1; attempt <= ADMIN_LIMITS.START_PER_IP.limit; attempt += 1) {
      const allowed = await startPost(startRequest(ip));
      expect(allowed.status).toBe(303);
    }

    const refused = await startPost(startRequest(ip));
    const actual = await snapshotResponse(refused);
    const reference = await referenceNotFound();

    expect(refused.status).toBe(404);
    expect(refused.status).not.toBe(429);
    // The body hash, not merely the status: the refusal must be the same DOCUMENT.
    expect(actual.body).toBe(reference.body);
    expect(actual.headers).toStrictEqual(reference.headers);
    expect(refused.headers.get('retry-after')).toBeNull();
    expect(refused.headers.get('location')).toBeNull();
    // No flow cookie either — a refusal writes nothing to the browser at all.
    expect(refused.headers.getSetCookie()).toStrictEqual([]);
  });
});

describe('a rate-limited OAuth completion (AC 7, SEC-228)', () => {
  it('given the rejected-completion bucket is exhausted, when a real, Google-authenticated rejection arrives, then it writes ZERO AuditLog rows', async () => {
    const ip = uniqueTestIp();
    expect(ADMIN_LIMITS.REJECTED_COMPLETION_PER_IP.limit).toBe(3);

    // Exhaust the bucket with completions that never authenticate anybody — no `state`, so they
    // die at step 3 and write nothing. This leaves the bucket empty and the ledger untouched, so
    // the assertion below is about the LIMITER and not about anything these requests did.
    for (let attempt = 1; attempt <= ADMIN_LIMITS.REJECTED_COMPLETION_PER_IP.limit; attempt += 1) {
      const spent = await callbackGet(callbackRequest({ code: 'no-state-here', ip }));
      expect(spent.status).toBe(404);
    }
    expect(await auditRowsForIp(ip)).toHaveLength(0);

    // Now a COMPLETE, honest, Google-authenticated completion that the gate would refuse — the
    // one shape that normally earns exactly one `admin.signInRejected` row.
    const started = await startPost(startRequest(uniqueTestIp()));
    const flowCookie = flowCookieValueFrom(started);
    const flow = await openFlowCookie(flowCookie);
    google.setIdToken(
      await google.signIdToken({ sub: '30e-breached-completion', nonce: flow.nonce }),
    );

    const breached = await callbackGet(
      callbackRequest({ code: 'a-real-code', state: flow.state, flowCookie, ip }),
    );

    const actual = await snapshotResponse(breached);
    const reference = await referenceNotFound();
    expect(breached.status).toBe(404);
    expect(actual.body).toBe(reference.body);
    expect(actual.headers).toStrictEqual(reference.headers);
    // THE ASSERTION THIS FILE EXISTS FOR: the limiter ran BEFORE anything was written, so a
    // stranger cannot pump rows into an append-only, retained-forever ledger.
    expect(await auditRowsForIp(ip)).toHaveLength(0);
  });

  it('given eleven completions for one Google subject in an hour, then the eleventh is refused on the per-sub bucket — from a fresh IP each time, so it can only be the sub', async () => {
    const sub = '30e-per-sub-bucket';
    const perSub = ADMIN_LIMITS.START_PER_SUB.limit;
    let refusedWithoutALedgerRow = 0;

    for (let attempt = 1; attempt <= perSub + 1; attempt += 1) {
      const ip = uniqueTestIp();
      const started = await startPost(startRequest(ip));
      const flowCookie = flowCookieValueFrom(started);
      const flow = await openFlowCookie(flowCookie);
      google.setIdToken(await google.signIdToken({ sub, nonce: flow.nonce }));

      const response = await callbackGet(
        callbackRequest({ code: 'a-real-code', state: flow.state, flowCookie, ip }),
      );
      expect(response.status).toBe(404);
      // Under the limit every completion earns its one rejection row; over it, none does.
      if ((await auditRowsForIp(ip)).length === 0) refusedWithoutALedgerRow += 1;
    }

    expect(refusedWithoutALedgerRow).toBe(1);
  });

  it('given the same completion from a fresh IP, when the limiter allows it, then exactly one rejection row IS written — the control for the case above', async () => {
    const ip = uniqueTestIp();
    const started = await startPost(startRequest(uniqueTestIp()));
    const flowCookie = flowCookieValueFrom(started);
    const flow = await openFlowCookie(flowCookie);
    google.setIdToken(
      await google.signIdToken({ sub: '30e-breached-completion', nonce: flow.nonce }),
    );

    const rejected = await callbackGet(
      callbackRequest({ code: 'a-real-code', state: flow.state, flowCookie, ip }),
    );

    expect(rejected.status).toBe(404);
    const rows = await auditRowsForIp(ip);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.afterJson).toStrictEqual({
      sub: '30e-breached-completion',
      reason: 'NOT_ALLOWLISTED',
    });
  });
});
