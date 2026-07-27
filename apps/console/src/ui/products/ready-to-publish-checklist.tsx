'use client';

import type { GateFailure } from '@repo/core';

import { focusTargetId } from './gate-focus';

/**
 * ReadyToPublishChecklist — the editor's pinned spine (phase 35f §2.3; ADM-003, ADM-060).
 *
 * It renders `evaluatePublishGate`'s output and NOTHING else. One row per `GateFailure`, ALL of them
 * at once (never just the first), in the gate's EXACT words — this component does not re-word,
 * re-order by severity, hide, or re-derive a single rule. The server evaluated; the client renders.
 *
 * Each unmet row carries a `Fix this` control that moves REAL focus to the element at `fieldPath`
 * (`gate-focus.ts` does the routing over gate DATA, never over a rule). Items whose field does not
 * exist yet — a MADE_TO_ORDER capacity (phase 36), a photograph (35h) — are STILL shown honestly:
 * the gate's own message says the field is still being built, and `Fix this` focuses the region
 * where that panel will live. No input is invented to "fix" them.
 *
 * When the gate returns `[]`: "Ready to publish." and the honest line that the publish button
 * arrives with the rest of the panels — and NO button, because 35g builds it. A dead button is worse
 * than an absent one.
 */

function focusById(id: string): void {
  const target = document.getElementById(id);
  if (target === null) return;
  target.focus();
  // A focused input already scrolls into view; a `tabindex=-1` region may not, so nudge it. Guarded
  // because `scrollIntoView` is UX-only and not present in every test runtime (jsdom).
  if (typeof target.scrollIntoView === 'function') {
    target.scrollIntoView({ block: 'center', behavior: 'auto' });
  }
}

export function ReadyToPublishChecklist({
  failures,
}: {
  readonly failures: readonly GateFailure[];
}) {
  const ready = failures.length === 0;

  return (
    <section
      className="publish-checklist"
      aria-labelledby="publish-checklist-title"
      aria-live="polite"
    >
      <h2 id="publish-checklist-title" className="publish-checklist__title">
        Ready to publish?
      </h2>

      {ready ? (
        <div className="publish-checklist__ready">
          <p className="publish-checklist__ready-line">Ready to publish.</p>
          <p className="publish-checklist__note">
            The publish button arrives with the rest of the panels.
          </p>
        </div>
      ) : (
        <>
          <p className="publish-checklist__count">
            {failures.length === 1
              ? 'One thing still stands between this piece and the shop:'
              : `${String(failures.length)} things still stand between this piece and the shop:`}
          </p>
          <ul className="publish-checklist__items">
            {failures.map((failure) => (
              <li key={`${failure.code}:${failure.fieldPath}:${failure.mediaId ?? ''}`} className="publish-checklist__item">
                <span className="publish-checklist__message">{failure.message}</span>
                <button
                  type="button"
                  className="publish-checklist__fix"
                  aria-label={`Fix this: ${failure.message}`}
                  onClick={() => {
                    focusById(focusTargetId(failure.fieldPath));
                  }}
                >
                  Fix this
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
