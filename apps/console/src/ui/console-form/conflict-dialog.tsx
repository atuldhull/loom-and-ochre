'use client';

import { useEffect, useRef } from 'react';

/**
 * ConflictDialog — the honest stale-version UI (phase 34d §2.4; FR-ADMIN-035 / §24.3.13, ADM-006,
 * SM-12).
 *
 * When a mutation is refused `STALE_VERSION`, the site changed under the owner between the read and
 * the save. There is **never** a last-write-wins path and **never** a silent overwrite: this dialog
 * shows **both** values — what she typed and what is on the site now — **attributed and timed**
 * ("changed by {who} at {when}") — and makes her choose.
 *
 * **The refusal shape is REUSED verbatim from `@repo/core/actions`' `ActionFailure` STALE_VERSION
 * variant** (the kernel's `fromStaleVersion` builds it): `{ current: { value, version },
 * submitted: { value }, changedBy, changedAt }`. `changedAt` is an ISO-8601 instant — the server
 * never guesses a timezone, so it is formatted **client-side** here, exactly as `OfflineBanner`
 * formats its stamp.
 *
 * **Same accessibility pattern as 34a's More sheet** (`ui/console-nav.tsx`): a native `<dialog>`
 * opened with `showModal()`, so focus is trapped, the background is `inert` (the top layer), `Esc`
 * closes it and — via the one `close` handler — focus returns to the trigger. No custom trap.
 */

/** The `STALE_VERSION` payload, exactly the fields `ActionFailure`'s variant carries. */
export type StaleVersionConflict = {
  readonly current: { readonly value: unknown; readonly version: number };
  readonly submitted: { readonly value: unknown };
  readonly changedBy: string;
  /** ISO-8601. Formatted client-side; the server never guessed a clock. */
  readonly changedAt: string;
};

/** One row of the form, so the dialog can attribute each differing value to its label. */
export type ConflictField = { readonly name: string; readonly label: string };

/** "12:02" from an ISO instant, in the reader's own locale — never the server's guess. */
function formatClock(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** A stored value as displayable text. `null`/absent reads "(nothing)"; nothing is ever a float. */
function display(value: unknown): string {
  if (value === null || value === undefined || value === '') return '(nothing)';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return JSON.stringify(value);
}

/** Read one field off a patch object (`{ title: … }`); non-objects answer `undefined`. */
function fieldOf(value: unknown, name: string): unknown {
  if (value === null || typeof value !== 'object') return undefined;
  return (value as Record<string, unknown>)[name];
}

export function ConflictDialog({
  conflict,
  fields,
  disabled,
  disabledReason,
  onKeepMine,
  onKeepNewer,
  onCancel,
}: {
  readonly conflict: StaleVersionConflict;
  readonly fields: readonly ConflictField[];
  /** Offline or the studio is locked — `Keep mine` re-saves, so it is disabled with the reason. */
  readonly disabled: boolean;
  readonly disabledReason: string | null;
  /** Re-save the typed values against the CURRENT version (the guard applies again server-side). */
  readonly onKeepMine: () => void;
  /** Discard the local edit and take what is on the site now. Writes nothing. */
  readonly onKeepNewer: () => void;
  /** Leave both the DB and the typed text untouched. */
  readonly onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  // Open the modal when the conflict appears. `showModal()` traps focus and inerts the background;
  // the `close` handler (below) is the single exit, however the dialog is dismissed.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (dialog.open) return;
    try {
      dialog.showModal();
    } catch {
      // A runtime without top-layer support (jsdom): show it inline so its content is reachable.
      // The browser always takes `showModal()` — the focus trap, `inert` background and Esc-closes
      // behaviour are proven by the axe/e2e specs (A11Y-ADM-10).
      dialog.open = true;
    }
  }, []);

  // Native `<dialog>` fires `close` on Esc AND on `.close()`. Esc means "leave everything as it
  // was" — Cancel — so both collapse to `onCancel`, which returns focus to the trigger.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return undefined;
    const onClose = (): void => {
      onCancel();
    };
    dialog.addEventListener('close', onClose);
    return () => {
      dialog.removeEventListener('close', onClose);
    };
  }, [onCancel]);

  const when = formatClock(conflict.changedAt);
  const attribution =
    when === ''
      ? `changed by ${conflict.changedBy}`
      : `changed by ${conflict.changedBy} at ${when}`;

  // Only the fields that actually differ — showing an unchanged field as a "conflict" would be a lie.
  const differing = fields.filter((field) => {
    const mine = fieldOf(conflict.submitted.value, field.name);
    const theirs = fieldOf(conflict.current.value, field.name);
    return display(mine) !== display(theirs);
  });
  const rows = differing.length > 0 ? differing : fields;

  return (
    <dialog
      ref={dialogRef}
      className="console-conflict"
      aria-labelledby="console-conflict-title"
      aria-describedby="console-conflict-lede"
    >
      <div className="console-conflict__body">
        <h2 id="console-conflict-title" className="console-conflict__title">
          This changed while you were editing
        </h2>
        <p id="console-conflict-lede" className="console-conflict__lede">
          Someone (probably you, on another device) saved a different version. Nothing has been
          overwritten. Choose which one to keep.
        </p>

        <ul className="console-conflict__fields">
          {rows.map((field) => (
            <li key={field.name} className="console-conflict__field">
              <p className="console-conflict__field-label">{field.label}</p>
              <p className="console-conflict__mine">
                <span className="console-conflict__who">You typed</span>
                <span className="console-conflict__value">
                  {display(fieldOf(conflict.submitted.value, field.name))}
                </span>
              </p>
              <p className="console-conflict__theirs">
                <span className="console-conflict__who">The saved value is</span>
                <span className="console-conflict__value">
                  {display(fieldOf(conflict.current.value, field.name))}
                </span>
                <span className="console-conflict__attribution"> — {attribution}</span>
              </p>
            </li>
          ))}
        </ul>

        {disabled && disabledReason !== null && (
          <p className="console-conflict__disabled" role="status">
            {disabledReason}
          </p>
        )}

        <div className="console-conflict__actions">
          <button
            type="button"
            className="console-form__button console-form__button--primary"
            disabled={disabled}
            onClick={onKeepMine}
          >
            Keep mine
          </button>
          <button
            type="button"
            className="console-form__button"
            onClick={onKeepNewer}
          >
            Keep the newer one
          </button>
          <button type="button" className="console-form__button console-form__button--quiet" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </dialog>
  );
}
