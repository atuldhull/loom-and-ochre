import { afterAll, describe, expect, it } from 'vitest';

import { GET as unmatchedGet } from '../../apps/console/src/app/[...unmatched]/route';
import {
  GET as signoutGet,
  POST as signoutPost,
} from '../../apps/console/src/app/api/admin/signout/route';
import { consoleAccess } from '../../apps/console/src/server/console-access';
import { env } from '../../apps/console/src/env';
import { ADMIN_TIMING_FLOOR_MS } from '../../apps/console/src/server/not-found-response';
import { mintAdminSession, resolveAdminSession } from '../../apps/console/src/server/session';

import {
  closeConsolePools,
  cookieHeader,
  deleteAdminFixtures,
  insertAdminCredentials,
  insertAdminUser,
  readSessionRows,
  setSessionColumn,
  snapshotResponse,
} from './helpers/admin-session-fixtures';

/**
 * Phase 30d §6, as rewired by phase 34a — the admin session and the three clocks that close it.
 *
 * **`/` is no longer a route handler.** Phase 34a deleted `app/route.ts` (a `route.ts` and the new
 * `(console)/page.tsx` cannot both own `/`) and folded its no-session / setup-wall / valid logic
 * into the `(console)` layout's gate (`consoleAccess`). So the session mechanics are proven here
 * directly against `resolveAdminSession`, and the ROUTE-LEVEL opaque behaviour (no session →
 * not-found, no capability → /403, no oracle) is proven in `tests/actions/console-authz.test.ts`.
 * The setup wall's *courtesy redirect* is still exercised end to end below, through the real gate.
 */

const CONSOLE_ORIGIN = 'https://admin.example.test';
const MINUTE_MS = 60_000;

function requestTo(path: string, cookie?: string): Request {
  const headers = new Headers();
  if (cookie !== undefined) headers.set('cookie', cookie);
  return new Request(`${CONSOLE_ORIGIN}${path}`, { headers });
}

/** The reference 404: `GET /a-random-nonexistent-path`, from the catch-all, with no cookie. */
async function referenceNotFound(): Promise<Awaited<ReturnType<typeof snapshotResponse>>> {
  return snapshotResponse(await unmatchedGet());
}

afterAll(async () => {
  await closeConsolePools();
});

async function expectGenericNotFound(response: Response, elapsedMs: number): Promise<void> {
  const actual = await snapshotResponse(response);
  const reference = await referenceNotFound();

  expect(actual.status).toBe(404);
  expect(actual.body).toBe(reference.body);
  expect(actual.headers).toStrictEqual(reference.headers);
  expect(actual.headers['set-cookie']).toBeUndefined();
  expect(elapsedMs).toBeGreaterThan(ADMIN_TIMING_FLOOR_MS);
}

/** Calls a handler and reports how long it took, so the timing floor is assertable. */
async function timed(run: () => Promise<Response>): Promise<{ response: Response; ms: number }> {
  const startedAt = Date.now();
  const response = await run();
  return { response, ms: Date.now() - startedAt };
}

describe('resolveAdminSession with no valid session', () => {
  it('given no token at all, then it resolves to null', async () => {
    expect(await resolveAdminSession(undefined)).toBeNull();
  });

  it('given a garbage token, then it resolves to null', async () => {
    expect(await resolveAdminSession('not-a-real-token')).toBeNull();
  });

  it('given a REVOKED session, then it resolves to null', async () => {
    const adminUserId = await insertAdminUser();
    try {
      const { rawToken } = await mintAdminSession({ adminUserId, ip: null, userAgent: null });
      await setSessionColumn(adminUserId, 'revokedAt', new Date());

      expect(await resolveAdminSession(rawToken)).toBeNull();
    } finally {
      await deleteAdminFixtures(adminUserId);
    }
  });

  it('given an ABSOLUTELY EXPIRED session, then it resolves to null even though it was seen one second ago', async () => {
    const adminUserId = await insertAdminUser();
    try {
      const { rawToken } = await mintAdminSession({ adminUserId, ip: null, userAgent: null });
      // AC 6: the idle clock cannot resurrect a row past its absolute ceiling.
      await setSessionColumn(adminUserId, 'expiresAt', new Date(Date.now() - MINUTE_MS));
      await setSessionColumn(adminUserId, 'lastSeenAt', new Date(Date.now() - 1_000));

      expect(await resolveAdminSession(rawToken)).toBeNull();
    } finally {
      await deleteAdminFixtures(adminUserId);
    }
  });

  it('given an IDLE-EXPIRED session, then it resolves to null and the touch did not happen', async () => {
    const adminUserId = await insertAdminUser();
    try {
      const { rawToken } = await mintAdminSession({ adminUserId, ip: null, userAgent: null });
      const idleMs = (env.ADMIN_SESSION_IDLE_MINUTES + 1) * MINUTE_MS;
      await setSessionColumn(adminUserId, 'lastSeenAt', new Date(Date.now() - idleMs));

      expect(await resolveAdminSession(rawToken)).toBeNull();

      // A denial writes nothing: `lastSeenAt` is still where we backdated it.
      const [row] = await readSessionRows(adminUserId);
      expect(Date.now() - new Date(String(row?.lastSeenAt)).getTime()).toBeGreaterThan(idleMs / 2);
    } finally {
      await deleteAdminFixtures(adminUserId);
    }
  });
});

