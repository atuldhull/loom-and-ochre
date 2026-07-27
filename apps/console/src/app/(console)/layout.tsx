import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import type { ReactNode } from 'react';

import { settingsRepository } from '@repo/db/repositories/settings';

import { consoleAccess } from '../../server/console-access';
import { loadDashboardBadges } from '../../server/console-dashboard';
import { RUNBOOK_ENTRIES } from '../../server/runbook';
import { ADMIN_SESSION_COOKIE } from '../../server/session';
import { ConsoleHeader } from '../../ui/console-header';
import { ConsoleNav } from '../../ui/console-nav';
import { ForbiddenView } from '../../ui/system-views';
import { ConsoleShellBanners } from '../console-banners';

/**
 * The `(console)` route group — THE GATE and THE SHELL (phase 34a §2.1; SEC-226 / CVE-2025-29927,
 * SEC-236, ADM-121, SM-03).
 *
 * **This layout replaces phase 30's `app/route.ts`.** That handler owned `/` and answered
 * no-session → opaque 404, setup-incomplete → `/setup`, valid → the locked room. `/` is now
 * `(console)/page.tsx` (Today), so the handler had to go — a `route.ts` and a `page.tsx` cannot
 * both own `/` — and its no-oracle/setup-wall/valid logic is folded in here, in `consoleAccess`.
 *
 * **DEFAULT DENY, server-side, on every request** (never middleware alone — CVE-2025-29927). The
 * verdict decides everything:
 *   - `not-found` → Next `notFound()` (renders the deliberately generic console `not-found.tsx`).
 *     **No redirect to `/signin`**, which would be a working oracle for "the Console is here"
 *     (SEC-236). A React layout cannot return the byte-identical frozen 404 the catch-all serves,
 *     so the INTENT is preserved — no oracle, no route-existence confirmation — and this comment
 *     flags the residual byte-identity nuance the phase file anticipates.
 *   - `setup`  → redirect to `/setup` (the ADM-021 wall; the refusal itself is server-side).
 *   - `forbidden` → the `/403` view inline (signed in, not admitted). No shell, no nav.
 *   - `ok` → the shell: header, nav, banners, and the page in `<main>`.
 *
 * **Response headers.** `X-Robots-Tag: noindex, nofollow`, `Cache-Control: private, no-store` and
 * `frame-ancestors 'none'` are set on EVERY response on this origin by `src/proxy.ts`
 * (`adminSecurityHeaders`) — including every `(console)` route — so they are guaranteed here
 * without a layout re-setting them (a layout cannot set response headers anyway). `metadata.robots`
 * below is belt-and-braces for the rendered document.
 */

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/** The gate reads the session cookie on every request, so nothing here may be statically rendered. */
export const dynamic = 'force-dynamic';

export default async function ConsoleLayout({ children }: { readonly children: ReactNode }) {
  const rawToken = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value;
  const access = await consoleAccess(rawToken);

  if (access.kind === 'not-found') {
    // SEC-236: indistinguishable from "no such page", and never a redirect. `notFound()` renders
    // the generic console `not-found.tsx`.
    notFound();
  }

  if (access.kind === 'setup') {
    redirect(access.path);
  }

  if (access.kind === 'forbidden') {
    // Signed in, but this mode cannot read the Console. The same view `/403` renders — no shell,
    // no nav, because she is not inside.
    return <ForbiddenView />;
  }

  // The badges and the staleness stamp come from THE ONE dashboard repository, computed once and
  // cached 60 s (ADM-120/024/125). The badge a destination shows is the SAME server-computed
  // number that will produce its Today row — never a second query. A metric that is not known
  // renders `—`, not `0` (ADM-124). The loader re-checks the gate itself (SM-03).
  const { badgeValues, lastUpdatedAt } = await loadDashboardBadges(rawToken);
  // The stamp the offline banner (and 34c's "Last updated 08:14.") renders is the repository's
  // value, not `new Date()` in the view (ADM-125); fall back to render time only if unknown.
  const stampedAt = lastUpdatedAt ?? new Date().toISOString();

  // 34g / NN-07: the wordmark's name is a `Setting`, read here on the server. `brandName()` never
  // returns empty, so the header always has a name even if the row is somehow absent.
  const brandName = await settingsRepository.brandName();

  return (
    <div className="console-shell">
      <ConsoleHeader
        brandName={brandName}
        displayName={access.principal.displayName}
        factors={access.principal.factors}
        runbookEntries={RUNBOOK_ENTRIES}
      />
      <ConsoleNav badgeValues={badgeValues} />
      <ConsoleShellBanners lastUpdatedAt={stampedAt} />
      <main className="console-main" id="console-main">
        {children}
      </main>
    </div>
  );
}
