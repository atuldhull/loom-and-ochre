'use client';

import { useEffect, useState } from 'react';

/**
 * offline-banner — the staleness stamp (phase 34a §2.4; NFR-ADM-12, §10.11.2).
 *
 * **The signal is `navigator.onLine` plus a failed revalidation.** In this sub-phase the shell
 * fetches nothing, so the live signal is `navigator.onLine`; 34b/34c pass a real `lastUpdatedAt`
 * and a real revalidation-failed flag. The copy is EXACT — **"Offline. Last updated 08:14."**
 * (§10.11 wins over §5.2.3's "Offline — last updated 08:14", flagged) — in `status.warning`.
 *
 * **Nothing is queued (NFR-ADM-12): no service worker, no deferred POST, no retry buffer.** This
 * component only tells her she is offline and when the page was last fresh; every mutating control
 * disables itself and states the reason in its own text. The reason is stated here too.
 */

/** "08:14" from an ISO instant, in the reader's own locale — the server does not guess her clock. */
function formatStamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function OfflineBanner({ lastUpdatedAt }: { readonly lastUpdatedAt: string }) {
  // Start online: the first paint is server-rendered and the server is, by definition, reachable.
  // `navigator.onLine` is read after mount, where `navigator` exists.
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const sync = (): void => {
      setOffline(!navigator.onLine);
    };
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);

  if (!offline) return null;

  const stamp = formatStamp(lastUpdatedAt);
  const staleness = stamp === '' ? 'Offline.' : `Offline. Last updated ${stamp}.`;

  return (
    <p className="console-banner console-banner--warning" role="status">
      {staleness} Nothing you change now will be saved until you are back online — nothing has been
      queued.
    </p>
  );
}
