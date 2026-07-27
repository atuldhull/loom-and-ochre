import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { parseAdminFactors } from '@repo/core/authz';
import { createAdminCredentialStore } from '@repo/db/repositories/admin-credential';
import { createAdminSessionStore } from '@repo/db/repositories/admin-session';
import { settingsRepository } from '@repo/db/repositories/settings';

import { consoleLandingFor, SETUP_PATH } from '../../server/console-landing';
import { consoleDatabase } from '../../server/database';
import { ADMIN_SESSION_COOKIE, resolveAdminSession } from '../../server/session';

import { PasskeyStep } from './passkey-step';
import { RecoveryPanel } from './recovery-panel';
import { SignInView } from './sign-in-view';

/**
 * `/signin` (`PAGE-ADM-01`) — the only unauthenticated page on the admin origin.
 *
 * It is one of the two responses in this app that carry a fresh per-response CSP nonce (`/setup`
 * is the other, phase 31c). It authorises nothing: the three states below are decided by
 * reading the session row, and every mutation the page can start goes through
 * `assertAdminAction` in its own action (`SEC-226`).
 *
 * **THE THREE STATES, in the order `FLOW-ADM-01` walks them:**
 *
 * 1. **No session** — the wordmark, one line, `Continue with Google`, exactly as 30a built it.
 * 2. **Google done, passkey not** — the same page plus `Use your passkey`, auto-invoked once.
 *    This is the state `SEC-ADM-05` describes, and the session behind it can do nothing but the
 *    six `BOOTSTRAP_ALLOWED` names.
 * 3. **Both factors** — she does not belong here. Phase 30d's one redirect, now pointed at
 *    `/setup` while `ADM-021`'s two conditions are unmet and at `/` once they are met.
 *
 * `force-dynamic` because the nonce must be fresh per response: a prerendered `/signin` would
 * pin one nonce into the HTML for the lifetime of the deployment.
 */
export const dynamic = 'force-dynamic';

/** The locked room. `/` is a route handler, never a page (§1.1 H). */
export const CONSOLE_ROOT_PATH = '/';

const sessions = createAdminSessionStore(consoleDatabase.db);
const credentials = createAdminCredentialStore(consoleDatabase.db);

export default async function SignInPage() {
  const rawToken = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value;
  // Fail CLOSED: a database that cannot answer means "no session", which means the page renders.
  // The failure mode of this branch is a sign-in button, never an entry.
  const session = await resolveAdminSession(rawToken).catch(() => null);

  // 34g / NN-07: the brand name is a `Setting`, read on the server (never a literal, never the
  // deleted env var). `brandName()` never throws and never returns empty, so this pre-auth page
  // always has a name even if the database is unreachable.
  const brandName = await settingsRepository.brandName();
  if (session === null) return <SignInView brandName={brandName} />;

  const record = await sessions.findById(session.sessionId).catch(() => null);
  const factors = parseAdminFactors(record?.factorsJson);

  if (factors.passkey) {
    const landing = await consoleLandingFor(session.adminUserId).catch(() => null);
    redirect(landing ?? CONSOLE_ROOT_PATH);
  }

  // FIRST RUN. There is no passkey to assert with, so asking for one would be a dead end —
  // PRD §5.2.1's "this account has no passkey yet" state points at a recovery code, and on the
  // very first sign-in there are no codes either. `SEC-ADM-05`'s `BOOTSTRAP_ALLOWED` exists for
  // exactly this case: she goes to `/setup` and enrols passkey #1, which lifts the factor.
  const live = await credentials.listForAdmin(session.adminUserId).catch(() => []);
  if (live.every((row) => row.revokedAt !== null)) redirect(SETUP_PATH);

  return (
    <SignInView brandName={brandName} googleDone>
      {/* Where she lands AFTER the assertion is decided server-side on the next request, so
          this is simply the Console root and `/` sends her on to `/setup` if setup is unfinished
          (ADM-021). The client is never the thing that decides she may enter. */}
      <PasskeyStep landingPath={CONSOLE_ROOT_PATH} />
      {/* `PAGE-ADM-01` section 4 (phase 31d). It is here rather than at first paint because a
          code is a SECOND factor: without the Google session behind it there is nothing for the
          server to compare it against, and a field that cannot work is worse than no field. */}
      <RecoveryPanel registrationPath={SETUP_PATH} />
    </SignInView>
  );
}