describe('the minted session row and the touch', () => {
  it('given the minted row, then its factors say google true, passkey false and no step-up', async () => {
    const adminUserId = await insertAdminUser();
    const mintedAt = Date.now();
    try {
      await mintAdminSession({ adminUserId, ip: '198.51.100.4', userAgent: 'Firefox' });
      const [row] = await readSessionRows(adminUserId);

      expect(row?.subjectType).toBe('ADMIN');
      expect(row?.subjectId).toBe(adminUserId);
      expect(row?.mode).toBe('OWNER_CONSOLE');
      // FLOW-ADM-01 / phase 30d §1.1 A: this session can do nothing but assert a passkey or
      // sign out. Phase 31 upgrades this exact row.
      expect(row?.factorsJson.google).toBe(true);
      expect(row?.factorsJson.passkey).toBe(false);
      // Phase 31b: the per-class step-up map, and it starts EMPTY (`SEC-231`).
      expect(row?.factorsJson.stepUpAt).toStrictEqual({});
      expect(row?.revokedAt).toBeNull();

      const expiresAt = new Date(String(row?.expiresAt)).getTime();
      const expected = mintedAt + env.ADMIN_SESSION_TTL_MINUTES * MINUTE_MS;
      expect(Math.abs(expiresAt - expected)).toBeLessThan(30_000);
      expect(env.ADMIN_SESSION_TTL_MINUTES).toBe(480);

      const lastSeenAt = new Date(String(row?.lastSeenAt)).getTime();
      expect(Math.abs(lastSeenAt - mintedAt)).toBeLessThan(30_000);
    } finally {
      await deleteAdminFixtures(adminUserId);
    }
  });

  it('given a valid resolve, then lastSeenAt moves and expiresAt does not', async () => {
    const adminUserId = await insertAdminUser({ isActive: true, recoveryCodesAcknowledged: true });
    try {
      const { rawToken } = await mintAdminSession({ adminUserId, ip: null, userAgent: null });
      // Backdate the touch clock well inside the idle window, so the move is unambiguous.
      await setSessionColumn(adminUserId, 'lastSeenAt', new Date(Date.now() - 5 * MINUTE_MS));
      const [before] = await readSessionRows(adminUserId);

      const resolved = await resolveAdminSession(rawToken);
      expect(resolved).not.toBeNull();

      const [after] = await readSessionRows(adminUserId);
      expect(new Date(String(after?.lastSeenAt)).getTime()).toBeGreaterThan(
        new Date(String(before?.lastSeenAt)).getTime(),
      );
      // SEC-ADM-03: the absolute ceiling is absolute. A touch never extends it.
      expect(new Date(String(after?.expiresAt)).getTime()).toBe(
        new Date(String(before?.expiresAt)).getTime(),
      );
    } finally {
      await deleteAdminFixtures(adminUserId);
    }
  });
});

/**
 * Phase 31c §2.4 / AC 1 — the setup WALL, now enforced by the `(console)` gate (`consoleAccess`).
 *
 * The redirect is a courtesy; the refusal is `assertAdminAction`'s `SETUP_INCOMPLETE`, proven in
 * `tests/actions/admin-recovery-setup.test.ts`. What is proven here is that a browser holding a
 * perfectly valid session cannot be admitted until both of `ADM-021`'s conditions are true — the
 * gate answers `setup` while setup is unfinished, and `not-found` for a deactivated admin.
 */
