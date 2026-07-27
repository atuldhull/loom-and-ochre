import { parseAdminFactors } from '@repo/core/authz';
import { createAdminCredentialStore } from '@repo/db/repositories/admin-credential';
import { createAdminSessionStore } from '@repo/db/repositories/admin-session';
import { settingsRepository } from '@repo/db/repositories/settings';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { CONSOLE_ROOT_PATH, consoleLandingFor, SETUP_PATH } from '../../server/console-landing';
import { consoleDatabase } from '../../server/database';
import { recoveryCooldownUntil } from '../../server/recovery-cooldown';
import { ADMIN_SESSION_COOKIE, resolveAdminSession } from '../../server/session';

import { SetupView } from './setup-view';

/**
 * `/setup` (`PAGE-ADM-02`) — the first-run security wall (phase 31c §2.4; `ADM-021`, AC-02.1).
 *
 * **THIS PAGE ENFORCES NOTHING.** Every mutation it can start is refused server-side by
 * `assertAdminAction` unless the gate's own exemption list allows it, and the wall in front of
 * the rest of the Console is `SETUP_INCOMPLETE`, not this redirect (`SEC-226`, CVE-2025-29927).
 * What this page does is decide what to *show*.
 *
 * **IT NEVER 404s, AND THAT IS DELIBERATE.** It carries a CSP nonce, because a passkey ceremony
 * is script; a path-dependent header set plus a 404 served AT that path would make that 404
 * distinguishable from every other 404 on the origin, which is exactly the oracle `SEC-236`
 * forbids. So an unauthenticated caller is redirected to `/signin` — a public 200 that already
 * tells anyone who asks that this origin is the Console. Flagged in the phase report.
 *
 * `force-dynamic`: the nonce must be fresh per response, and the passkey count must be read now.
 */
export const dynamic = 'force-dynamic';

/** `PAGE-ADM-01`. An unauthenticated caller belongs at the front door, not at a 404. */
export const SIGNIN_PATH = '/signin';

const sessions = createAdminSessionStore(consoleDatabase.db);
const credentials = createAdminCredentialStore(consoleDatabase.db);

export default async function SetupPage() {
  const rawToken = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value;
  // Fail CLOSED. A database that cannot answer is not permission to be here.
  const session = await resolveAdminSession(rawToken).catch(() => null);
  if (session === null) redirect(SIGNIN_PATH);

  const landing = await consoleLandingFor(session.adminUserId).catch(() => null);
  if (landing === null) redirect(SIGNIN_PATH);

  const record = await sessions.findById(session.sessionId).catch(() => null);
  const factors = parseAdminFactors(record?.factorsJson);

  /**
   * **PHASE 31d: the second reason to be on this page.** A redeemed recovery code mints a
   * `{google: true, passkey: false}` session, and `SEC-ADM-06` says that session may do exactly
   * one thing — register a new passkey. That is this screen. Both guards below would otherwise
   * bounce her: setup LOOKS complete (two credential rows still exist, on devices she no longer
   * has) and she has no passkey factor to assert with.
   *
   * "Mid-recovery" is read from the cool-down projection, never from a flag and never from the
   * client. It is display logic; the gate is what actually decides she may only bootstrap.
   */
  const midRecovery =
    !factors.passkey &&
    (await recoveryCooldownUntil(session.adminUserId).catch(() => null)) !== null;

  // Setup is finished — she does not belong here any more. `/` is the bare stub phase 40 owns.
  if (landing !== SETUP_PATH && !midRecovery) redirect(CONSOLE_ROOT_PATH);

  const live = (await credentials.listForAdmin(session.adminUserId)).filter(
    (row) => row.revokedAt === null,
  );

  // A session with NO passkey factor may be here only on the first run, when there is no passkey
  // to assert with — that is exactly the case `BOOTSTRAP_ALLOWED` exists for (`SEC-ADM-05`, 31a) —
  // or straight after a recovery-code redemption, which is the same case for the same reason.
  // Otherwise the second factor comes first: back to `/signin` to assert it.
  if (!factors.passkey && live.length > 0 && !midRecovery) redirect(SIGNIN_PATH);

  // 34g / NN-07: the brand name is a `Setting`, read on the server (never the deleted env var).
  const brandName = await settingsRepository.brandName();
  return (
    <SetupView
      brandName={brandName}
      passkeyCount={live.length}
      deviceLabels={live.map((row, index) => row.deviceLabel ?? `Passkey ${String(index + 1)}`)}
      consoleRootPath={CONSOLE_ROOT_PATH}
    />
  );
}
