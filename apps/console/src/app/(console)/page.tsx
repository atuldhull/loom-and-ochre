import { cookies } from 'next/headers';

import { loadTodayView } from '../../server/console-dashboard';
import { ADMIN_SESSION_COOKIE } from '../../server/session';
import { TodayView } from '../../ui/today/today-view';

/**
 * `/` — Today (`PAGE-ADM-03`, phase 34c). The `(console)` layout owns the gate, the header, the
 * nav and the banners (the System strip is `ConsoleShellBanners`, §2.2); this page is the BODY,
 * a READ.
 *
 * THE ONE RULE (ADM-120): the "Needs you now" counts come from `loadTodayView`, which reads the
 * SAME cached snapshot the nav badges do (`dashboard.getSnapshot()`) — no second count query. The
 * money cards, sparkline and studio queue come from 34b's separately-throwable loaders, so one can
 * fail while the rest of the page keeps working (AC-7). Every read re-derives the session (SM-03).
 */
export const dynamic = 'force-dynamic';

export default async function TodayPage() {
  const rawToken = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value;
  const view = await loadTodayView(rawToken);
  return <TodayView view={view} />;
}
