import { cookies } from 'next/headers';

import { consoleBannerState, hasConsoleBanner } from '../server/console-banners';
import { getDependencyHealth } from '../server/dependency-health';
import {
  cooldownUntil,
  lockedBannerCopy,
  LOCKDOWN_ALERT_REASSURANCE,
  readLockdownState,
  studioCooldownMessage,
} from '../server/lockdown';
import { ADMIN_SESSION_COOKIE } from '../server/session';
import { OfflineBanner } from '../ui/offline-banner';

import { ONE_PASSKEY_LEFT_COPY, recoveryCooldownBannerCopy } from './console-copy';

/**
 * The two banners, on EVERY Console page (phase 31d §2.5; `SEC-ADM-06`, AC-02.3, AC-2, AC-4b).
 *
 * It lives in the ROOT layout, which is what "every Console page for its duration" means when the
 * app has one layout. It draws nothing at all for an unauthenticated caller or for an owner whose
 * setup is unfinished, so `/signin` and `/setup` are untouched — the two screens on which neither
 * banner has a meaning.
 *
 * **It authorises nothing and blocks nothing.** The cool-down's teeth are `evaluateAdminAction`'s
 * step 5, refused server-side on every guarded mutation whether or not this component renders;
 * "You have one passkey left" blocks nothing at all by design (AC-02.3 says so in as many words).
 *
 * `role="status"` rather than `alert`: it is a standing condition she should be told about, not an
 * interruption, and a screen reader should not be shouted at on every navigation.
 */
export async function ConsoleBanners() {
  const rawToken = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value;
  const state = await consoleBannerState(rawToken);
  if (!hasConsoleBanner(state)) return null;

  return (
    <div className="console-banners" role="status">
      {state.recoveryCooldownUntil !== null && (
        <p className="console-banner console-banner--warning">
          {recoveryCooldownBannerCopy(state.recoveryCooldownUntil)}
        </p>
      )}
      {state.onePasskeyLeft && (
        <p className="console-banner console-banner--warning">{ONE_PASSKEY_LEFT_COPY}</p>
      )}
    </div>
  );
}

/**
 * THE CONSOLE SHELL'S BANNERS (phase 34a §2.4) — the lockdown, the degraded lines and the offline
 * stamp. These belong to the `(console)` shell, not to `/signin` and `/setup`, so the `(console)`
 * layout renders this component and the ROOT layout renders `ConsoleBanners` above. Both draw with
 * `role="status"`: standing conditions to be told about, not interruptions.
 *
 * **The lockdown state is READ, not rebuilt** (§2.5): 33f/33g own `readLockdownState`, and this is
 * the surface that lays out the words it exports. There is no second lockdown read and no second
 * source of truth for whether the studio is locked.
 */
export async function ConsoleShellBanners({ lastUpdatedAt }: { readonly lastUpdatedAt: string }) {
  // The kill switch (33f/33g). `readLockdownState` fails OPEN — a read hiccup resolves to UNLOCKED,
  // so a display read can never itself freeze the shop. The banner only lays out what it returns.
  const lockdown = await readLockdownState();
  const cooldownDeadline = lockdown.locked ? null : cooldownUntil(lockdown, new Date());

  // Degraded: one honest line per FAILING dependency (NFR-ADM-13). Healthy deps draw nothing.
  const health = await getDependencyHealth();
  const failing = health.filter((status) => !status.healthy && status.consoleMessage !== '');

  return (
    <div className="console-banners" role="status">
      {lockdown.locked && (
        <p className="console-banner console-banner--warning">
          {/* The server does not guess a timezone (33f), so no local "locked at" label is passed. */}
          {lockedBannerCopy(null)} {LOCKDOWN_ALERT_REASSURANCE}
        </p>
      )}
      {cooldownDeadline !== null && (
        <p className="console-banner console-banner--warning">{studioCooldownMessage()}</p>
      )}
      {failing.map((status) => (
        <p key={status.key} className="console-banner console-banner--warning">
          {status.consoleMessage}
        </p>
      ))}
      <OfflineBanner lastUpdatedAt={lastUpdatedAt} />
    </div>
  );
}
