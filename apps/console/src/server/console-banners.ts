import 'server-only';

import { createAdminUserStore } from '@repo/db/repositories/admin-user';

import { consoleDatabase } from './database';
import { recoveryCooldownUntil } from './recovery-cooldown';
import { resolveAdminSession } from './session';

/**
 * THE TWO CONSOLE BANNERS, AS A FACT (phase 31d §2.5; `SEC-ADM-06`, AC-02.3, AC-2, AC-4b).
 *
 * **Both are PROJECTIONS, and neither is a flag.** The cool-down is
 * `max(AdminRecoveryCode.usedAt) + 24 h`, recomputed on every read — the same arithmetic
 * `assertAdminAction` does for `AdminPrincipal.recoveryCooldownUntil`, from the same one query,
 * so the banner and the refusal can never disagree about the instant they name. **There is no
 * cool-down column and nothing clears it.** "One passkey left" is `passkeyCount === 1`.
 *
 * **THIS DECIDES NOTHING.** A banner is a courtesy; the refusal is the security, and it lives in
 * the gate. If this module were deleted the Console would be exactly as safe and merely ruder.
 *
 * It returns `null` for anything that is not a live session belonging to an active admin whose
 * setup is finished — which is why `/signin` and `/setup` render no banner at all: on the first
 * she is not signed in, and on the second there is nothing yet to be locked out of.
 */

export type ConsoleBannerState = {
  /** The instant the cool-down ends, or `null` when it has lapsed or never started. */
  readonly recoveryCooldownUntil: Date | null;
  /** AC-02.3: exactly one live passkey. **It blocks nothing** — she still has one. */
  readonly onePasskeyLeft: boolean;
};

const admins = createAdminUserStore(consoleDatabase.db);

export async function consoleBannerState(
  rawToken: string | undefined,
  now: Date = new Date(),
): Promise<ConsoleBannerState | null> {
  // Fail QUIET, not closed: this is display, so a database that cannot answer shows no banner
  // rather than an error page. Nothing is authorised here, so there is nothing to fail closed on.
  const session = await resolveAdminSession(rawToken).catch(() => null);
  if (session === null) return null;

  const principal = await admins.findPrincipalById(session.adminUserId).catch(() => null);
  if (principal === null || !principal.isActive) return null;

  // Before setup is FINISHED, `/setup` is the only screen there is and neither banner means
  // anything: she has no second passkey yet and she cannot have redeemed a code. The one state
  // that is not "setup complete" but still counts is AC-4b's — two passkeys became one, which is
  // exactly the case the second banner exists for.
  const setupComplete = principal.passkeyCount >= 2 && principal.recoveryCodesAcknowledged;
  const onePasskeyLeft = principal.passkeyCount === 1 && principal.recoveryCodesAcknowledged;
  if (!setupComplete && !onePasskeyLeft) return null;

  return {
    recoveryCooldownUntil: await recoveryCooldownUntil(session.adminUserId, now),
    onePasskeyLeft,
  };
}

/** `true` when there is something to draw. Keeps the layout free of two null checks. */
export function hasConsoleBanner(state: ConsoleBannerState | null): state is ConsoleBannerState {
  return state !== null && (state.recoveryCooldownUntil !== null || state.onePasskeyLeft);
}
