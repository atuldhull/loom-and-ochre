import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { mintAdminSession } from '../../apps/console/src/server/session';

import { consoleDatabase } from '../../apps/console/src/server/database';

import {
  closeConsolePools,
  deleteAdminFixtures,
  insertAdminCredentials,
  insertAdminUser,
} from './helpers/admin-session-fixtures';

/** What `admin.assertPasskey` does to the row, written straight to Postgres. */
async function liftPasskeyFactor(adminUserId: string): Promise<void> {
  const { sql } = await import('drizzle-orm');
  await consoleDatabase.db.execute(
    sql`UPDATE "Session" SET "factorsJson" = jsonb_set("factorsJson", '{passkey}', 'true')
        WHERE "subjectId" = ${adminUserId}`,
  );
}

/**
 * Phase 30d §2.4 / AC 8 — `/signin` with a valid session redirects to `/`; without one it renders
 * exactly as phase 30a built it.
 *
 * This is the ONLY redirect in the entire Console, and it leaks nothing: you must already hold a
 * valid session to see it. The redirect in the other direction — `/` sending a stranger to
 * `/signin` — is the one `SEC-236` forbids, and `tests/console/session.test.ts` proves it absent.
 *
 * `next/headers` and `next/navigation` only work inside Next's request scope, so both are stubbed
 * here. Nothing about the SESSION is stubbed: the resolve below is the real one, against the real
 * Postgres, reading a row minted by the real `mintAdminSession`.
 */

const state = vi.hoisted(() => ({ cookieValue: undefined as string | undefined }));

vi.mock('next/headers', () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) =>
        state.cookieValue === undefined ? undefined : { name, value: state.cookieValue },
    }),
}));

class RedirectSignal extends Error {
  constructor(readonly path: string) {
    super(`redirect:${path}`);
  }
}

vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new RedirectSignal(path);
  },
}));

const { default: SignInPage } = await import('../../apps/console/src/app/signin/page');

afterAll(async () => {
  await closeConsolePools();
});

async function redirectPathFor(rawToken: string): Promise<string> {
  state.cookieValue = rawToken;
  const error: unknown = await SignInPage().then(
    () => null,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(RedirectSignal);
  return (error as RedirectSignal).path;
}

describe('/signin', () => {
  it('given a session on a FIRST RUN, when the page is requested, then it redirects to /setup', async () => {
    // Phase 31c: a Google-only session with no passkey on the account cannot be asked for one —
    // PRD §5.2.1's "no passkey yet" state points at a recovery code, and on the first sign-in
    // there are none either. `BOOTSTRAP_ALLOWED` exists for exactly this, and `/setup` is where
    // passkey #1 is enrolled.
    const adminUserId = await insertAdminUser({ isActive: true });
    try {
      const { rawToken } = await mintAdminSession({ adminUserId, ip: null, userAgent: null });
      expect(await redirectPathFor(rawToken)).toBe('/setup');
    } finally {
      state.cookieValue = undefined;
      await deleteAdminFixtures(adminUserId);
    }
  });

  it('given a session with a passkey enrolled but not asserted, then the passkey step renders', async () => {
    const adminUserId = await insertAdminUser({ isActive: true });
    await insertAdminCredentials(adminUserId, 1);
    try {
      const { rawToken } = await mintAdminSession({ adminUserId, ip: null, userAgent: null });
      state.cookieValue = rawToken;

      const markup = renderToStaticMarkup(await SignInPage());
      expect(markup).toContain('Use your passkey');
      // Step 1 is behind her; pressing it again would start a second OIDC round trip.
      expect(markup).not.toContain('Continue with Google');
    } finally {
      state.cookieValue = undefined;
      await deleteAdminFixtures(adminUserId);
    }
  });

  it('given a fully set-up session that has asserted, when the page is requested, then it redirects to /', async () => {
    const adminUserId = await insertAdminUser({ isActive: true, recoveryCodesAcknowledged: true });
    await insertAdminCredentials(adminUserId, 2);
    try {
      const { rawToken } = await mintAdminSession({ adminUserId, ip: null, userAgent: null });
      await liftPasskeyFactor(adminUserId);
      expect(await redirectPathFor(rawToken)).toBe('/');
    } finally {
      state.cookieValue = undefined;
      await deleteAdminFixtures(adminUserId);
    }
  });

  it('given a session that has asserted but has only one passkey, then it redirects to /setup (ADM-021)', async () => {
    const adminUserId = await insertAdminUser({ isActive: true, recoveryCodesAcknowledged: true });
    await insertAdminCredentials(adminUserId, 1);
    try {
      const { rawToken } = await mintAdminSession({ adminUserId, ip: null, userAgent: null });
      await liftPasskeyFactor(adminUserId);
      expect(await redirectPathFor(rawToken)).toBe('/setup');
    } finally {
      state.cookieValue = undefined;
      await deleteAdminFixtures(adminUserId);
    }
  });

  it('given no session, when the page is requested, then it renders the sign-in view as before', async () => {
    state.cookieValue = undefined;
    const markup = renderToStaticMarkup(await SignInPage());
    expect(markup).toContain('Studio Console.');
    expect(markup).toContain('Continue with Google');
  });

  it('given a garbage cookie, when the page is requested, then it still renders — a bad token is no session', async () => {
    state.cookieValue = 'not-a-real-token';
    try {
      const markup = renderToStaticMarkup(await SignInPage());
      expect(markup).toContain('Continue with Google');
    } finally {
      state.cookieValue = undefined;
    }
  });
});
