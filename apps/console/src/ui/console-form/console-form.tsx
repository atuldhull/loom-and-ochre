'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { ActionResult } from '@repo/core/actions';

import { ConflictDialog, type StaleVersionConflict } from './conflict-dialog';

/**
 * ConsoleForm + useConsoleForm — THE one editing pattern every Console screen from phase 35 onward
 * drops in (phase 34d §2.1–§2.3; FR-STUDIO-092, NFR-ADM-06, SM-07, ADM-008, A11Y-ADM-07).
 *
 * **An explicit `Save` button, and nothing else** (FR-STUDIO-092). Nothing saves on `blur`,
 * `focusout`, `visibilitychange`, `pagehide`, `beforeunload`, scroll, rotate, panel close, a route
 * change, a keyup debounce or an idle timer. The ONLY save is a tap on the button — or `Ctrl`/`Cmd`
 * + `S`, which is exactly equivalent. There is no autosave, no draft-to-server, no offline queue
 * and no service worker; **nothing is ever queued** (NFR-ADM-12). A price never flows through this
 * form — a price change is the guarded preview → intent-token → confirm flow (phase 33) — so
 * `Ctrl`/`Cmd`+`S` here can never save a price.
 *
 * **Typed text survives a tab switch WITHOUT ever being saved** (NFR-ADM-06). Every non-guarded
 * field is mirrored to `sessionStorage`, per form id, and restored on return with the note
 * *"I brought back what you had typed."* and a `Discard` button. **A restore is not a save** —
 * nothing reaches the server and nothing reaches `AuditLog`.
 *
 * **Guarded fields are never cached and never restored** (SM-07, ADM-008): price, currency,
 * availability type, quantity, capacity, refund amount and any `Setting` value. The `guarded` set
 * is a **declared** property of each field (a prop, never inferred from the field's NAME) — a price
 * that came back from `sessionStorage` is a price nobody consciously typed, so she retypes it.
 *
 * **Every mutating control disables itself, with the reason IN TEXT, when offline or when the
 * studio is locked** (parent AC-12). The offline signal is `navigator.onLine` — the same signal the
 * shell's `OfflineBanner` reads — and the lockdown state is READ server-side (`server/lockdown.ts`)
 * and passed in as a prop; this component never re-derives either. There is no second source of
 * truth for "offline" or "locked".
 *
 * **Optimistic concurrency is server-enforced.** The form sends the `expectedVersion` it read and a
 * fresh `idempotencyKey` per submit; a stale version is refused `STALE_VERSION` at the server and
 * surfaced by `ConflictDialog`, never resolved last-write-wins here.
 */

/** One editable field. `guarded` fields are never cached/restored (SM-07, ADM-008). */
export type ConsoleFormField = {
  /** The action-input key this field carries (e.g. `title`). */
  readonly name: string;
  readonly label: string;
  readonly kind?: 'text' | 'textarea';
  /** The value read from the server — the baseline the restore compares against. */
  readonly initialValue?: string;
  readonly guarded?: boolean;
  /** Helper text shown under the field (e.g. "You retype this every time" for a guarded field). */
  readonly hint?: string;
  /**
   * A LIVE helper recomputed from the field's current value on every keystroke — phase 35f's
   * CopyPanel uses it for the running word count "against the floor" (as help, never a blocker;
   * the publish gate is the enforcer). Additive and optional: a field without it renders the
   * static `hint`, exactly as before, so 34d's harness is untouched.
   */
  readonly liveHint?: (value: string) => string;
};

/** What a save produced, once the envelope was unwrapped. */
export type ConsoleFormStatus =
  | { readonly kind: 'idle' }
  | { readonly kind: 'saving' }
  | { readonly kind: 'saved'; readonly auditId: string }
  | { readonly kind: 'error'; readonly message: string };