describe('the setup wall, through the gate (ADM-021, AC-02.1)', () => {
  it.each([
    ['one passkey and acknowledged codes', 1, true],
    ['two passkeys and UNacknowledged codes', 2, false],
    ['no passkey at all', 0, false],
  ])('given %s, then the gate answers "setup"', async (_label, passkeys, acknowledged) => {
    const adminUserId = await insertAdminUser({
      isActive: true,
      recoveryCodesAcknowledged: acknowledged,
    });
    await insertAdminCredentials(adminUserId, passkeys);
    try {
      const { rawToken } = await mintAdminSession({ adminUserId, ip: null, userAgent: null });
      const access = await consoleAccess(rawToken);

      expect(access.kind).toBe('setup');
      if (access.kind === 'setup') expect(access.path).toBe('/setup');
    } finally {
      await deleteAdminFixtures(adminUserId);
    }
  });

  it('given a DEACTIVATED admin holding a valid session, then the gate answers "not-found"', async () => {
    // consoleLandingFor returns null for an inactive admin — same bucket as no session (SEC-236).
    const adminUserId = await insertAdminUser({ isActive: false });
    await insertAdminCredentials(adminUserId, 2);
    try {
      const { rawToken } = await mintAdminSession({ adminUserId, ip: null, userAgent: null });
      const access = await consoleAccess(rawToken);
      expect(access.kind).toBe('not-found');
    } finally {
      await deleteAdminFixtures(adminUserId);
    }
  });
});

/**
 * Phase 31b rewired this route through `session.signOut`, so two things changed and both are
 * deliberate: the caller's `AdminUser` must be ACTIVE (step 1 of the gate is deactivation, and it
 * beats every bootstrap name), and the request must carry `Origin: ADMIN_ORIGIN` (AC-S7's first
 * CSRF defence). A real form post from the console carries one; a cross-origin page's does not.
 */
function signoutRequest(cookie?: string, origin: string | null = env.ADMIN_ORIGIN): Request {
  const request = requestTo('/api/admin/signout', cookie);
  if (origin !== null) request.headers.set('origin', origin);
  return request;
}

describe('POST /api/admin/signout', () => {
  it('given a valid session, then it revokes the row, clears the cookie, redirects to /signin — and the same token is dead next request', async () => {
    const adminUserId = await insertAdminUser({ isActive: true });
    try {
      const { rawToken } = await mintAdminSession({ adminUserId, ip: null, userAgent: null });

      const response = await signoutPost(signoutRequest(cookieHeader(rawToken)));
      expect(response.status).toBe(303);
      expect(response.headers.get('location')).toBe('/signin');

      const setCookie = response.headers.get('set-cookie') ?? '';
      expect(setCookie).toContain('__Host-admin_session=;');
      expect(setCookie).toContain('Max-Age=0');
      expect(setCookie).not.toContain('Domain');

      const [row] = await readSessionRows(adminUserId);
      expect(row?.revokedAt).not.toBeNull();

      // The credential is dead server-side, which is the only place it counts.
      expect(await resolveAdminSession(rawToken)).toBeNull();
    } finally {
      await deleteAdminFixtures(adminUserId);
    }
  });

  it('given no valid session, then sign-out is not an oracle either — the generic 404', async () => {
    const { response, ms } = await timed(() => signoutPost(signoutRequest()));
    await expectGenericNotFound(response, ms);
  });

  it.each([
    ['a hostile Origin', 'https://evil.example'],
    ['no Origin at all', null],
  ])(
    'given %s, then the CSRF check refuses it and the session survives (AC-S7)',
    async (_label, origin) => {
      const adminUserId = await insertAdminUser({ isActive: true });
      try {
        const { rawToken } = await mintAdminSession({ adminUserId, ip: null, userAgent: null });

        const { response, ms } = await timed(() =>
          signoutPost(signoutRequest(cookieHeader(rawToken), origin)),
        );
        await expectGenericNotFound(response, ms);

        const [row] = await readSessionRows(adminUserId);
        expect(row?.revokedAt).toBeNull();
      } finally {
        await deleteAdminFixtures(adminUserId);
      }
    },
  );

  it('given GET instead of POST, then it is the generic 404', async () => {
    const { response, ms } = await timed(() => signoutGet());
    await expectGenericNotFound(response, ms);
  });
});
