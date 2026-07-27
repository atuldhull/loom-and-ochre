import 'server-only';

import { RECOVERY_COOLDOWN_HOURS } from '@repo/core/authz';
import { createAdminUserStore } from '@repo/db/repositories/admin-user';

import { consoleDatabase } from './database';

/**
 * `SEC-218`'s 24-hour cool-down, **AS A PROJECTION** (phase 31d §1 trap 1).
 *
 * `max(AdminRecoveryCode.usedAt) + 24 h`, read fresh every time. **There is no cool-down column,
 * no flag, and nothing that "clears" it** — a stored flag would be a second source of truth that
 * can be wrong, and the one that can be wrong is always the one that is.
 *
 * This is the SAME arithmetic `assertAdminAction` performs when it builds `AdminPrincipal`, from
 * the same one query, written down once so the banner, the redirect and the refusal can never
 * name three different instants. **It decides nothing** — `evaluateAdminAction`'s step 5 is what
 * refuses a guarded action; these callers only decide what to draw and where to send a browser.
 */

const HOUR_MS = 3_600_000;

const admins = createAdminUserStore(consoleDatabase.db);

/** The instant the cool-down ends, or `null` when none is running (or has already lapsed). */
export async function recoveryCooldownUntil(
  adminUserId: string,
  now: Date = new Date(),
): Promise<Date | null> {
  const principal = await admins.findPrincipalById(adminUserId).catch(() => null);
  if (principal === null || principal.recoveryCodeLastUsedAt === null) return null;

  const until = new Date(
    principal.recoveryCodeLastUsedAt.getTime() + RECOVERY_COOLDOWN_HOURS * HOUR_MS,
  );
  return now < until ? until : null;
}
