import type { ReactNode } from 'react';

/**
 * Field — the form-field wrapper of §13.8.7 (FR-DS-053).
 *
 * The DOM order is fixed and it is not negotiable:
 *
 *   1. `<label>`   — required fields are marked with the **word** "(required)", never an asterisk.
 *   2. hint        — **ABOVE** the control, so it is read before the user types and is not hidden
 *                    under the mobile keyboard.
 *   3. control     — the caller's input / textarea / select.
 *   4. error       — and **the error replaces nothing.** The hint stays (§13.8.7).
 *
 * `aria-describedby` joins the hint and the error ids; `aria-invalid` goes on the control. Because
 * the control is the caller's element, this component cannot set those attributes itself — it
 * hands the caller the ids to use, and the ids are derived from `id`, deterministically, so a
 * server render and a client render agree.
 */
export type FieldProps = {
  /** The control's own `id`. The label's `for`, and the stem of the hint/error ids. */
  id: string;
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: ReactNode;
};

export const hintId = (id: string): string => `${id}-hint`;
export const errorId = (id: string): string => `${id}-error`;

/**
 * The value for the control's `aria-describedby`: the hint, the error, or both, in DOM order.
 * `undefined` when there is neither — an empty `aria-describedby` is worse than none.
 */
export function describedBy(
  id: string,
  options: { hint?: boolean; error?: boolean },
): string | undefined {
  const ids = [
    options.hint === true ? hintId(id) : null,
    options.error === true ? errorId(id) : null,
  ].filter((value): value is string => value !== null);
  return ids.length > 0 ? ids.join(' ') : undefined;
}

export function Field({ id, label, hint, error, required = false, children }: FieldProps) {
  return (
    <div className="ui-field">
      <label className="ui-field__label" htmlFor={id}>
        {label}
        {required ? <span className="ui-field__required"> (required)</span> : null}
      </label>

      {hint !== undefined ? (
        <p className="ui-field__hint" id={hintId(id)}>
          {hint}
        </p>
      ) : null}

      {children}

      {error !== undefined ? (
        <p className="ui-field__error" id={errorId(id)}>
          {/* FR-DS-005: colour is never the sole carrier of meaning. The icon and the words carry
              it; the crimson is the third signal, not the only one. */}
          <svg
            className="ui-field__error-icon"
            viewBox="0 0 16 16"
            width="16"
            height="16"
            aria-hidden="true"
            focusable="false"
          >
            <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M8 4.5v4.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <circle cx="8" cy="11.4" r="0.9" fill="currentColor" />
          </svg>
          {error}
        </p>
      ) : null}
    </div>
  );
}