export type ConsoleFormProps<E> = {
  /** Namespaces the `sessionStorage` draft. Stable per screen instance. */
  readonly formId: string;
  readonly fields: readonly ConsoleFormField[];
  /** `FR-ADMIN-035`: the version the form read. Sent on every save; bumped by a success. */
  readonly expectedVersion: number;
  /**
   * The one write. It builds no authorisation and makes no decision — it POSTs the envelope to the
   * action (through `defineAction`, server-side) and returns the `{ ok, entity, auditId }` result.
   * The form never imports a server action directly; the consumer wires the transport.
   */
  readonly submit: (payload: Record<string, unknown>) => Promise<ActionResult<E>>;
  /** Fixed fields folded into every payload — e.g. `{ productId }`. Never editable. */
  readonly extraPayload?: Readonly<Record<string, unknown>>;
  /** The ACTION is guarded ⇒ a required `reason` field is shown and sent (ADM-008). */
  readonly reasonRequired?: boolean;
  /** Read server-side (`server/lockdown.ts`) and passed in — never re-derived here. */
  readonly locked?: boolean;
  readonly lockedReason?: string;
  /** Pulls the new version off a success entity so the next save is not a phantom conflict. */
  readonly versionOf?: (entity: E) => number | undefined;
  /**
   * Pulls a field's value off a success entity, so the form re-baselines after a save. Named
   * `readEntityField`, NOT `valueOf`, deliberately: `valueOf` collides with `Object.prototype`, so
   * `props.valueOf` is never `undefined` and would be called as the built-in — a subtle footgun.
   */
  readonly readEntityField?: (entity: E, name: string) => string | undefined;
};

const OFFLINE_REASON =
  'You are offline, so nothing can be saved right now — nothing has been queued.';
const RESTORE_NOTE = 'I brought back what you had typed.';

function draftKey(formId: string): string {
  return `console-form:${formId}`;
}

