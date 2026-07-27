import 'server-only';

import { createAdminUserStore } from '@repo/db/repositories/admin-user';

import { consoleDatabase } from './database';
import { SETUP_PATH, SIGNIN_PATH } from './security-headers';

/**
 * WHERE A SIGNED-IN OWNER BELONGS RIGHT NOW (phase 31c §2.4; `ADM-021`, AC-02.1).
 *
 * **THIS IS NOT THE GATE.** It decides where to send a browser; `assertAdminAction` decides what
 * a caller may do, in the action, on every call, from the database (`SEC-226`, CVE-2025-29927).
 * If this function were deleted the Console would be no less safe — every mutation would still
 * be refused `SETUP_INCOMPLETE` server-side — it would merely be unusable, because Aarti would
 * have no way of knowing where to go. **A redirect is a courtesy. The refusal is the security.**
 *
 * It reads the SAME two facts `evaluateAdminAction`'s step 4 reads, from the same one query, so
 * the wall and the redirect can never disagree about whether setup is finished.
 */

export { SETUP_PATH, SIGNIN_PATH };

export type ConsoleLanding = typeof SETUP_PATH | '/';

/** The Console root. `/` is a route handler, never a page (phase 30a §1.1 H). */
export const CONSOLE_ROOT_PATH = '/';

const admins = createAdminUserStore(consoleDatabase.db);

/**
 * `null` when there is no live, active admin behind the id — which every caller treats exactly
 * as it treats "no session at all". Fail closed: a database that cannot answer is not permission.
 */
export async function consoleLandingFor(adminUserId: string): Promise<ConsoleLanding | null> {
  const principal = await admins.findPrincipalById(adminUserId).catch(() => null);
  if (principal === null) return null;
  if (!principal.isActive) return null;

  // ADM-021 / AC-02.1: BOTH must be true at once. Two passkeys so that losing one device is a
  // non-event (`SEC-217`), and an acknowledged set of codes so that losing both is survivable.
  const setupComplete = principal.passkeyCount >= 2 && principal.recoveryCodesAcknowledged;
  return setupComplete ? CONSOLE_ROOT_PATH : SETUP_PATH;
}
