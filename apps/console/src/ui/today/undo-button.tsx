'use client';

import { useEffect, useState } from 'react';

import { postCeremony } from '../../app/ceremony-client';
import { ADMIN_UNDO_PATH } from '../../server/ceremony-paths';

/**
 * UndoButton — the ONE mutating control on Today (phase 34c §2.6; ADM-003, AC-11).
 *
 * It appears ONLY for an UNGUARDED ledger row (`getAction(action).guarded === false`), decided
 * server-side in `resolveTodayView`; a guarded row renders a link to `/audit` instead, and an
 * unregistered one renders nothing. This calls the EXISTING `audit.undo` — there is no new action
 * and no second gate here; the server re-checks the session, the inherited capability and the
 * inherited step-up class before it writes a single new append-only row carrying `undoesAuditId`.
 *
 * **Offline (AC-10): the control DISABLES itself and states the reason IN TEXT, and NOTHING is
 * queued** (NFR-ADM-12). There is no service worker and no deferred POST — an offline tap does not
 * happen, so `audit_log` cannot move. The signal is `navigator.onLine`, read after mount.
 *
 * A fresh `idempotencyKey` per attempt (05 §10.3): a mis-tapped Undo on a flaky connection replays
 * to the same one undo row rather than writing a second.
 */
export function UndoButton({ auditId }: { readonly auditId: string }) {
  const [offline, setOffline] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  async function onUndo(): Promise<void> {
    setError(null);
    setPending(true);
    const result = await postCeremony(ADMIN_UNDO_PATH, {
      auditId,
      idempotencyKey: crypto.randomUUID(),
    }).catch(() => ({ ok: false as const, code: 'NETWORK', retryAt: null }));
    if (result.ok) {
      // A read page; the simplest honest refresh is to reload the server render.
      window.location.reload();
      return;
    }
    setPending(false);
    setError("That didn't go through. Try again.");
  }

  return (
    <span className="today-activity__undo">
      <button
        type="button"
        className="today-undo"
        disabled={offline || pending}
        onClick={() => {
          void onUndo();
        }}
      >
        Undo
      </button>
      {offline && (
        <span className="today-undo__reason">You are offline, so this cannot be undone right now.</span>
      )}
      {error !== null && (
        <span className="today-undo__reason" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
