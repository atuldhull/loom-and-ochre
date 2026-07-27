import Link from 'next/link';

import type { AdminFactors } from '@repo/core/authz';
import type { RunbookEntry } from '@repo/core/runbook';

import { env } from '../env';
import { ADMIN_SIGNOUT_PATH } from '../server/locked-console-response';

import { RunbookSheet } from './runbook/runbook-sheet';

/**
 * console-header — the Console's chrome (phase 34a §2.2; ADM-012, A11Y-ADM-06/08, WCAG 3.2.6).
 *
 * `ink.primary` bar, `ink.inverse` text: **the Console can never be mistaken for the storefront**
 * (ADM-012). Every control carries a VISIBLE text label — never icon-only on a phone
 * (A11Y-ADM-08) — and the right-hand controls are in the same order on every page (WCAG 3.2.6):
 * the reserved (empty) search slot, `New order`, `Help`, then the account menu.
 *
 * **`Open Studio Mode` is deliberately absent** (a deviation reported to the Lead PM): Studio Mode
 * is phase 44 and `/studio/*` does not exist, so a header button that 404s would be the worse
 * defect (ADM-148). The slot is left; no link is added.
 *
 * **`Help` is live as of phase 34e** (`RunbookSheet`): it opens the Runbook already at the entry
 * for the current route (ADM-020). The entries are read on the server at build time and handed in
 * as `runbookEntries`, so the header stays a server component and the browser gets data, not a
 * markdown parser (NN-07, PERF-ADM-01/02).
 *
 * The session line is DISPLAY ONLY — it authorises nothing. The server re-checks step-up freshness
 * per class on every guarded call (`assertAdminAction`); this quiet line just tells her what she
 * can see.
 */

/**
 * Minutes until the SOONEST-EXPIRING live step-up lapses, or `null` when none is live. `stepUpAt`
 * is a per-class map (SEC-231); each entry expires `ttlMinutes` after it was written, so the line
 * shows the class that will lapse first. Pure, so it is trivially correct and testable.
 */
export function soonestStepUpMinutes(
  stepUpAt: AdminFactors['stepUpAt'],
  ttlMinutes: number,
  now: Date,
): number | null {
  const msPerMinute = 60_000;
  let soonest: number | null = null;
  for (const iso of Object.values(stepUpAt)) {
    const assertedMs = Date.parse(iso);
    if (Number.isNaN(assertedMs)) continue;
    const remainingMs = assertedMs + ttlMinutes * msPerMinute - now.getTime();
    if (remainingMs <= 0) continue;
    const remainingMinutes = Math.ceil(remainingMs / msPerMinute);
    if (soonest === null || remainingMinutes < soonest) soonest = remainingMinutes;
  }
  return soonest;
}

export function ConsoleHeader({
  brandName,
  displayName,
  factors,
  runbookEntries,
  now = new Date(),
}: {
  /** 34g / NN-07: the shop name, a `Setting` read on the server by the layout and passed in. */
  readonly brandName: string;
  readonly displayName: string | null;
  readonly factors: AdminFactors;
  readonly runbookEntries: readonly RunbookEntry[];
  readonly now?: Date;
}) {
  // 34g / NN-07: the brand is a `Setting` (never a literal, never the deleted env var). The
  // wordmark is `{{BRAND}} Console`.
  const wordmark = `${brandName} Console`;
  const stepUpMinutes = soonestStepUpMinutes(factors.stepUpAt, env.ADMIN_STEPUP_TTL_MINUTES, now);
  const signedInAs = displayName === null ? 'Signed in' : `Signed in as ${displayName}`;

  return (
    <header className="console-header">
      <div className="console-header__bar">
        <Link className="console-header__wordmark" href="/">
          {wordmark}
        </Link>

        <div className="console-header__controls">
          {/* Reserved slot for global search (§2.2). It renders NOTHING this phase — no input, no
              placeholder — but the slot is kept so the control order never shifts (WCAG 3.2.6). */}
          <div className="console-header__search" aria-hidden="true" />

          <Link className="console-header__action" href="/orders/new">
            New order
          </Link>

          {/* `Help` opens the Runbook at the entry for the current route (34e §2.3, ADM-020). The
              button and its sheet are one client island; the header stays a server component. */}
          <RunbookSheet entries={runbookEntries} />


          {/* The account menu — a native disclosure, so it needs no client JS and keeps its own
              focus and Esc behaviour. Never icon-only (A11Y-ADM-08): the summary reads "Account". */}
          <details className="console-header__account">
            <summary className="console-header__account-trigger">Account</summary>
            <div className="console-header__account-menu">
              <p className="console-header__account-name">{signedInAs}</p>
              <Link className="console-header__account-link" href="/settings/security">
                Security
              </Link>
              <form method="post" action={ADMIN_SIGNOUT_PATH}>
                <button type="submit" className="console-header__account-signout">
                  Sign out
                </button>
              </form>
            </div>
          </details>
        </div>
      </div>

      <p className="console-header__session">
        <span>{signedInAs}</span>
        {stepUpMinutes !== null && (
          <span className="console-header__stepup"> · Step-up expires in {stepUpMinutes} min</span>
        )}
      </p>
    </header>
  );
}
