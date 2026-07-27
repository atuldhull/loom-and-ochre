'use client';

import type { GateFailure, ProductStatus } from '@repo/core';
import { useCallback, useEffect, useState } from 'react';

import { PUBLISH_PANEL_ID } from './gate-focus';
import {
  ARCHIVE_PATH,
  PUBLISH_PATH,
  SCHEDULE_PATH,
  UNPUBLISH_PATH,
  postProductAction,
} from './product-controls-transport';
import { ReadyToPublishChecklist } from './ready-to-publish-checklist';

/**
 * PublishPanel (phase 35g §2.6) — Publish / Schedule / Unpublish / Archive, and the honest refusal.
 *
 * **The Product's state is the SERVER's, never optimistic.** Press `Publish` and the server re-runs
 * `evaluatePublishGate` against fresh DB state; on `PUBLISH_GATE_FAILED` the Product STAYS DRAFT and
 * this panel renders EVERY unmet condition at once (ADM-003) through the SAME `ReadyToPublishChecklist`
 * the page pins at the top — one component, one source of truth, not forked. There is NO optimistic
 * "Published!", not for a moment: a success reloads the server render, which is the only thing that
 * can say the status changed.
 *
 * **The button is disabled ONLY when the gate is non-empty (or the studio is offline/locked), and the
 * reason is ALWAYS in text** — never a dead button with no explanation. A MADE_TO_ORDER / LIMITED_STOCK
 * / PRE_ORDER piece and a piece with no photographs refuse HONESTLY, in the gate's own words (the gate
 * names phase 36 / 35h itself); this panel invents no input to "fix" them.
 */

type PublishState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'working' }
  | { readonly kind: 'refused'; readonly failures: readonly GateFailure[] }
  | { readonly kind: 'error'; readonly message: string };

const LOCKED_OR_OFFLINE = 'You are offline or the studio is locked, so nothing can change right now.';

export function PublishPanel({
  productId,
  version,
  status,
  gateFailures,
  locked,
  lockedReason,
}: {
  readonly productId: string;
  readonly version: number;
  readonly status: ProductStatus;
  /** The gate as the server evaluated it at page load — the button's enable/disable truth. */
  readonly gateFailures: readonly GateFailure[];
  readonly locked: boolean;
  readonly lockedReason: string;
}) {
  const [offline, setOffline] = useState(false);
  const [state, setState] = useState<PublishState>({ kind: 'idle' });
  const [scheduleAt, setScheduleAt] = useState('');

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

  const gateBlocks = gateFailures.length > 0;
  const cannotAct = offline || locked || state.kind === 'working';

  const run = useCallback(
    async (path: string, extra: Record<string, unknown> = {}): Promise<void> => {
      if (cannotAct) return;
      setState({ kind: 'working' });
      const result = await postProductAction(path, {
        productId,
        expectedVersion: version,
        idempotencyKey: crypto.randomUUID(),
        ...extra,
      }).catch(() => null);

      if (result === null) {
        setState({ kind: 'error', message: "That didn't go through. Try again." });
        return;
      }
      if (result.ok) {
        // The ONLY thing that may say the status changed is the server render. Reload it.
        window.location.reload();
        return;
      }
      if (result.code === 'PUBLISH_GATE_FAILED') {
        // The Product stayed DRAFT. Show every reason at once, in the gate's words (ADM-003).
        setState({ kind: 'refused', failures: result.failures });
        return;
      }
      if (result.code === 'STALE_VERSION') {
        setState({
          kind: 'error',
          message: 'This piece changed on another device. Reload to see the latest, then try again.',
        });
        return;
      }
      setState({ kind: 'error', message: result.message });
    },
    [cannotAct, productId, version],
  );

  const isDraftLike = status === 'DRAFT' || status === 'SCHEDULED';

  return (
    <section
      id={PUBLISH_PANEL_ID}
      className="editor-panel"
      tabIndex={-1}
      aria-labelledby="panel-publish-title"
    >
      <h2 id="panel-publish-title" className="editor-panel__title">
        Going live
      </h2>

      {isDraftLike ? (
        <>
          <div className="publish-panel__actions">
            <button
              type="button"
              className="editor-panel__button editor-panel__button--primary"
              disabled={cannotAct || gateBlocks}
              onClick={() => void run(PUBLISH_PATH)}
            >
              Publish this piece
            </button>
          </div>

          {/* The reason is ALWAYS visible — never a disabled button with no explanation. */}
          {gateBlocks && (
            <p className="publish-panel__reason" role="status">
              {gateFailures.length === 1
                ? 'One thing still needs doing before this can go live — see the checklist at the top of this page.'
                : `${String(gateFailures.length)} things still need doing before this can go live — see the checklist at the top of this page.`}
            </p>
          )}
          {(offline || locked) && (
            <p className="publish-panel__reason" role="status">
              {offline ? LOCKED_OR_OFFLINE : lockedReason}
            </p>
          )}

          <div className="publish-panel__schedule">
            <label className="console-form__label" htmlFor="publish-schedule-at">
              Or schedule it to go live later
            </label>
            <input
              id="publish-schedule-at"
              className="console-form__input"
              type="datetime-local"
              value={scheduleAt}
              onChange={(event) => {
                setScheduleAt(event.target.value);
              }}
            />
            <button
              type="button"
              className="editor-panel__button"
              disabled={cannotAct || gateBlocks || scheduleAt.trim() === ''}
              onClick={() => {
                // A local datetime → an ISO instant the action refuses if it is in the past.
                const iso = new Date(scheduleAt).toISOString();
                void run(SCHEDULE_PATH, { publishedAt: iso });
              }}
            >
              Schedule
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="editor-panel__note">This piece is live.</p>
          <div className="publish-panel__actions">
            <button
              type="button"
              className="editor-panel__button"
              disabled={cannotAct}
              onClick={() => void run(UNPUBLISH_PATH)}
            >
              Take it back to a draft
            </button>
            <button
              type="button"
              className="editor-panel__button editor-panel__button--quiet"
              disabled={cannotAct}
              onClick={() => void run(ARCHIVE_PATH)}
            >
              Archive it
            </button>
          </div>
        </>
      )}

      {state.kind === 'refused' && (
        <div className="publish-panel__refusal">
          <p className="publish-panel__refusal-lead" role="alert">
            This piece is still a draft — nothing went live. Here is everything it still needs:
          </p>
          <ReadyToPublishChecklist failures={state.failures} />
        </div>
      )}
      {state.kind === 'error' && (
        <p className="console-form__err" role="alert">
          {state.message}
        </p>
      )}
    </section>
  );
}
