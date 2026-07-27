// FIRST IMPORT, DELIBERATELY — see `helpers/configure-google-env.ts`.
import './helpers/configure-google-env';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { GET as unmatchedGet } from '../../apps/console/src/app/[...unmatched]/route';
import { GET as callbackGet } from '../../apps/console/src/app/api/admin/oidc/callback/route';
import { POST as startPost } from '../../apps/console/src/app/api/admin/oidc/start/route';
import { ADMIN_SESSION_COOKIE } from '../../apps/console/src/server/session';

import {
  closeConsolePools,
  readSessionRows,
  snapshotResponse,
} from './helpers/admin-session-fixtures';
import { ALLOWLISTED_AUDIT_FAILURE_SUB } from './helpers/configure-google-env';
import {
  callbackRequest,
  deleteOidcFixtures,
  deleteTestSignInAttempts,
  flowCookieValueFrom,
  insertAdminUserFor,
  installGoogleStub,
  openFlowCookie,
  startRequest,
  uniqueTestIp,
  type GoogleStub,
} from './helpers/google-oidc-fixtures';

/**
 * WHAT THE DOOR DOES WHEN THE STORAGE BEHIND IT BREAKS (phase 30e §2.4, `_context.md` §6 rule 8).
 *
 * Two failures cannot be staged with a healthy database, so they are injected — and ONLY in this
 * file. Everything else is real: the real route, the real gate, the real limiter, the real
 * allowlist, the real `mintAdminSession`, the real Postgres.
 *
 *   1. **If the audit write fails, the sign-in fails.** An owner who WOULD have been admitted
 *      gets the generic 404 and **no `Session` row exists** — the ledger is written before the
 *      session, so nothing can exist that the ledger does not record.
 *   2. **A rejection whose ledger write fails is still the same generic 404.** A ledger we cannot
 *      write must not become a second response shape; a second shape is the oracle `SEC-236`
 *      forbids.
 *   3. **An `AdminUser` lookup that throws denies.** DEFAULT DENY: a database that cannot answer
 *      is not permission to enter, and it must not become a 500 either.
 */

const failures = vi.hoisted(() => ({ audit: false, lookup: false }));

vi.mock('../../apps/console/src/server/audit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../apps/console/src/server/audit')>();
  const writer = {
    writeAdminSignIn: async (input: Parameters<typeof actual.adminAudit.writeAdminSignIn>[0]) => {
      if (failures.audit) throw new Error('the ledger is unreachable');
      await actual.adminAudit.writeAdminSignIn(input);
    },
    writeAdminSignInRejected: async (
      input: Parameters<typeof actual.adminAudit.writeAdminSignInRejected>[0],
    ) => {
      if (failures.audit) throw new Error('the ledger is unreachable');
      await actual.adminAudit.writeAdminSignInRejected(input);
    },
  };
  return { ...actual, adminAudit: writer, createAdminAuditWriter: () => writer };
});

vi.mock('@repo/db/repositories/admin-user', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/db/repositories/admin-user')>();
  return {
    ...actual,
    createAdminUserStore: (executor: Parameters<typeof actual.createAdminUserStore>[0]) => {
      const real = actual.createAdminUserStore(executor);
      return {
        ...real,
        findByGoogleSubject: async (googleSubject: string) => {
          if (failures.lookup) throw new Error('the database is unreachable');
          return real.findByGoogleSubject(googleSubject);
        },
      };
    },
  };
});

let google: GoogleStub;
const createdAdminUserIds: string[] = [];
const SUBS_USED = [ALLOWLISTED_AUDIT_FAILURE_SUB, '30e-audit-fails-stranger'];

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

async function completeFlow(sub: string, ip: string): Promise<Response> {
  const started = await startPost(startRequest(ip));
  const flowCookie = flowCookieValueFrom(started);
  const flow = await openFlowCookie(flowCookie);
  google.setIdToken(await google.signIdToken({ sub, nonce: flow.nonce }));
  return callbackGet(callbackRequest({ code: 'a-real-code', state: flow.state, flowCookie, ip }));
}

async function expectTheGenericNotFound(response: Response): Promise<void> {
  const actual = await snapshotResponse(response);
  const reference = await snapshotResponse(await unmatchedGet());
  expect(actual.status).toBe(404);
  expect(actual.body).toBe(reference.body);
  expect(actual.headers).toStrictEqual(reference.headers);
  expect(response.headers.getSetCookie()).toStrictEqual([]);
}

describe('a sign-in whose AuditLog write fails', () => {
  it('given an allowlisted, active owner and a ledger that will not accept the row, then the sign-in FAILS — the generic 404, no cookie, and no Session row', async () => {
    const adminUserId = await insertAdminUserFor(ALLOWLISTED_AUDIT_FAILURE_SUB, true);
    createdAdminUserIds.push(adminUserId);
    failures.audit = true;

    try {
      const response = await completeFlow(ALLOWLISTED_AUDIT_FAILURE_SUB, uniqueTestIp());

      await expectTheGenericNotFound(response);
      expect(String(response.headers.get('set-cookie'))).not.toContain(ADMIN_SESSION_COOKIE);
      expect(await readSessionRows(adminUserId)).toHaveLength(0);
    } finally {
      failures.audit = false;
    }
  });

  it('given a rejection whose ledger write fails, then the answer is still the same generic 404', async () => {
    failures.audit = true;
    try {
      await expectTheGenericNotFound(
        await completeFlow('30e-audit-fails-stranger', uniqueTestIp()),
      );
    } finally {
      failures.audit = false;
    }
  });
});

describe('a sign-in whose AdminUser lookup throws (AC 9, DEFAULT DENY)', () => {
  it('given the database cannot answer, then the door denies with the generic 404 — never a 500, never an entry', async () => {
    failures.lookup = true;
    try {
      const response = await completeFlow(ALLOWLISTED_AUDIT_FAILURE_SUB, uniqueTestIp());
      await expectTheGenericNotFound(response);
    } finally {
      failures.lookup = false;
    }
  });
});