/** A per-submit correlation value (05 §10.3), reusing the repo's client scheme (`crypto.randomUUID`). */
function newIdempotencyKey(): string {
  const globalCrypto = typeof globalThis.crypto === 'undefined' ? undefined : globalThis.crypto;
  if (globalCrypto?.randomUUID !== undefined) return globalCrypto.randomUUID();
  // Fallback for a runtime without `randomUUID` — still ≥ 8 chars (IdempotencyKeySchema).
  return `idem-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
}

/** A stored value as a display string. Only primitives stringify; anything else is empty. */
function coerceString(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number' || typeof raw === 'boolean' || typeof raw === 'bigint') {
    return String(raw);
  }
  return '';
}

/** The value a field carries off a patch object; non-objects answer `undefined`. */
function fieldFromValue(value: unknown, name: string): string | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  return coerceString((value as Record<string, unknown>)[name]);
}

function defaultVersionOf(entity: unknown): number | undefined {
  if (entity === null || typeof entity !== 'object') return undefined;
  const version = (entity as { version?: unknown }).version;
  return typeof version === 'number' ? version : undefined;
}

export function useConsoleForm<E>(props: ConsoleFormProps<E>) {
  const {
    formId,
    fields,
    submit,
    extraPayload,
    reasonRequired = false,
    locked = false,
    versionOf = defaultVersionOf,
    readEntityField,
  } = props;

  const initialValues = useMemo(() => {
    const values: Record<string, string> = {};
    for (const field of fields) values[field.name] = field.initialValue ?? '';
    return values;
  }, [fields]);

  const guardedNames = useMemo(
    () => new Set(fields.filter((field) => field.guarded === true).map((field) => field.name)),
    [fields],
  );

  const [values, setValues] = useState<Record<string, string>>(initialValues);
  const [reason, setReason] = useState('');
  const [expectedVersion, setExpectedVersion] = useState(props.expectedVersion);
  const [status, setStatus] = useState<ConsoleFormStatus>({ kind: 'idle' });
  const [conflict, setConflict] = useState<StaleVersionConflict | null>(null);
  const [restored, setRestored] = useState(false);
  const [offline, setOffline] = useState(false);

  const submitKeyRef = useRef<string | null>(null);

  // ---- The offline signal: `navigator.onLine`, the SAME signal the shell's banner reads. --------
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

  // ---- NFR-ADM-06: bring back what she typed — and ONLY the non-guarded fields (SM-07). ----------
  // Reading `sessionStorage` is not a save; nothing here reaches the server or `AuditLog`.
  useEffect(() => {
    let stored: unknown;
    try {
      const raw = window.sessionStorage.getItem(draftKey(formId));
      stored = raw === null ? null : JSON.parse(raw);
    } catch {
      stored = null;
    }
    if (stored === null || typeof stored !== 'object') return;
    const draft = stored as Record<string, unknown>;

    let broughtBack = false;
    setValues((current) => {
      const next = { ...current };
      for (const field of fields) {
        // A guarded field is NEVER restored — a price nobody consciously typed is not brought back.
        if (guardedNames.has(field.name)) continue;
        const saved = draft[field.name];
        if (typeof saved === 'string' && saved !== (field.initialValue ?? '')) {
          next[field.name] = saved;
          broughtBack = true;
        }
      }
      return next;
    });
    if (broughtBack) setRestored(true);
    // Mount-only: the restore happens once, on return to the screen (NFR-ADM-06).
  }, []);

  /** Mirror the non-guarded fields to `sessionStorage`. NOT a save — it never leaves the browser. */
  const cacheDraft = useCallback(
    (next: Record<string, string>) => {
      const draft: Record<string, string> = {};
      for (const field of fields) {
        if (guardedNames.has(field.name)) continue; // guarded ⇒ never cached (SM-07, ADM-008)
        draft[field.name] = next[field.name] ?? '';
      }
      try {
        window.sessionStorage.setItem(draftKey(formId), JSON.stringify(draft));
      } catch {
        // A full or unavailable `sessionStorage` is not a save failure — the field still holds the text.
      }
    },
    [fields, formId, guardedNames],
  );

  const setField = useCallback(
    (name: string, value: string) => {
      setValues((current) => {
        const next = { ...current, [name]: value };
        cacheDraft(next);
        return next;
      });
    },
    [cacheDraft],
  );

  const clearDraft = useCallback(() => {
    try {
      window.sessionStorage.removeItem(draftKey(formId));
    } catch {
      // Nothing to clear, or storage is unavailable — either way the server state is untouched.
    }
  }, [formId]);

  const discard = useCallback(() => {
    clearDraft();
    setValues(initialValues);
    setReason('');
    setRestored(false);
    setStatus({ kind: 'idle' });
  }, [clearDraft, initialValues]);

  const cannotSave = offline || locked || status.kind === 'saving';

  const save = useCallback(
    async (options?: { readonly expectedVersionOverride?: number; readonly reuseKey?: boolean }) => {
      if (offline || locked || status.kind === 'saving') return;
      if (reasonRequired && reason.trim().length < 3) {
        setStatus({ kind: 'error', message: 'Tell me why, in a few words, before you save this.' });
        return;
      }

      const key =
        options?.reuseKey === true && submitKeyRef.current !== null
          ? submitKeyRef.current
          : newIdempotencyKey();
      submitKeyRef.current = key;

      const versionToSend = options?.expectedVersionOverride ?? expectedVersion;
      const payload: Record<string, unknown> = {
        ...extraPayload,
        ...values,
        expectedVersion: versionToSend,
        idempotencyKey: key,
      };
      if (reasonRequired) payload.reason = reason.trim();

      setStatus({ kind: 'saving' });
      setConflict(null);

      let result: ActionResult<E>;
      try {
        result = await submit(payload);
      } catch {
        setStatus({ kind: 'error', message: "That didn't go through. Try again." });
        return;
      }

      if (result.ok) {
        submitKeyRef.current = null;
        clearDraft();
        setRestored(false);
        const nextVersion = versionOf(result.entity);
        if (nextVersion !== undefined) setExpectedVersion(nextVersion);
        if (readEntityField !== undefined) {
          setValues((current) => {
            const next = { ...current };
            for (const field of fields) {
              const fresh = readEntityField(result.entity, field.name);
              if (fresh !== undefined) next[field.name] = fresh;
            }
            return next;
          });
        }
        setStatus({ kind: 'saved', auditId: result.auditId });
        return;
      }

      if (result.code === 'STALE_VERSION') {
        setConflict({
          current: result.current,
          submitted: result.submitted,
          changedBy: result.changedBy,
          changedAt: result.changedAt,
        });
        setStatus({ kind: 'idle' });
        return;
      }

      setStatus({ kind: 'error', message: result.message });
    },
    [
      offline,
      locked,
      status.kind,
      reasonRequired,
      reason,
      expectedVersion,
      extraPayload,
      values,
      submit,
      clearDraft,
      versionOf,
      readEntityField,
      fields,
    ],
  );

  // `Keep mine` — re-save the typed values against the CURRENT version (the guard applies again).
  const keepMine = useCallback(() => {
    if (conflict === null) return;
    const current = conflict.current.version;
    setExpectedVersion(current);
    setConflict(null);
    void save({ expectedVersionOverride: current });
  }, [conflict, save]);

  // `Keep the newer one` — take what is on the site now and discard the local edit. Writes nothing.
  const keepNewer = useCallback(() => {
    if (conflict === null) return;
    setValues((current) => {
      const next = { ...current };
      for (const field of fields) {
        const fresh = fieldFromValue(conflict.current.value, field.name);
        if (fresh !== undefined) next[field.name] = fresh;
      }
      return next;
    });
    setExpectedVersion(conflict.current.version);
    clearDraft();
    setRestored(false);
    setConflict(null);
    setStatus({ kind: 'idle' });
  }, [conflict, fields, clearDraft]);

  // `Cancel` / `Esc` — leave both the DB and the typed text untouched.
  const cancelConflict = useCallback(() => {
    setConflict(null);
    setStatus({ kind: 'idle' });
  }, []);

  return {
    fields,
    values,
    setField,
    reason,
    setReason,
    reasonRequired,
    guardedNames,
    status,
    conflict,
    restored,
    offline,
    locked,
    cannotSave,
    save,
    discard,
    keepMine,
    keepNewer,
    cancelConflict,
    disabledReason: offline ? OFFLINE_REASON : locked ? (props.lockedReason ?? null) : null,
  };
}

export function ConsoleForm<E>(props: ConsoleFormProps<E>) {
  const form = useConsoleForm(props);
  const saveButtonRef = useRef<HTMLButtonElement>(null);

  // `Ctrl`/`Cmd`+`S` is EXACTLY equivalent to tapping Save (FR-STUDIO-092). It is an explicit user
  // keypress, not an autosave: no `blur`/`visibilitychange`/idle handler saves anything.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void form.save();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [form]);

  // On close of the conflict dialog, focus returns to the trigger (the Save button) — A11Y-ADM-10.
  const returnFocus = useCallback(() => {
    // Defer so the focus lands after the dialog has been removed from the top layer.
    window.setTimeout(() => {
      saveButtonRef.current?.focus();
    }, 0);
  }, []);

  return (
    <form
      className="console-form"
      aria-label={props.formId}
      onSubmit={(event) => {
        // A form must never submit itself via Enter/native submit — the only save is the button.
        event.preventDefault();
      }}
    >
      {form.restored && (
        <div className="console-form__restored" role="status">
          <p className="console-form__restored-note">{RESTORE_NOTE}</p>
          <button
            type="button"
            className="console-form__button console-form__button--quiet"
            onClick={form.discard}
          >
            Discard
          </button>
        </div>
      )}

      <div className="console-form__fields">
        {form.fields.map((field) => {
          const inputId = `${props.formId}-${field.name}`;
          const isGuarded = form.guardedNames.has(field.name);
          return (
            <div key={field.name} className="console-form__field">
              <label className="console-form__label" htmlFor={inputId}>
                {field.label}
                {isGuarded && (
                  <span className="console-form__guarded-flag"> · you retype this every time</span>
                )}
              </label>
              {field.kind === 'textarea' ? (
                <textarea
                  id={inputId}
                  className="console-form__textarea"
                  value={form.values[field.name] ?? ''}
                  onChange={(event) => {
                    form.setField(field.name, event.target.value);
                  }}
                />
              ) : (
                <input
                  id={inputId}
                  type="text"
                  className="console-form__input"
                  value={form.values[field.name] ?? ''}
                  onChange={(event) => {
                    form.setField(field.name, event.target.value);
                  }}
                />
              )}
              {field.liveHint !== undefined ? (
                <p className="console-form__hint" role="status">
                  {field.liveHint(form.values[field.name] ?? '')}
                </p>
              ) : (
                field.hint !== undefined && <p className="console-form__hint">{field.hint}</p>
              )}
            </div>
          );
        })}

        {form.reasonRequired && (
          <div className="console-form__field">
            <label className="console-form__label" htmlFor={`${props.formId}-reason`}>
              Why are you making this change?
            </label>
            <textarea
              id={`${props.formId}-reason`}
              className="console-form__textarea"
              value={form.reason}
              onChange={(event) => {
                form.setReason(event.target.value);
              }}
            />
          </div>
        )}
      </div>

      <div className="console-form__actions">
        <button
          ref={saveButtonRef}
          type="button"
          className="console-form__button console-form__button--primary"
          disabled={form.cannotSave}
          onClick={() => {
            void form.save();
          }}
        >
          Save
        </button>
        {form.disabledReason !== null && (
          <p className="console-form__disabled" role="status">
            {form.disabledReason}
          </p>
        )}
      </div>

      {form.status.kind === 'saved' && (
        <p className="console-form__ok" role="status">
          Saved.
        </p>
      )}
      {form.status.kind === 'error' && (
        <p className="console-form__err" role="alert">
          {form.status.message}
        </p>
      )}

      {form.conflict !== null && (
        <ConflictDialog
          conflict={form.conflict}
          fields={form.fields.map((field) => ({ name: field.name, label: field.label }))}
          disabled={form.cannotSave}
          disabledReason={form.disabledReason}
          onKeepMine={() => {
            form.keepMine();
          }}
          onKeepNewer={() => {
            form.keepNewer();
            returnFocus();
          }}
          onCancel={() => {
            form.cancelConflict();
            returnFocus();
          }}
        />
      )}
    </form>
  );
}
