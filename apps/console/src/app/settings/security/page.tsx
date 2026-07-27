import { createAdminCredentialStore } from '@repo/db/repositories/admin-credential';
import { createAdminSessionStore } from '@repo/db/repositories/admin-session';
import { settingsRepository } from '@repo/db/repositories/settings';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { CONSOLE_ROOT_PATH, consoleLandingFor, SETUP_PATH } from '../../../server/console-landing';
import { consoleDatabase } from '../../../server/database';
import { SIGNIN_PATH } from '../../../server/security-headers';
import { ADMIN_SESSION_COOKIE, resolveAdminSession } from '../../../server/session';

import { SecurityView, type PasskeyRow, type SessionRow } from './security-view';

/**
 * `/settings/security` — **`PAGE-ADM-25` → §25.9 Security** (phase 31d §2.4; `SEC-217`,
 * `SEC-230`, `SEC-ADM-16`, `SEC-ADM-17`, `FR-ADMIN-031`).
 *
 * **THE ROUTE, AND WHY IT IS NOT `/security`.** PRD §4's route table lists `PAGE-115 /security`,
 * and a caveat directly beneath that table says its `admin.` route names are *"indicative… if
 * §5.2 names them differently, §5.2 wins"*. §5.2.0.4 owns the Console route ids and has no
 * `/security`: the passkeys / sessions / recovery-codes surface is `PAGE-ADM-25` `/settings` →
 * §25.9, which canon §13.11 rows G7 and G8 agree with. So it is here, and **`/security` does not
 * exist** — it falls through to the catch-all and gets the one frozen 404.
 *
 * **NOTHING ELSE EXISTS UNDER `/settings`** — no index, no other sub-page, no settings nav. Phase
 * 40 owns all of that. There is not even a `layout.tsx` here: the root layout already carries the
 * two banners and there is nothing for a second one to add.
 *
 * **IT ENFORCES NOTHING.** Every button on it calls a server action whose first line is
 * `assertAdminAction`, and `admin.generateRecoveryCodes` / `admin.revokeCredential` are both
 * declared `guarded: 'CREDENTIAL'` — so with setup complete they are refused `STEP_UP_REQUIRED`
 * until a fresh assertion, whether the button was pressed or the endpoint was `curl`'d.
 *
 * **IT NEVER 404s**, for the reason `/setup` does not: it carries a CSP nonce, and a path-dependent
 * header set on a path that could 404 would make that 404 distinguishable from every other one
 * (`SEC-236`). Without a session it redirects to `/signin`.
 */
export const dynamic = 'force-dynamic';

const sessions = createAdminSessionStore(consoleDatabase.db);
const credentials = createAdminCredentialStore(consoleDatabase.db);

export default async function SecurityPage() {
  const rawToken = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value;
  // Fail CLOSED. A database that cannot answer is not permission to be here.
  const session = await resolveAdminSession(rawToken).catch(() => null);
  if (session === null) redirect(SIGNIN_PATH);

  const landing = await consoleLandingFor(session.adminUserId).catch(() => null);
  if (landing === null) redirect(SIGNIN_PATH);
  // Setup is unfinished: she belongs at the wall, not at a screen that can revoke a passkey.
  if (landing === SETUP_PATH) redirect(SETUP_PATH);

  const now = new Date();
  const live = (await credentials.listForAdmin(session.adminUserId)).filter(
    (row) => row.revokedAt === null,
  );
  const devices = await sessions.listLive(session.adminUserId, now);

  const passkeys: PasskeyRow[] = live.map((row, index) => ({
    id: row.id,
    // Hers to name; unlabelled ones are numbered rather than left blank, so the Revoke button
    // beside each one has a real accessible name.
    label: row.deviceLabel ?? `Passkey ${String(index + 1)}`,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  }));

  const deviceRows: SessionRow[] = devices.map((row) => ({
    id: row.sessionId,
    userAgent: row.userAgent,
    ip: row.ip,
    city: row.city,
    firstSeenAt: row.createdAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    isCurrent: row.sessionId === session.sessionId,
  }));

  // 34g / NN-07: the brand name is a `Setting`, read on the server (never the deleted env var).
  const brandName = await settingsRepository.brandName();
  return (
    <SecurityView
      brandName={brandName}
      passkeys={passkeys}
      sessions={deviceRows}
      consoleRootPath={CONSOLE_ROOT_PATH}
    />
  );
}
